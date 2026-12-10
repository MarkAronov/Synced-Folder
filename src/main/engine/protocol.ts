/**
 * The peer-to-peer wire protocol: limits, error codes and one zod schema per
 * message. Everything that crosses the network is parsed with these before the
 * engine looks at it (the old backend trusted every payload, and one malformed
 * event crashed the process; finding S6 in the plan).
 *
 * Event names keep the spirit of the old socket vocabulary (add-file and so on
 * became fs-add) but the protocol is new and not compatible with it.
 */
import { z } from 'zod';
import { MAX_WIRE_PATH_LENGTH, segmentProblem } from './paths';

/** Tunables live together so they can be found and documented. */
export const LIMITS = {
	/** Largest single file we send or accept. Bigger files are skipped with a visible warning. */
	MAX_FILE_BYTES: 50 * 1024 * 1024,
	/** Headroom above MAX_FILE_BYTES for the message envelope (ids, path). */
	ENVELOPE_BYTES: 64 * 1024,
	/** Offers a single peer may leave unanswered before we ignore more. */
	MAX_PENDING_OFFERS_PER_PEER: 20,
	/** A pairing code stops working after this long, used or not. */
	PAIRING_CODE_TTL_MS: 5 * 60_000,
	/** Wrong codes one address may try inside the window below. */
	PAIRING_MAX_FAILURES_PER_ADDRESS: 5,
	PAIRING_FAILURE_WINDOW_MS: 60_000,
	/** Wrong codes from anyone before the code is rotated (stops spread-out guessing). */
	PAIRING_MAX_FAILURES_BEFORE_ROTATE: 10,
	/** How long to wait for a partner to answer when pairing. */
	CONNECT_TIMEOUT_MS: 8_000,
	/** Notices kept for the UI. */
	MAX_NOTICES: 30,
	DEFAULT_PORT: 9000,
} as const;

/** Stable codes the UI can map to messages. */
export type EngineErrorCode =
	| 'invalid-address'
	| 'invalid-code'
	| 'rate-limited'
	| 'unreachable'
	| 'unauthorized'
	| 'self'
	| 'duplicate'
	| 'unknown-peer'
	| 'unknown-offer'
	| 'unknown-share'
	| 'not-connected'
	| 'cancelled'
	| 'unsafe-name'
	| 'not-a-folder'
	| 'port-in-use';

export class EngineError extends Error {
	constructor(
		readonly code: EngineErrorCode,
		message: string,
	) {
		super(message);
		this.name = 'EngineError';
	}
}

const id = z.uuid();
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);

export const peerName = z.string().min(1).max(64);
/** A shared folder's name becomes one directory on the other machine, so it must be one safe segment. */
export const shareName = z
	.string()
	.min(1)
	.max(100)
	.refine((name) => segmentProblem(name) === null, 'unsafe folder name');
const wirePath = z.string().min(1).max(MAX_WIRE_PATH_LENGTH);
// custom() keeps the plain Uint8Array type; instanceof() would demand ArrayBuffer-backed bytes, which Buffer is not.
const bytes = z.custom<Uint8Array>((value) => value instanceof Uint8Array);

/** What a connecting socket must present (socket.io `auth`). */
export const AuthSchema = z.discriminatedUnion('kind', [
	z.object({
		kind: z.literal('pair'),
		peerId: id,
		name: peerName,
		code: z.string().regex(/^\d{6}$/),
	}),
	z.object({ kind: z.literal('peer'), peerId: id, secret: hex64 }),
]);
export type Auth = z.infer<typeof AuthSchema>;

export const Messages = {
	/** Server to client right after authentication. `secret` is present only when pairing. */
	welcome: z.object({ peerId: id, name: peerName, secret: hex64.optional() }),
	'share-offer': z.object({ shareId: id, name: shareName }),
	'share-accept': z.object({ shareId: id }),
	'share-decline': z.object({ shareId: id }),
	'share-remove': z.object({ shareId: id }),
	'fs-add': z.object({ shareId: id, path: wirePath, data: bytes }),
	'fs-change': z.object({ shareId: id, path: wirePath, data: bytes }),
	'fs-unlink': z.object({ shareId: id, path: wirePath }),
	'fs-mkdir': z.object({ shareId: id, path: wirePath }),
	'fs-rmdir': z.object({ shareId: id, path: wirePath }),
} as const;

export type MessageName = keyof typeof Messages;
export type MessageOf<K extends MessageName> = z.infer<(typeof Messages)[K]>;

/** What the UI is allowed to see. Plain data, safe to send over IPC. */
export interface PartnerView {
	id: string;
	name: string;
	/** How we reach them, or the address they connected from. */
	address: string | null;
	online: boolean;
}
export interface ShareView {
	id: string;
	name: string;
	localPath: string;
	peerId: string;
	/** waiting: offered, not yet accepted. active: syncing. offline: partner not connected. */
	status: 'waiting' | 'active' | 'offline';
}
export interface OfferView {
	id: string;
	name: string;
	peerId: string;
	peerName: string;
}
export interface Notice {
	id: number;
	level: 'info' | 'warn' | 'error';
	message: string;
	at: number;
}
export interface EngineState {
	name: string;
	port: number;
	/** Local IPv4 addresses a partner could use. */
	addresses: string[];
	pairingCode: string;
	pairingExpiresAt: number;
	partners: PartnerView[];
	shares: ShareView[];
	offers: OfferView[];
	notices: Notice[];
}
