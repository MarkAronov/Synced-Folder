import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	EchoGuard,
	exists,
	sha256,
	TEMP_SUFFIX,
	writeFileAtomic,
} from './fsops';

let dir: string;
beforeEach(async () => {
	dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-fsops-'));
});
afterEach(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});

describe('writeFileAtomic', () => {
	it('creates parent directories and writes the bytes', async () => {
		const target = path.join(dir, 'a', 'b', 'f.bin');
		await writeFileAtomic(target, Buffer.from([1, 2, 3]));
		expect([...(await fs.readFile(target))]).toEqual([1, 2, 3]);
	});

	it('replaces an existing file and leaves no temp file behind', async () => {
		const target = path.join(dir, 'f.txt');
		await fs.writeFile(target, 'old');
		await writeFileAtomic(target, Buffer.from('new'));
		expect(await fs.readFile(target, 'utf8')).toBe('new');
		const leftovers = (await fs.readdir(dir)).filter((n) =>
			n.endsWith(TEMP_SUFFIX),
		);
		expect(leftovers).toEqual([]);
	});

	it('keeps the old file when the write fails', async () => {
		// A directory at the target path makes the final rename fail.
		const target = path.join(dir, 'taken');
		await fs.mkdir(target);
		await expect(writeFileAtomic(target, Buffer.from('x'))).rejects.toThrow();
		expect((await fs.stat(target)).isDirectory()).toBe(true);
		expect(
			(await fs.readdir(dir)).filter((n) => n.endsWith(TEMP_SUFFIX)),
		).toEqual([]);
	});
});

describe('exists / sha256', () => {
	it('reports presence', async () => {
		expect(await exists(path.join(dir, 'nope'))).toBe(false);
		expect(await exists(dir)).toBe(true);
	});
	it('hashes content deterministically', () => {
		expect(sha256(Buffer.from('a'))).toBe(sha256(Buffer.from('a')));
		expect(sha256(Buffer.from('a'))).not.toBe(sha256(Buffer.from('b')));
	});
});

describe('EchoGuard', () => {
	it('swallows exactly one matching event', () => {
		const guard = new EchoGuard();
		guard.expect('s1:a.txt', 'h1');
		expect(guard.consume('s1:a.txt', 'h1')).toBe(true);
		expect(guard.consume('s1:a.txt', 'h1')).toBe(false);
	});

	it('does not swallow a different local edit of the same path', () => {
		const guard = new EchoGuard();
		guard.expect('s1:a.txt', 'remote-hash');
		expect(guard.consume('s1:a.txt', 'local-edit-hash')).toBe(false);
	});

	it('forgets expectations after the TTL', () => {
		let now = 0;
		const guard = new EchoGuard(100, () => now);
		guard.expect('s1:a.txt', 'h');
		now = 101;
		expect(guard.consume('s1:a.txt', 'h')).toBe(false);
	});

	it('keeps shares apart and can drop one share', () => {
		const guard = new EchoGuard();
		guard.expect('s1:a.txt', 'h');
		guard.expect('s2:a.txt', 'h');
		guard.forget('s1:');
		expect(guard.consume('s1:a.txt', 'h')).toBe(false);
		expect(guard.consume('s2:a.txt', 'h')).toBe(true);
	});
});
