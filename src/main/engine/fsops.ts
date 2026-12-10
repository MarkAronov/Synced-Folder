/**
 * Small filesystem helpers the sync engine shares: atomic writes, hashing and
 * the echo guard. Original code (the old backend wrote files in place and used
 * one global array of peer IPs as its echo suppression).
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Suffix of the temp file used while writing. The watcher ignores names with
 * this suffix so a half-written file is never announced to a peer.
 */
export const TEMP_SUFFIX = '.sf-tmp';

export const sha256 = (data: Uint8Array): string =>
	createHash('sha256').update(data).digest('hex');

/**
 * Write via a temp file in the same directory, then rename over the target.
 * A crash mid-write leaves the old file intact; the old code unlinked first
 * and then wrote, so a crash in between lost the file.
 */
export async function writeFileAtomic(
	target: string,
	data: Uint8Array,
): Promise<void> {
	await fs.mkdir(path.dirname(target), { recursive: true });
	const temp = path.join(
		path.dirname(target),
		`.${path.basename(target)}.${randomBytes(6).toString('hex')}${TEMP_SUFFIX}`,
	);
	try {
		await fs.writeFile(temp, data);
		await fs.rename(temp, target);
	} catch (error) {
		await fs.rm(temp, { force: true });
		throw error;
	}
}

/** True when something (file, dir or link) exists at the path. */
export async function exists(target: string): Promise<boolean> {
	try {
		await fs.lstat(target);
		return true;
	} catch {
		return false;
	}
}

/** How long we remember a change we made ourselves (tunable: bounds echo memory). */
export const ECHO_TTL_MS = 10_000;

/**
 * Remembers filesystem changes the engine applied on behalf of a peer so the
 * watcher does not send them straight back.
 *
 * Keyed by share and path; a file is matched by content hash, so a genuine
 * local edit made right after a remote one is not swallowed. Replaces the old
 * global `tempBannedUsers` array, which suppressed whichever event came next
 * from that peer regardless of what it was.
 */
export class EchoGuard {
	private readonly pending = new Map<
		string,
		{ marker: string; expires: number }
	>();

	constructor(
		private readonly ttlMs: number = ECHO_TTL_MS,
		private readonly now: () => number = Date.now,
	) {}

	/** Record that we are about to cause a local event with this marker. */
	expect(key: string, marker: string): void {
		this.pending.set(key, { marker, expires: this.now() + this.ttlMs });
	}

	/** True (once) when a local event matches something we caused ourselves. */
	consume(key: string, marker: string): boolean {
		const entry = this.pending.get(key);
		if (!entry) return false;
		this.pending.delete(key);
		return entry.expires >= this.now() && entry.marker === marker;
	}

	/** Drop everything for a share, used when it is removed. */
	forget(prefix: string): void {
		for (const key of this.pending.keys()) {
			if (key.startsWith(prefix)) this.pending.delete(key);
		}
	}
}
