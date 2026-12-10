/**
 * Path containment for everything a peer tells us to touch.
 *
 * Why this file exists: the old backend built `${shareRoot}\\${filePath}` from a
 * peer-supplied string with no checks, so `..\\..\\victim` wrote and deleted
 * outside the share (reproduced 2026-12-10, finding S2 in the plan). Here the
 * wire format is a POSIX-style relative path, every segment is validated, and
 * the final absolute path is re-checked against the real (symlink-resolved)
 * share root before any write.
 *
 * Original code; the rules are derived from Windows path semantics: the OS
 * trims trailing dots and spaces, treats `:` as a drive or stream separator,
 * and reserves device names such as CON and NUL.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

export class PathEscapeError extends Error {
	constructor(
		message: string,
		readonly offending: string,
	) {
		super(message);
		this.name = 'PathEscapeError';
	}
}

/** Longest relative path we accept from a peer (bytes of UTF-16 units, not a filesystem limit). */
export const MAX_WIRE_PATH_LENGTH = 1024;

// Device names are reserved on Windows with or without an extension (CON.txt).
// Rejected on every platform so a share synced from Linux can always land on Windows.
const RESERVED_NAME = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/** Validate one path segment. Returns a reason string, or null when it is fine. */
export function segmentProblem(segment: string): string | null {
	if (segment === '') return 'empty segment';
	if (segment === '.' || segment === '..') return 'dot segment';
	if (segment.includes('\0')) return 'NUL byte';
	if (/[\\:<>"|?*]/.test(segment)) return 'forbidden character';
	if (/[. ]$/.test(segment)) return 'trailing dot or space';
	if (RESERVED_NAME.test(segment)) return 'reserved device name';
	return null;
}

/** Split and validate a wire path ("a/b/c.txt"). Throws PathEscapeError. */
export function parseWirePath(rel: string): string[] {
	if (typeof rel !== 'string' || rel.length === 0) {
		throw new PathEscapeError('empty path', String(rel));
	}
	if (rel.length > MAX_WIRE_PATH_LENGTH) {
		throw new PathEscapeError('path too long', rel.slice(0, 40));
	}
	if (rel.startsWith('/')) throw new PathEscapeError('absolute path', rel);
	const segments = rel.split('/');
	for (const segment of segments) {
		const problem = segmentProblem(segment);
		if (problem) throw new PathEscapeError(problem, rel);
	}
	return segments;
}

/** Purely lexical containment check on already-resolved absolute paths. */
export function isInside(root: string, target: string): boolean {
	const relative = path.relative(root, target);
	// "..notes" is a legal file name, so match ".." exactly or ".." + separator.
	return (
		relative !== '' &&
		relative !== '..' &&
		!relative.startsWith(`..${path.sep}`) &&
		!path.isAbsolute(relative)
	);
}

/**
 * Resolve a wire path against a share root. Lexical only; call
 * `assertNoSymlinkEscape` before writing to cover links already on disk.
 */
export function resolveInside(root: string, rel: string): string {
	const segments = parseWirePath(rel);
	const absoluteRoot = path.resolve(root);
	const target = path.resolve(absoluteRoot, ...segments);
	if (!isInside(absoluteRoot, target)) {
		throw new PathEscapeError('escapes the share', rel);
	}
	return target;
}

/** Wire form of a path inside a share, or null when it is outside or is the root itself. */
export function toWirePath(root: string, absolute: string): string | null {
	const absoluteRoot = path.resolve(root);
	const target = path.resolve(absolute);
	if (!isInside(absoluteRoot, target)) return null;
	return path.relative(absoluteRoot, target).split(path.sep).join('/');
}

/**
 * Symlinks defeat lexical checks: a link inside the share that points outside
 * would let `resolveInside("link/x")` write elsewhere. Resolve the deepest
 * existing ancestor of the target and require it to stay under the real root.
 */
export async function assertNoSymlinkEscape(
	root: string,
	target: string,
): Promise<void> {
	const realRoot = await fs.realpath(root);
	let probe = target;
	for (;;) {
		try {
			const real = await fs.realpath(probe);
			if (real !== realRoot && !isInside(realRoot, real)) {
				throw new PathEscapeError('symlink leaves the share', target);
			}
			return;
		} catch (error) {
			if (error instanceof PathEscapeError) throw error;
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
			const parent = path.dirname(probe);
			if (parent === probe) return;
			probe = parent;
		}
	}
}
