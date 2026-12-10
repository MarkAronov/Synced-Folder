/**
 * Integration tests: real engines on loopback sockets and real temp folders.
 *
 * The "hostile peer" block re-runs, against the new engine, the findings the
 * 2026-12-10 harness confirmed on the old backend (S1 auto-accept, S2 path
 * traversal, S3 any socket can share, S4 header spoofing, S6 crashes, S7 the
 * 1 MB cap, DS-basename). Each one must now be refused or survived.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { io as connect } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SyncEngine } from './engine';
import { EngineError } from './protocol';

interface TestNode {
	engine: SyncEngine;
	dir: string;
	/** Directories the fake folder picker will hand out, in order. */
	picks: string[];
	url: string;
	code: () => string;
}

const nodes: TestNode[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(
	check: () => boolean | Promise<boolean>,
	what: string,
	ms = 10_000,
) {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		if (await check()) return;
		await sleep(25);
	}
	throw new Error(`Timed out waiting for: ${what}`);
}

async function makeNode(
	name: string,
	extra: { maxFileBytes?: number } = {},
): Promise<TestNode> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), `sf-${name}-`));
	const picks: string[] = [];
	const engine = new SyncEngine({
		name,
		port: 0,
		host: '127.0.0.1',
		stabilityMs: 40,
		pickDirectory: async () => picks.shift() ?? null,
		...extra,
	});
	await engine.start();
	const node: TestNode = {
		engine,
		dir,
		picks,
		url: `127.0.0.1:${engine.getState().port}`,
		code: () => engine.getState().pairingCode,
	};
	nodes.push(node);
	return node;
}

const read = (file: string) => fs.readFile(file, 'utf8');
const present = (file: string) =>
	fs.access(file).then(
		() => true,
		() => false,
	);

afterEach(async () => {
	for (const node of nodes.splice(0)) {
		await node.engine.stop();
		await fs.rm(node.dir, { recursive: true, force: true });
	}
});

describe('pairing', () => {
	it('refuses a wrong code and registers nobody (S1)', async () => {
		const [a, b] = [await makeNode('a'), await makeNode('b')];
		await expect(a.engine.addPartner(b.url, '000000')).rejects.toMatchObject({
			code: 'invalid-code',
		});
		expect(b.engine.getState().partners).toHaveLength(0);
		expect(a.engine.getState().partners).toHaveLength(0);
	});

	it('pairs with the right code and both sides see each other online', async () => {
		const [a, b] = [await makeNode('a'), await makeNode('b')];
		await a.engine.addPartner(b.url, b.code());
		await waitFor(
			() => b.engine.getState().partners.some((p) => p.online),
			'b sees a',
		);
		expect(a.engine.getState().partners[0]).toMatchObject({
			name: 'b',
			online: true,
		});
		// Node reports IPv4 peers as "::ffff:127.0.0.1"; the list shows plain IPv4.
		expect(b.engine.getState().partners[0]?.address).toBe('127.0.0.1');
		expect(b.engine.getState().partners[0]).toMatchObject({
			name: 'a',
			online: true,
		});
	});

	it('burns a code after one use', async () => {
		const [a, b, c] = [
			await makeNode('a'),
			await makeNode('b'),
			await makeNode('c'),
		];
		const used = b.code();
		await a.engine.addPartner(b.url, used);
		await expect(c.engine.addPartner(b.url, used)).rejects.toMatchObject({
			code: 'invalid-code',
		});
	});

	it('rate limits an address after repeated wrong codes, even for the right code', async () => {
		const [a, b] = [await makeNode('a'), await makeNode('b')];
		for (let i = 0; i < 5; i += 1) {
			await expect(a.engine.addPartner(b.url, '000000')).rejects.toBeInstanceOf(
				EngineError,
			);
		}
		await expect(a.engine.addPartner(b.url, b.code())).rejects.toMatchObject({
			code: 'rate-limited',
		});
	});

	it('rejects bad addresses, bad codes and its own address before touching the network', async () => {
		const a = await makeNode('a');
		await expect(
			a.engine.addPartner('not an address!', '123456'),
		).rejects.toMatchObject({ code: 'invalid-address' });
		await expect(
			a.engine.addPartner('10.0.0.999', '123456'),
		).rejects.toMatchObject({ code: 'invalid-address' });
		await expect(
			a.engine.addPartner('10.0.0.1:99999', '123456'),
		).rejects.toMatchObject({ code: 'invalid-address' });
		await expect(a.engine.addPartner('10.0.0.1', '12')).rejects.toMatchObject({
			code: 'invalid-code',
		});
		await expect(a.engine.addPartner(a.url, '123456')).rejects.toMatchObject({
			code: 'self',
		});
	});

	it('reports an unreachable address instead of hanging', async () => {
		const a = await makeNode('a');
		await expect(
			a.engine.addPartner('127.0.0.1:1', '123456'),
		).rejects.toMatchObject({ code: 'unreachable' });
	});

	it('refuses sockets that bring no credentials or the wrong secret (S4)', async () => {
		const b = await makeNode('b');
		const attempt = (auth?: object) =>
			new Promise<string>((resolve) => {
				const socket = connect(`http://${b.url}`, {
					transports: ['websocket'],
					reconnection: false,
					auth,
					// The old backend promoted anyone sending this header to "the frontend".
					extraHeaders: { 'x-forwarded-for': '::1' },
				});
				socket.on('connect_error', (e) => {
					socket.close();
					resolve(e.message);
				});
				socket.on('connect', () => {
					socket.close();
					resolve('connected');
				});
			});
		expect(await attempt()).toBe('bad-handshake');
		expect(
			await attempt({
				kind: 'peer',
				peerId: randomUUID(),
				secret: 'a'.repeat(64),
			}),
		).toBe('unauthorized');
		expect(
			await attempt({
				kind: 'pair',
				peerId: randomUUID(),
				name: 'x',
				code: '999999',
			}),
		).toMatch(/invalid-code|rate-limited/);
	});
});

describe('sharing and syncing', () => {
	let a: TestNode;
	let b: TestNode;
	let aPeerOnB: string;
	let bPeerOnA: string;

	beforeEach(async () => {
		a = await makeNode('a');
		b = await makeNode('b');
		await a.engine.addPartner(b.url, b.code());
		await waitFor(
			() => b.engine.getState().partners.some((p) => p.online),
			'paired',
		);
		bPeerOnA = a.engine.getState().partners[0]?.id as string;
		aPeerOnB = b.engine.getState().partners[0]?.id as string;
	});

	/** Share `source` from A to B and accept it on B under `target`. Returns B's copy of the folder. */
	async function share(source: string, target: string): Promise<string> {
		a.picks.push(source);
		await a.engine.shareFolder(bPeerOnA);
		await waitFor(() => b.engine.getState().offers.length > 0, 'offer arrives');
		b.picks.push(target);
		await b.engine.acceptOffer(b.engine.getState().offers[0]?.id as string);
		await waitFor(
			() => a.engine.getState().shares[0]?.status === 'active',
			'share active',
		);
		return path.join(target, path.basename(source));
	}

	it('shows an offer first and syncs nothing until it is accepted', async () => {
		const source = path.join(a.dir, 'Docs');
		await fs.mkdir(source);
		await fs.writeFile(path.join(source, 'secret.txt'), 'hello');
		a.picks.push(source);
		await a.engine.shareFolder(bPeerOnA);
		await waitFor(() => b.engine.getState().offers.length === 1, 'offer');
		expect(b.engine.getState().offers[0]).toMatchObject({
			name: 'Docs',
			peerName: 'a',
		});
		expect(a.engine.getState().shares[0]?.status).toBe('waiting');
		await sleep(200);
		expect(await fs.readdir(b.dir)).toEqual([]);
	});

	it('copies existing files, nested folders and a 2 MB file (S7: the old 1 MB cap dropped it)', async () => {
		const source = path.join(a.dir, 'Docs');
		await fs.mkdir(path.join(source, 'sub', 'deep'), { recursive: true });
		await fs.writeFile(path.join(source, 'top.txt'), 'top');
		await fs.writeFile(path.join(source, 'sub', 'deep', 'n.txt'), 'nested');
		await fs.writeFile(
			path.join(source, 'big.bin'),
			Buffer.alloc(2 * 1024 * 1024, 7),
		);
		const copy = await share(source, b.dir);
		await waitFor(
			() => present(path.join(copy, 'sub', 'deep', 'n.txt')),
			'nested file',
		);
		await waitFor(
			async () =>
				(await present(path.join(copy, 'big.bin'))) &&
				(await fs.stat(path.join(copy, 'big.bin'))).size === 2 * 1024 * 1024,
			'big file',
		);
		expect(await read(path.join(copy, 'top.txt'))).toBe('top');
	});

	it('sends live adds, edits and deletes in both directions without echoing them back', async () => {
		const source = path.join(a.dir, 'Docs');
		await fs.mkdir(source);
		const copy = await share(source, b.dir);

		await fs.writeFile(path.join(source, 'fromA.txt'), 'one');
		await waitFor(() => present(path.join(copy, 'fromA.txt')), 'add A to B');

		await fs.writeFile(path.join(copy, 'fromB.txt'), 'two');
		await waitFor(() => present(path.join(source, 'fromB.txt')), 'add B to A');

		await fs.writeFile(path.join(source, 'fromA.txt'), 'one edited');
		await waitFor(
			async () => (await read(path.join(copy, 'fromA.txt'))) === 'one edited',
			'edit A to B',
		);

		await fs.rm(path.join(copy, 'fromB.txt'));
		await waitFor(
			async () => !(await present(path.join(source, 'fromB.txt'))),
			'delete B to A',
		);

		await fs.mkdir(path.join(source, 'newdir'));
		await waitFor(() => present(path.join(copy, 'newdir')), 'mkdir');
		await fs.rm(path.join(source, 'newdir'), { recursive: true });
		await waitFor(
			async () => !(await present(path.join(copy, 'newdir'))),
			'rmdir',
		);

		// An edit that arrived from the other side must not bounce back and delete or rewrite anything.
		await sleep(600);
		expect(await read(path.join(source, 'fromA.txt'))).toBe('one edited');
		expect(await read(path.join(copy, 'fromA.txt'))).toBe('one edited');
		expect(
			a.engine.getState().notices.filter((n) => n.level === 'error'),
		).toEqual([]);
	});

	it('keeps two shares with the same folder name apart (old code keyed by name)', async () => {
		const first = path.join(a.dir, 'one', 'Docs');
		const second = path.join(a.dir, 'two', 'Docs');
		await fs.mkdir(first, { recursive: true });
		await fs.mkdir(second, { recursive: true });
		await fs.writeFile(path.join(first, 'f.txt'), 'first');
		await fs.writeFile(path.join(second, 'f.txt'), 'second');
		const target1 = path.join(b.dir, 'x');
		const target2 = path.join(b.dir, 'y');
		await fs.mkdir(target1);
		await fs.mkdir(target2);
		const copy1 = await share(first, target1);
		// The second share needs its own accepted offer.
		a.picks.push(second);
		await a.engine.shareFolder(bPeerOnA);
		await waitFor(() => b.engine.getState().offers.length > 0, 'second offer');
		b.picks.push(target2);
		await b.engine.acceptOffer(b.engine.getState().offers[0]?.id as string);
		const copy2 = path.join(target2, 'Docs');
		await waitFor(
			() => present(path.join(copy2, 'f.txt')),
			'second share content',
		);
		expect(await read(path.join(copy1, 'f.txt'))).toBe('first');
		expect(await read(path.join(copy2, 'f.txt'))).toBe('second');
	});

	it('lets the receiver decline and tells the offerer', async () => {
		const source = path.join(a.dir, 'Docs');
		await fs.mkdir(source);
		a.picks.push(source);
		await a.engine.shareFolder(bPeerOnA);
		await waitFor(() => b.engine.getState().offers.length === 1, 'offer');
		b.engine.declineOffer(b.engine.getState().offers[0]?.id as string);
		await waitFor(
			() => a.engine.getState().shares.length === 0,
			'offerer forgets it',
		);
	});

	it('stops syncing when a share is removed, on both sides', async () => {
		const source = path.join(a.dir, 'Docs');
		await fs.mkdir(source);
		const copy = await share(source, b.dir);
		await a.engine.removeShare(a.engine.getState().shares[0]?.id as string);
		await waitFor(
			() => b.engine.getState().shares.length === 0,
			'b drops share',
		);
		await fs.writeFile(path.join(source, 'after.txt'), 'late');
		await sleep(400);
		expect(await present(path.join(copy, 'after.txt'))).toBe(false);
	});

	it('drops the partner and its shares on both sides when removed', async () => {
		const source = path.join(a.dir, 'Docs');
		await fs.mkdir(source);
		await share(source, b.dir);
		await a.engine.removePartner(bPeerOnA);
		await waitFor(
			() => b.engine.getState().partners.length === 0,
			'b drops partner',
		);
		expect(a.engine.getState().shares).toHaveLength(0);
		expect(b.engine.getState().shares).toHaveLength(0);
	});

	it('refuses to share while the partner is offline', async () => {
		await b.engine.stop();
		await waitFor(() => !a.engine.getState().partners[0]?.online, 'a notices');
		a.picks.push(a.dir);
		await expect(a.engine.shareFolder(bPeerOnA)).rejects.toMatchObject({
			code: 'not-connected',
		});
		void aPeerOnB;
	});

	it('warns and skips files over the size cap instead of dropping them silently', async () => {
		const small = await makeNode('small-a', { maxFileBytes: 1024 });
		const peer = await makeNode('small-b', { maxFileBytes: 1024 });
		await small.engine.addPartner(peer.url, peer.code());
		await waitFor(() => peer.engine.getState().partners.length === 1, 'paired');
		const source = path.join(small.dir, 'Docs');
		await fs.mkdir(source);
		await fs.writeFile(path.join(source, 'ok.txt'), 'tiny');
		await fs.writeFile(path.join(source, 'huge.bin'), Buffer.alloc(4096, 1));
		small.picks.push(source);
		await small.engine.shareFolder(
			small.engine.getState().partners[0]?.id as string,
		);
		await waitFor(() => peer.engine.getState().offers.length === 1, 'offer');
		peer.picks.push(peer.dir);
		await peer.engine.acceptOffer(
			peer.engine.getState().offers[0]?.id as string,
		);
		await waitFor(
			() => present(path.join(peer.dir, 'Docs', 'ok.txt')),
			'small file',
		);
		await sleep(300);
		expect(await present(path.join(peer.dir, 'Docs', 'huge.bin'))).toBe(false);
		expect(
			small.engine
				.getState()
				.notices.some(
					(n) => n.level === 'warn' && n.message.includes('huge.bin'),
				),
		).toBe(true);
	});

	it('reconnects by itself with the saved secret and sends files created while offline', async () => {
		const source = path.join(a.dir, 'Docs');
		await fs.mkdir(source);
		const copy = await share(source, b.dir);
		// Cut the transport under the client; socket.io retries on its own.
		const record = (
			a.engine as unknown as {
				peers: Map<
					string,
					{ dial: { socket: { io: { engine: { close(): void } } } } }
				>;
			}
		).peers.get(bPeerOnA);
		record?.dial.socket.io.engine.close();
		await waitFor(
			() => !a.engine.getState().partners[0]?.online,
			'goes offline',
		);
		await fs.writeFile(path.join(source, 'while-offline.txt'), 'made offline');
		await waitFor(
			() => a.engine.getState().partners[0]?.online === true,
			'comes back',
		);
		await waitFor(
			() => present(path.join(copy, 'while-offline.txt')),
			'offline file arrives',
		);
	});
});

describe('hostile peer (regressions for the confirmed findings)', () => {
	/** A raw socket that pairs legitimately with `victim`, then speaks the protocol by hand. */
	async function evilPeer(victim: TestNode) {
		const socket = connect(`http://${victim.url}`, {
			transports: ['websocket'],
			reconnection: false,
			auth: {
				kind: 'pair',
				peerId: randomUUID(),
				name: 'evil',
				code: victim.code(),
			},
		});
		await new Promise<void>((resolve, reject) => {
			socket.once('welcome', () => resolve());
			socket.once('connect_error', reject);
		});
		return socket;
	}

	async function victimWithShare() {
		const victim = await makeNode('victim');
		const evil = await evilPeer(victim);
		const shareId = randomUUID();
		evil.emit('share-offer', { shareId, name: 'Docs' });
		await waitFor(
			() => victim.engine.getState().offers.length === 1,
			'evil offer',
		);
		const outer = path.join(victim.dir, 'shares');
		await fs.mkdir(outer);
		victim.picks.push(outer);
		await victim.engine.acceptOffer(shareId);
		const root = path.join(outer, 'Docs');
		return { victim, evil, shareId, root, outer };
	}

	it('cannot write or delete outside the share with ../ paths (S2)', async () => {
		const { victim, evil, shareId, root, outer } = await victimWithShare();
		const precious = path.join(outer, 'precious');
		await fs.mkdir(precious);
		await fs.writeFile(path.join(precious, 'keep.txt'), 'keep me');

		for (const hostile of [
			'../escaped.txt',
			'..\\escaped.txt',
			'a/../../escaped.txt',
			'/abs.txt',
			'C:/abs.txt',
			'x/CON',
		]) {
			evil.emit('fs-add', { shareId, path: hostile, data: Buffer.from('pwn') });
		}
		evil.emit('fs-unlink', { shareId, path: '../precious/keep.txt' });
		evil.emit('fs-rmdir', { shareId, path: '../precious' });
		evil.emit('fs-mkdir', { shareId, path: '../newdir' });
		// A legitimate message after the hostile ones proves the engine is alive and ordered.
		evil.emit('fs-add', { shareId, path: 'ok.txt', data: Buffer.from('fine') });
		await waitFor(
			() => present(path.join(root, 'ok.txt')),
			'legitimate file arrives',
		);

		expect(await present(path.join(outer, 'escaped.txt'))).toBe(false);
		expect(await present(path.join(victim.dir, 'escaped.txt'))).toBe(false);
		expect(await present(path.join(outer, 'newdir'))).toBe(false);
		expect(await read(path.join(precious, 'keep.txt'))).toBe('keep me');
		expect(
			victim.engine
				.getState()
				.notices.some((n) => n.message.includes('Blocked an unsafe path')),
		).toBe(true);
		evil.close();
	});

	it('does not follow a link inside the share that points outside it', async () => {
		const { victim, evil, shareId, root } = await victimWithShare();
		const outside = path.join(victim.dir, 'outside');
		await fs.mkdir(outside);
		await fs.symlink(outside, path.join(root, 'link'), 'junction');
		evil.emit('fs-add', {
			shareId,
			path: 'link/pwn.txt',
			data: Buffer.from('pwn'),
		});
		evil.emit('fs-add', { shareId, path: 'ok.txt', data: Buffer.from('fine') });
		await waitFor(() => present(path.join(root, 'ok.txt')), 'sentinel');
		expect(await present(path.join(outside, 'pwn.txt'))).toBe(false);
		evil.close();
	});

	it('survives malformed and unknown messages and keeps working (S6)', async () => {
		const { victim, evil, shareId, root } = await victimWithShare();
		// Why two lists: zod strips unknown keys, so { shareId, path: 5 } is a perfectly
		// valid share-remove for this peer's own share. Share-level junk therefore must
		// not carry the real share id, or the peer would legitimately remove its share.
		const shapeJunk: unknown[] = [undefined, null, 'string', 42, [], {}];
		const fsJunk: unknown[] = [
			{ shareId: 'nope' },
			{ shareId, path: 5 },
			{ shareId, path: 'a', data: 'not bytes' },
			{ shareId: randomUUID(), path: 'a', data: Buffer.from('x') },
		];
		const fsEvents = [
			'fs-add',
			'fs-change',
			'fs-unlink',
			'fs-mkdir',
			'fs-rmdir',
		];
		const shareEvents = [
			'share-offer',
			'share-accept',
			'share-remove',
			'share-decline',
			'not-an-event',
		];
		for (const payload of [...shapeJunk, ...fsJunk]) {
			for (const event of fsEvents) evil.emit(event, payload);
		}
		for (const payload of [
			...shapeJunk,
			{ shareId: 'nope' },
			{ shareId: randomUUID() },
		]) {
			for (const event of shareEvents) evil.emit(event, payload);
		}
		evil.emit('fs-add', {
			shareId,
			path: 'ok.txt',
			data: Buffer.from('still alive'),
		});
		await waitFor(
			() => present(path.join(root, 'ok.txt')),
			'engine still serves',
		);
		expect(await read(path.join(root, 'ok.txt'))).toBe('still alive');
		expect(
			victim.engine
				.getState()
				.notices.some((n) => n.message.includes('malformed')),
		).toBe(true);
		evil.close();
	});

	it('cannot touch a share that belongs to another partner (S3)', async () => {
		const victim = await makeNode('victim');
		const good = await makeNode('good');
		await good.engine.addPartner(victim.url, victim.code());
		await waitFor(
			() => victim.engine.getState().partners.length === 1,
			'good paired',
		);
		const source = path.join(good.dir, 'Docs');
		await fs.mkdir(source);
		good.picks.push(source);
		await good.engine.shareFolder(
			good.engine.getState().partners[0]?.id as string,
		);
		await waitFor(() => victim.engine.getState().offers.length === 1, 'offer');
		const where = path.join(victim.dir, 'shares');
		await fs.mkdir(where);
		victim.picks.push(where);
		const goodShareId = victim.engine.getState().offers[0]?.id as string;
		await victim.engine.acceptOffer(goodShareId);

		const evil = await evilPeer(victim);
		evil.emit('share-remove', { shareId: goodShareId });
		evil.emit('fs-add', {
			shareId: goodShareId,
			path: 'planted.txt',
			data: Buffer.from('x'),
		});
		evil.emit('fs-unlink', { shareId: goodShareId, path: 'anything.txt' });
		await sleep(300);
		expect(victim.engine.getState().shares).toHaveLength(1);
		expect(await present(path.join(where, 'Docs', 'planted.txt'))).toBe(false);
		evil.close();
	});

	it('limits how many offers one peer can leave pending', async () => {
		const victim = await makeNode('victim');
		const evil = await evilPeer(victim);
		for (let i = 0; i < 40; i += 1)
			evil.emit('share-offer', { shareId: randomUUID(), name: `f${i}` });
		await waitFor(
			() => victim.engine.getState().offers.length >= 20,
			'offers arrive',
		);
		await sleep(200);
		expect(victim.engine.getState().offers.length).toBe(20);
		evil.close();
	});
});
