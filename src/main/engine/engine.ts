/**
 * The sync engine: pairing, shares and file sync between two or more machines.
 * It replaces backend/routes/index.js and has no Electron dependency, so it is
 * tested directly (engine.test.ts) and wired to the UI in src/main/index.ts.
 *
 * Design, and what it fixes in the old backend (plan findings in brackets):
 * - One socket per partner pair, not two joined by a three-message handshake.
 * - Peers are identified by a random id plus a secret issued at pairing, not by
 *   source IP or a spoofable x-forwarded-for header [S1, S4, DS3].
 * - The UI is not a socket client of this server; it calls methods on the
 *   engine over IPC, so a stranger cannot pose as the UI [S3, DS2].
 * - Every inbound message is parsed with zod and every handler is wrapped, so
 *   a malformed payload becomes a notice instead of a crash [S6].
 * - Peer paths go through resolveInside and assertNoSymlinkEscape [S2].
 * - Shares are keyed by id, not by folder name [DS-basename].
 * - Writes are atomic and echoes are suppressed per path and content hash.
 *
 * Known limits, stated because the README repeats them: last write wins,
 * whole-file transfer up to LIMITS.MAX_FILE_BYTES, state lives in memory only
 * (a restart means pairing again), and edits made while a partner was offline
 * do not propagate on reconnect (new files do).
 */
import {
	randomBytes,
	randomInt,
	randomUUID,
	timingSafeEqual,
} from 'node:crypto';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { type FSWatcher, watch } from 'chokidar';
import { Server, type Socket as ServerSocket } from 'socket.io';
import { type Socket as ClientSocket, io as connect } from 'socket.io-client';
import type { z } from 'zod';
import {
	EchoGuard,
	exists,
	sha256,
	TEMP_SUFFIX,
	writeFileAtomic,
} from './fsops';
import {
	assertNoSymlinkEscape,
	PathEscapeError,
	parseWirePath,
	resolveInside,
	toWirePath,
} from './paths';
import {
	AuthSchema,
	EngineError,
	type EngineErrorCode,
	type EngineState,
	LIMITS,
	type MessageName,
	type MessageOf,
	Messages,
	type Notice,
} from './protocol';

export interface EngineOptions {
	/** Shown to partners. */
	name: string;
	/** 0 picks a free port (tests). */
	port: number;
	/** Interface to bind; all interfaces by default because partners are other machines. */
	host?: string;
	/** Ask the user for a directory; null means they cancelled. Injected so tests need no Electron. */
	pickDirectory: (title: string) => Promise<string | null>;
	maxFileBytes?: number;
	/** How long a file must stay unchanged before it is sent. */
	stabilityMs?: number;
}

/** The little the engine needs from a socket, so server and client sockets look alike. */
interface Link {
	emit(event: string, payload?: unknown): void;
	/**
	 * Emit and wait until the other side acknowledges (or the timeout passes).
	 * socket.io's server runs listeners on the next tick and skips them if the
	 * socket has closed by then, so a message sent right before disconnect()
	 * can be dropped; waiting for an ack is what makes "bye" reliable.
	 */
	request(event: string, timeoutMs: number): Promise<void>;
	on(
		event: string,
		listener: (payload: unknown, ack?: () => void) => void,
	): void;
	disconnect(): void;
}

/** How long removePartner waits for the partner to acknowledge "bye". */
const BYE_ACK_TIMEOUT_MS = 1_500;

interface PeerRecord {
	id: string;
	name: string;
	secret: string;
	address: string | null;
	online: boolean;
	link: Link | null;
	/** Present when we dialled this partner (so we also own its reconnection). */
	dial: { host: string; port: number; socket: ClientSocket } | null;
}

interface ShareRecord {
	id: string;
	name: string;
	root: string;
	peerId: string;
	/** False while we are the offering side waiting for the partner to accept. */
	accepted: boolean;
	watcher: FSWatcher | null;
}

interface OfferRecord {
	id: string;
	name: string;
	peerId: string;
}

type FsMessage = 'fs-add' | 'fs-change' | 'fs-unlink' | 'fs-mkdir' | 'fs-rmdir';

const HOST_NAME =
	/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** Parse "host", "host:port" or "[v6]:port". Throws EngineError('invalid-address'). */
export function parseAddress(input: string): { host: string; port: number } {
	const text = input.trim();
	const bracketed = /^\[([0-9a-f:]+)\](?::(\d+))?$/i.exec(text);
	let host: string;
	let portText: string | undefined;
	if (bracketed) {
		host = bracketed[1] as string;
		portText = bracketed[2];
	} else {
		const parts = text.split(':');
		if (parts.length > 2) {
			throw new EngineError(
				'invalid-address',
				'Use host:port, for example 192.168.1.20:9000.',
			);
		}
		host = parts[0] as string;
		portText = parts[1];
	}
	const port = portText === undefined ? LIMITS.DEFAULT_PORT : Number(portText);
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new EngineError(
			'invalid-address',
			'The port must be between 1 and 65535.',
		);
	}
	const v4 = IPV4.exec(host);
	const validV4 = v4?.slice(1).every((octet) => Number(octet) <= 255) ?? false;
	const validV6 = bracketed !== null;
	if (!validV4 && !validV6 && !(HOST_NAME.test(host) && !v4)) {
		throw new EngineError(
			'invalid-address',
			'That is not a valid IP address or host name.',
		);
	}
	return { host, port };
}

/** IPv4 addresses of every external interface; the old code only matched names like "Wi-Fi" or "eth". */
export function localAddresses(): string[] {
	const found: string[] = [];
	for (const entries of Object.values(os.networkInterfaces())) {
		for (const entry of entries ?? []) {
			if (entry.family === 'IPv4' && !entry.internal) found.push(entry.address);
		}
	}
	const isPrivate = (a: string) =>
		/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a);
	return found.sort((a, b) => Number(isPrivate(b)) - Number(isPrivate(a)));
}

const linkOf = (socket: ServerSocket | ClientSocket): Link => ({
	emit: (event, payload) => {
		socket.emit(event, payload);
	},
	request: (event, timeoutMs) =>
		new Promise<void>((resolve) => {
			// Resolve on error too: an unreachable partner must not block removal.
			socket.timeout(timeoutMs).emit(event, undefined, () => resolve());
		}),
	on: (event, listener) => {
		socket.on(event, listener);
	},
	disconnect: () => {
		socket.disconnect();
	},
});

/**
 * Where a socket came from, as people write it. Node reports IPv4 peers on a
 * dual-stack server as "::ffff:192.168.1.5"; show and key them as plain IPv4.
 */
const remoteAddress = (socket: ServerSocket): string =>
	socket.handshake.address.replace(/^::ffff:/i, '');

const safeEqual = (a: string, b: string): boolean => {
	const left = Buffer.from(a);
	const right = Buffer.from(b);
	return left.length === right.length && timingSafeEqual(left, right);
};

export class SyncEngine {
	private readonly id = randomUUID();
	private readonly name: string;
	private readonly maxFileBytes: number;
	private readonly stabilityMs: number;
	private readonly peers = new Map<string, PeerRecord>();
	private readonly shares = new Map<string, ShareRecord>();
	private readonly offers = new Map<string, OfferRecord>();
	private readonly echo = new EchoGuard();
	private readonly listeners = new Set<() => void>();
	private notices: Notice[] = [];
	private noticeSeq = 0;
	private io: Server | null = null;
	private port = 0;

	private code = '';
	private codeExpiresAt = 0;
	private codeTimer: NodeJS.Timeout | null = null;
	private globalFailures = 0;
	private readonly failuresByAddress = new Map<
		string,
		{ count: number; resetAt: number }
	>();

	constructor(private readonly options: EngineOptions) {
		this.name = options.name.slice(0, 64) || 'This computer';
		this.maxFileBytes = options.maxFileBytes ?? LIMITS.MAX_FILE_BYTES;
		this.stabilityMs = options.stabilityMs ?? 500;
	}

	// ---------------------------------------------------------------- lifecycle

	async start(): Promise<void> {
		const http = createServer();
		const io = new Server(http, {
			serveClient: false,
			transports: ['websocket'],
			// A packet over this size makes socket.io close the connection, so keep it
			// just above the file cap; the old default of 1 MB silently dropped files.
			maxHttpBufferSize: this.maxFileBytes + LIMITS.ENVELOPE_BYTES,
		});
		io.use((socket, next) => this.authenticate(socket, next));
		io.on('connection', (socket) => this.onServerConnection(socket));
		await new Promise<void>((resolve, reject) => {
			http.once('error', (error: NodeJS.ErrnoException) => {
				reject(
					error.code === 'EADDRINUSE'
						? new EngineError(
								'port-in-use',
								`Port ${this.options.port} is already in use.`,
							)
						: error,
				);
			});
			http.listen(
				{ port: this.options.port, host: this.options.host },
				resolve,
			);
		});
		this.io = io;
		this.port = (http.address() as AddressInfo).port;
		this.rotateCode();
	}

	async stop(): Promise<void> {
		if (this.codeTimer) clearTimeout(this.codeTimer);
		for (const share of this.shares.values()) await share.watcher?.close();
		this.shares.clear();
		for (const peer of this.peers.values()) {
			peer.dial?.socket.disconnect();
			peer.link?.disconnect();
		}
		this.peers.clear();
		await new Promise<void>((resolve) => {
			if (!this.io) return resolve();
			this.io.close(() => resolve());
		});
		this.io = null;
	}

	/** Subscribe to state changes; returns the unsubscribe function. */
	onChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	getState(): EngineState {
		this.refreshCodeIfExpired();
		return {
			name: this.name,
			port: this.port,
			addresses: localAddresses(),
			pairingCode: this.code,
			pairingExpiresAt: this.codeExpiresAt,
			partners: [...this.peers.values()].map((p) => ({
				id: p.id,
				name: p.name,
				address: p.address,
				online: p.online,
			})),
			shares: [...this.shares.values()].map((s) => ({
				id: s.id,
				name: s.name,
				localPath: s.root,
				peerId: s.peerId,
				status: !s.accepted
					? 'waiting'
					: this.peers.get(s.peerId)?.online
						? 'active'
						: 'offline',
			})),
			offers: [...this.offers.values()].map((o) => ({
				id: o.id,
				name: o.name,
				peerId: o.peerId,
				peerName: this.peers.get(o.peerId)?.name ?? 'Unknown',
			})),
			notices: this.notices,
		};
	}

	// ----------------------------------------------------- actions the UI calls

	/** Pair with a partner: their address plus the code shown on their screen. */
	async addPartner(address: string, code: string): Promise<void> {
		const { host, port } = parseAddress(address);
		if (!/^\d{6}$/.test(code.trim())) {
			throw new EngineError('invalid-code', 'The pairing code is 6 digits.');
		}
		const local = new Set([
			'127.0.0.1',
			'localhost',
			'::1',
			...localAddresses(),
		]);
		if (port === this.port && local.has(host)) {
			throw new EngineError('self', 'That address is this computer.');
		}
		for (const peer of this.peers.values()) {
			if (peer.online && peer.dial?.host === host && peer.dial.port === port) {
				throw new EngineError(
					'duplicate',
					'You are already connected to that partner.',
				);
			}
		}

		const url = `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
		let session: { peerId: string; secret: string } | null = null;
		const socket = connect(url, {
			transports: ['websocket'],
			reconnection: false,
			timeout: LIMITS.CONNECT_TIMEOUT_MS,
			// A function, so every reconnect presents the secret and never the spent code.
			auth: (cb) =>
				cb(
					session
						? { kind: 'peer', peerId: this.id, secret: session.secret }
						: {
								kind: 'pair',
								peerId: this.id,
								name: this.name,
								code: code.trim(),
							},
				),
		});

		const welcome = await new Promise<MessageOf<'welcome'>>(
			(resolve, reject) => {
				const fail = (error: Error) => {
					socket.disconnect();
					reject(this.describeConnectError(error));
				};
				socket.once('connect_error', fail);
				socket.once('welcome', (raw: unknown) => {
					const parsed = Messages.welcome.safeParse(raw);
					if (parsed.success && parsed.data.secret) resolve(parsed.data);
					else fail(new Error('bad-handshake'));
				});
			},
		);

		session = { peerId: welcome.peerId, secret: welcome.secret as string };
		const peer = this.upsertPeer(
			welcome.peerId,
			welcome.name,
			session.secret,
			`${host}:${port}`,
		);
		peer.dial = { host, port, socket };
		const link = linkOf(socket);
		this.bindPeer(peer, link);
		this.markOnline(peer, link);

		// Pairing worked; from now on a dropped connection retries by itself.
		socket.io.reconnection(true);
		socket.io.reconnectionDelay(500);
		socket.on('welcome', (raw: unknown) => {
			// Server greets again after each automatic reconnect.
			if (Messages.welcome.safeParse(raw).success) this.markOnline(peer, link);
		});
		socket.on('connect_error', (error: Error) => {
			if (error.message === 'unauthorized') {
				this.notify(
					'warn',
					`${peer.name} no longer recognises this computer. Pair again.`,
				);
			}
		});
	}

	async removePartner(peerId: string): Promise<void> {
		const peer = this.peers.get(peerId);
		if (!peer)
			throw new EngineError('unknown-peer', 'That partner is not in the list.');
		if (peer.online) await peer.link?.request('bye', BYE_ACK_TIMEOUT_MS);
		await this.dropPeer(peer);
	}

	/** Pick a local folder and offer it to a partner. */
	async shareFolder(peerId: string): Promise<void> {
		const peer = this.requireOnline(peerId);
		const picked = await this.options.pickDirectory('Choose a folder to share');
		if (!picked) throw new EngineError('cancelled', 'No folder was chosen.');
		const root = path.resolve(picked);
		const stat = await fs.stat(root).catch(() => null);
		if (!stat?.isDirectory())
			throw new EngineError('not-a-folder', 'That is not a folder.');
		const name = path.basename(root);
		if (!Messages['share-offer'].shape.name.safeParse(name).success) {
			throw new EngineError(
				'unsafe-name',
				`"${name}" cannot be shared because of its name.`,
			);
		}
		for (const share of this.shares.values()) {
			if (share.peerId === peerId && share.root === root) {
				throw new EngineError(
					'duplicate',
					'That folder is already shared with this partner.',
				);
			}
		}
		const share: ShareRecord = {
			id: randomUUID(),
			name,
			root,
			peerId,
			accepted: false,
			watcher: null,
		};
		this.shares.set(share.id, share);
		this.send(peer, 'share-offer', { shareId: share.id, name });
		this.changed();
	}

	/** Accept an incoming offer by choosing where the folder should live. */
	async acceptOffer(offerId: string): Promise<void> {
		const offer = this.offers.get(offerId);
		if (!offer)
			throw new EngineError(
				'unknown-offer',
				'That offer is no longer available.',
			);
		const peer = this.requireOnline(offer.peerId);
		const parent = await this.options.pickDirectory(
			`Choose where to save "${offer.name}"`,
		);
		if (!parent) throw new EngineError('cancelled', 'No location was chosen.');
		const root = path.join(path.resolve(parent), offer.name);
		await fs.mkdir(root, { recursive: true });
		this.offers.delete(offerId);
		const share: ShareRecord = {
			id: offer.id,
			name: offer.name,
			root,
			peerId: peer.id,
			accepted: true,
			watcher: null,
		};
		this.shares.set(share.id, share);
		this.send(peer, 'share-accept', { shareId: share.id });
		await this.activate(share);
		this.changed();
	}

	declineOffer(offerId: string): void {
		const offer = this.offers.get(offerId);
		if (!offer)
			throw new EngineError(
				'unknown-offer',
				'That offer is no longer available.',
			);
		this.offers.delete(offerId);
		const peer = this.peers.get(offer.peerId);
		if (peer) this.send(peer, 'share-decline', { shareId: offer.id });
		this.changed();
	}

	async removeShare(shareId: string): Promise<void> {
		const share = this.shares.get(shareId);
		if (!share)
			throw new EngineError('unknown-share', 'That share does not exist.');
		const peer = this.peers.get(share.peerId);
		if (peer) this.send(peer, 'share-remove', { shareId });
		await this.closeShare(share);
		this.changed();
	}

	// ------------------------------------------------------------ pairing code

	private rotateCode(): void {
		this.code = String(randomInt(0, 1_000_000)).padStart(6, '0');
		this.codeExpiresAt = Date.now() + LIMITS.PAIRING_CODE_TTL_MS;
		this.globalFailures = 0;
		if (this.codeTimer) clearTimeout(this.codeTimer);
		this.codeTimer = setTimeout(() => {
			this.rotateCode();
			this.changed();
		}, LIMITS.PAIRING_CODE_TTL_MS);
		this.codeTimer.unref();
	}

	private refreshCodeIfExpired(): void {
		if (this.code && Date.now() > this.codeExpiresAt) this.rotateCode();
	}

	private isRateLimited(address: string): boolean {
		const entry = this.failuresByAddress.get(address);
		if (!entry) return false;
		if (Date.now() > entry.resetAt) {
			this.failuresByAddress.delete(address);
			return false;
		}
		return entry.count >= LIMITS.PAIRING_MAX_FAILURES_PER_ADDRESS;
	}

	private recordFailure(address: string): void {
		const now = Date.now();
		const entry = this.failuresByAddress.get(address);
		if (!entry || now > entry.resetAt) {
			this.failuresByAddress.set(address, {
				count: 1,
				resetAt: now + LIMITS.PAIRING_FAILURE_WINDOW_MS,
			});
		} else {
			entry.count += 1;
		}
		this.globalFailures += 1;
		if (this.globalFailures >= LIMITS.PAIRING_MAX_FAILURES_BEFORE_ROTATE) {
			this.rotateCode();
			this.notify(
				'warn',
				'Too many wrong pairing codes were tried, so the code was changed.',
			);
		}
	}

	// ----------------------------------------------------- server-side sockets

	/** socket.io middleware: nothing reaches a handler without a valid code or secret. */
	private authenticate(
		socket: ServerSocket,
		next: (error?: Error) => void,
	): void {
		const denial = this.verify(socket);
		if (denial) next(denial);
		else next();
	}

	/** The decision itself: an Error naming why we refuse, or null after recording who connected. */
	private verify(socket: ServerSocket): Error | null {
		const parsed = AuthSchema.safeParse(socket.handshake.auth);
		if (!parsed.success) return new Error('bad-handshake');
		const auth = parsed.data;
		if (auth.peerId === this.id) return new Error('self');

		if (auth.kind === 'pair') {
			const address = remoteAddress(socket);
			this.refreshCodeIfExpired();
			if (this.isRateLimited(address)) return new Error('rate-limited');
			if (!safeEqual(auth.code, this.code)) {
				this.recordFailure(address);
				return new Error('invalid-code');
			}
			socket.data = { peerId: auth.peerId, name: auth.name, pairing: true };
			return null;
		}
		const peer = this.peers.get(auth.peerId);
		if (!peer || !safeEqual(auth.secret, peer.secret)) {
			return new Error('unauthorized');
		}
		socket.data = { peerId: auth.peerId, pairing: false };
		return null;
	}

	private onServerConnection(socket: ServerSocket): void {
		const data = socket.data as {
			peerId: string;
			name?: string;
			pairing: boolean;
		};
		const link = linkOf(socket);
		let peer = this.peers.get(data.peerId);
		let secret: string | undefined;
		if (data.pairing) {
			secret = randomBytes(32).toString('hex');
			peer = this.upsertPeer(
				data.peerId,
				data.name ?? 'Partner',
				secret,
				remoteAddress(socket),
			);
			// A code is good for one pairing.
			this.rotateCode();
		}
		if (!peer) return void socket.disconnect();
		peer.address = peer.dial ? peer.address : remoteAddress(socket);
		this.bindPeer(peer, link);
		socket.emit('welcome', { peerId: this.id, name: this.name, secret });
		this.markOnline(peer, link);
	}

	private describeConnectError(error: Error): EngineError {
		const table: Record<string, [EngineErrorCode, string]> = {
			'invalid-code': [
				'invalid-code',
				'That pairing code is not right, or it has expired.',
			],
			'rate-limited': [
				'rate-limited',
				'Too many wrong codes. Wait a minute and try again.',
			],
			unauthorized: [
				'unauthorized',
				'The partner does not recognise this computer.',
			],
			self: ['self', 'That address is this computer.'],
		};
		const known = table[error.message];
		if (known) return new EngineError(known[0], known[1]);
		return new EngineError(
			'unreachable',
			'Could not reach that address. Check the IP, the port and that the app is open there.',
		);
	}

	// ------------------------------------------------------------ peer records

	private upsertPeer(
		id: string,
		name: string,
		secret: string,
		address: string | null,
	): PeerRecord {
		const existing = this.peers.get(id);
		if (existing) {
			// Pairing again replaces the secret and connection but keeps the shares.
			existing.link?.disconnect();
			existing.dial?.socket.disconnect();
			Object.assign(existing, {
				name,
				secret,
				address,
				link: null,
				dial: null,
				online: false,
			});
			return existing;
		}
		const peer: PeerRecord = {
			id,
			name,
			secret,
			address,
			online: false,
			link: null,
			dial: null,
		};
		this.peers.set(id, peer);
		return peer;
	}

	private requireOnline(peerId: string): PeerRecord {
		const peer = this.peers.get(peerId);
		if (!peer)
			throw new EngineError('unknown-peer', 'That partner is not in the list.');
		if (!peer.online)
			throw new EngineError(
				'not-connected',
				`${peer.name} is not connected right now.`,
			);
		return peer;
	}

	private markOnline(peer: PeerRecord, link: Link): void {
		peer.link = link;
		peer.online = true;
		this.notify('info', `${peer.name} is connected.`);
		for (const share of this.shares.values()) {
			if (share.peerId !== peer.id) continue;
			if (share.accepted)
				void this.activate(share).catch((e) =>
					this.fail(`Could not resume "${share.name}"`, e),
				);
			else
				this.send(peer, 'share-offer', { shareId: share.id, name: share.name });
		}
		this.changed();
	}

	private async dropPeer(peer: PeerRecord): Promise<void> {
		peer.dial?.socket.disconnect();
		peer.link?.disconnect();
		for (const share of [...this.shares.values()]) {
			if (share.peerId === peer.id) await this.closeShare(share);
		}
		for (const offer of [...this.offers.values()]) {
			if (offer.peerId === peer.id) this.offers.delete(offer.id);
		}
		this.peers.delete(peer.id);
		this.changed();
	}

	// --------------------------------------------------------- inbound messages

	private bindPeer(peer: PeerRecord, link: Link): void {
		link.on('disconnect', () => {
			if (peer.link !== link) return;
			peer.online = false;
			this.notify('warn', `${peer.name} disconnected.`);
			this.changed();
		});
		link.on('bye', (_payload, ack) => {
			this.notify('info', `${peer.name} removed this computer as a partner.`);
			void this.dropPeer(peer).finally(() => ack?.());
		});

		this.listen(peer, link, 'share-offer', (m) => {
			const pending = [...this.offers.values()].filter(
				(o) => o.peerId === peer.id,
			).length;
			if (pending >= LIMITS.MAX_PENDING_OFFERS_PER_PEER) {
				return this.notify(
					'warn',
					`Ignored an offer from ${peer.name}: too many are waiting.`,
				);
			}
			if (this.shares.has(m.shareId) || this.offers.has(m.shareId)) return;
			this.offers.set(m.shareId, {
				id: m.shareId,
				name: m.name,
				peerId: peer.id,
			});
			this.notify('info', `${peer.name} wants to share "${m.name}".`);
			this.changed();
		});
		this.listen(peer, link, 'share-accept', async (m) => {
			const share = this.ownShare(peer, m.shareId);
			if (!share || share.accepted) return;
			share.accepted = true;
			await this.activate(share);
			this.notify('info', `${peer.name} accepted "${share.name}".`);
			this.changed();
		});
		this.listen(peer, link, 'share-decline', async (m) => {
			const share = this.ownShare(peer, m.shareId);
			if (!share || share.accepted) return;
			await this.closeShare(share);
			this.notify('info', `${peer.name} declined "${share.name}".`);
			this.changed();
		});
		this.listen(peer, link, 'share-remove', async (m) => {
			const offer = this.offers.get(m.shareId);
			if (offer?.peerId === peer.id) this.offers.delete(m.shareId);
			const share = this.ownShare(peer, m.shareId);
			if (share) {
				await this.closeShare(share);
				this.notify('info', `${peer.name} stopped sharing "${share.name}".`);
			}
			this.changed();
		});
		for (const event of [
			'fs-add',
			'fs-change',
			'fs-unlink',
			'fs-mkdir',
			'fs-rmdir',
		] as const) {
			this.listen(peer, link, event, (m) => this.applyRemote(peer, event, m));
		}
	}

	/**
	 * Register one validated handler. Malformed payloads and handler failures
	 * become notices; nothing thrown here can reach the process.
	 */
	private listen<K extends MessageName>(
		peer: PeerRecord,
		link: Link,
		event: K,
		handler: (message: MessageOf<K>) => void | Promise<void>,
	): void {
		const schema = Messages[event] as unknown as z.ZodType<MessageOf<K>>;
		link.on(event, (raw) => {
			if (peer.link !== link) return;
			const parsed = schema.safeParse(raw);
			if (!parsed.success) {
				this.notify(
					'warn',
					`Ignored a malformed "${event}" message from ${peer.name}.`,
				);
				return;
			}
			void Promise.resolve()
				.then(() => handler(parsed.data))
				.catch((error) =>
					this.fail(`Could not handle "${event}" from ${peer.name}`, error),
				);
		});
	}

	/** A share that belongs to this peer; a peer can never touch another peer's shares. */
	private ownShare(peer: PeerRecord, shareId: string): ShareRecord | undefined {
		const share = this.shares.get(shareId);
		return share && share.peerId === peer.id ? share : undefined;
	}

	// ------------------------------------------------------- applying changes

	private async applyRemote<K extends FsMessage>(
		peer: PeerRecord,
		event: K,
		message: MessageOf<K>,
	): Promise<void> {
		const share = this.ownShare(peer, message.shareId);
		if (!share?.accepted) return;
		let target: string;
		try {
			target = resolveInside(share.root, message.path);
			await assertNoSymlinkEscape(share.root, target);
		} catch (error) {
			if (error instanceof PathEscapeError) {
				this.notify(
					'warn',
					`Blocked an unsafe path from ${peer.name} in "${share.name}" (${error.message}).`,
				);
				return;
			}
			throw error;
		}
		const file = `${share.id}:${message.path}`;
		const dir = `${share.id}:d:${message.path}`;

		if (event === 'fs-add' || event === 'fs-change') {
			const { data } = message as MessageOf<'fs-add'>;
			if (data.byteLength > this.maxFileBytes) {
				return this.notify(
					'warn',
					`Skipped "${message.path}" from ${peer.name}: larger than the ${Math.round(this.maxFileBytes / 1048576)} MB limit.`,
				);
			}
			const present = await exists(target);
			// Initial sync only creates what is missing; a live change overwrites.
			if (event === 'fs-add' && present) return;
			const hash = sha256(data);
			if (
				present &&
				sha256(await fs.readFile(target).catch(() => Buffer.alloc(0))) === hash
			)
				return;
			this.echo.expect(file, hash);
			await writeFileAtomic(target, data);
		} else if (event === 'fs-unlink') {
			if (await exists(target)) {
				this.echo.expect(file, 'unlink');
				await fs.rm(target, { force: true });
			}
		} else if (event === 'fs-mkdir') {
			if (!(await exists(target))) {
				this.echo.expect(dir, 'mkdir');
				await fs.mkdir(target, { recursive: true });
			}
		} else if (event === 'fs-rmdir' && (await exists(target))) {
			this.echo.expect(dir, 'rmdir');
			await fs.rm(target, { recursive: true, force: true });
		}
	}

	// ------------------------------------------------------ local file watching

	/** Start watching a share and push what is already in it. Safe to call again after a reconnect. */
	private async activate(share: ShareRecord): Promise<void> {
		if (!share.watcher) {
			const watcher = watch(share.root, {
				ignoreInitial: true,
				followSymlinks: false,
				awaitWriteFinish: {
					stabilityThreshold: this.stabilityMs,
					pollInterval: 25,
				},
				ignored: (candidate) => candidate.endsWith(TEMP_SUFFIX),
			});
			share.watcher = watcher;
			const on = (
				event: 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir',
			) =>
				watcher.on(event, (changed) => {
					void this.onLocal(share, event, changed).catch((e) =>
						this.fail(`Could not sync "${share.name}"`, e),
					);
				});
			for (const event of [
				'add',
				'change',
				'unlink',
				'addDir',
				'unlinkDir',
			] as const)
				on(event);
			watcher.on('error', (e) =>
				this.fail(`Watching "${share.name}" failed`, e),
			);
			await new Promise<void>((resolve) =>
				watcher.once('ready', () => resolve()),
			);
		}
		await this.pushAll(share);
	}

	private async closeShare(share: ShareRecord): Promise<void> {
		this.shares.delete(share.id);
		this.echo.forget(`${share.id}:`);
		await share.watcher?.close();
	}

	private async onLocal(
		share: ShareRecord,
		event: 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir',
		absolute: string,
	): Promise<void> {
		const peer = this.peers.get(share.peerId);
		const rel = toWirePath(share.root, absolute);
		if (!peer?.online || !rel) return;
		try {
			parseWirePath(rel);
		} catch {
			return this.notify(
				'warn',
				`Not synced: "${rel}" has a name that cannot be shared.`,
			);
		}
		const file = `${share.id}:${rel}`;
		const dir = `${share.id}:d:${rel}`;

		if (event === 'add' || event === 'change') {
			const data = await this.readWithinLimit(absolute, rel);
			if (!data || this.echo.consume(file, sha256(data))) return;
			this.send(peer, event === 'add' ? 'fs-add' : 'fs-change', {
				shareId: share.id,
				path: rel,
				data,
			});
		} else if (event === 'unlink') {
			if (!this.echo.consume(file, 'unlink'))
				this.send(peer, 'fs-unlink', { shareId: share.id, path: rel });
		} else if (event === 'addDir') {
			if (!this.echo.consume(dir, 'mkdir'))
				this.send(peer, 'fs-mkdir', { shareId: share.id, path: rel });
		} else if (!this.echo.consume(dir, 'rmdir')) {
			this.send(peer, 'fs-rmdir', { shareId: share.id, path: rel });
		}
	}

	/**
	 * Read a file unless it is gone or over the cap (then warn: failures are loud).
	 *
	 * Opens the file once and asks the open handle for its size. A path-based
	 * stat followed by a path-based read is a check-then-use race (the file can
	 * be swapped between the two calls, and CodeQL flags it as
	 * js/file-system-race); fstat on the handle checks the very file we read.
	 */
	private async readWithinLimit(
		absolute: string,
		rel: string,
	): Promise<Buffer | null> {
		let handle: fs.FileHandle | undefined;
		try {
			handle = await fs.open(absolute, 'r');
			const stat = await handle.stat();
			if (!stat.isFile()) return null;
			if (stat.size > this.maxFileBytes) {
				this.notify(
					'warn',
					`Not synced: "${rel}" is larger than the ${Math.round(this.maxFileBytes / 1048576)} MB limit.`,
				);
				return null;
			}
			return await handle.readFile();
		} catch (error) {
			// ENOENT: gone. EISDIR: a directory opened for reading (Windows reports EISDIR/EPERM).
			const code = (error as NodeJS.ErrnoException).code;
			if (code === 'ENOENT' || code === 'EISDIR') return null;
			throw error;
		} finally {
			await handle?.close();
		}
	}

	/** Send everything currently in the share (initial sync and after a reconnect). */
	private async pushAll(share: ShareRecord): Promise<void> {
		const peer = this.peers.get(share.peerId);
		if (!peer?.online) return;
		const visit = async (directory: string): Promise<void> => {
			for (const entry of await fs.readdir(directory, {
				withFileTypes: true,
			})) {
				if (entry.isSymbolicLink() || entry.name.endsWith(TEMP_SUFFIX))
					continue;
				const absolute = path.join(directory, entry.name);
				const rel = toWirePath(share.root, absolute);
				if (!rel) continue;
				try {
					parseWirePath(rel);
				} catch {
					this.notify(
						'warn',
						`Not synced: "${rel}" has a name that cannot be shared.`,
					);
					continue;
				}
				if (entry.isDirectory()) {
					this.send(peer, 'fs-mkdir', { shareId: share.id, path: rel });
					await visit(absolute);
				} else if (entry.isFile()) {
					const data = await this.readWithinLimit(absolute, rel);
					if (data)
						this.send(peer, 'fs-add', { shareId: share.id, path: rel, data });
				}
			}
		};
		await visit(share.root);
	}

	// ----------------------------------------------------------------- helpers

	private send<K extends MessageName>(
		peer: PeerRecord,
		event: K,
		payload: MessageOf<K>,
	): void {
		if (peer.online) peer.link?.emit(event, payload);
	}

	private notify(level: Notice['level'], message: string): void {
		this.noticeSeq += 1;
		this.notices = [
			...this.notices,
			{ id: this.noticeSeq, level, message, at: Date.now() },
		].slice(-LIMITS.MAX_NOTICES);
		this.changed();
	}

	private fail(context: string, error: unknown): void {
		const detail = error instanceof Error ? error.message : String(error);
		this.notify('error', `${context}: ${detail}`);
	}

	private changed(): void {
		for (const listener of this.listeners) listener();
	}
}
