import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	assertNoSymlinkEscape,
	isInside,
	PathEscapeError,
	parseWirePath,
	resolveInside,
	toWirePath,
} from './paths';

let base: string;
let root: string;

beforeEach(async () => {
	base = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-paths-'));
	root = path.join(base, 'share');
	await fs.mkdir(root);
});
afterEach(async () => {
	await fs.rm(base, { recursive: true, force: true });
});

// Regression for finding S2: the old backend joined peer input with "\\".
describe('resolveInside rejects traversal', () => {
	const hostile = [
		'../escaped.txt',
		'..\\escaped.txt',
		'a/../../escaped.txt',
		'a/./b',
		'/etc/passwd',
		'C:/Windows/win.ini',
		'C:\\Windows\\win.ini',
		'file.txt::$DATA',
		'dir/CON',
		'dir/nul.txt',
		'trailing.',
		'space ',
		'a//b',
		'',
		'bad\0name',
		'x/<y>',
	];
	for (const rel of hostile) {
		it(`rejects ${JSON.stringify(rel)}`, () => {
			expect(() => resolveInside(root, rel)).toThrow(PathEscapeError);
		});
	}
	it('rejects an over-long path', () => {
		expect(() => parseWirePath('a/'.repeat(600))).toThrow(PathEscapeError);
	});
});

describe('resolveInside accepts ordinary paths', () => {
	it('resolves nested files under the root', () => {
		expect(resolveInside(root, 'a/b/c.txt')).toBe(
			path.join(root, 'a', 'b', 'c.txt'),
		);
	});
	it('allows names that merely start with two dots', () => {
		expect(resolveInside(root, '..notes.txt')).toBe(
			path.join(root, '..notes.txt'),
		);
	});
	it('allows unicode and spaces inside a name', () => {
		expect(resolveInside(root, 'My Docs/résumé ü.txt')).toBe(
			path.join(root, 'My Docs', 'résumé ü.txt'),
		);
	});
});

describe('isInside / toWirePath', () => {
	it('is false for the root itself and for siblings with a shared prefix', () => {
		expect(isInside(root, root)).toBe(false);
		expect(isInside(root, `${root}bar`)).toBe(false);
		expect(isInside(root, path.join(root, 'x'))).toBe(true);
	});
	it('round-trips a path through the wire form', () => {
		const abs = path.join(root, 'a', 'b.txt');
		expect(toWirePath(root, abs)).toBe('a/b.txt');
		expect(toWirePath(root, path.join(base, 'other.txt'))).toBeNull();
		expect(toWirePath(root, root)).toBeNull();
	});
});

describe('assertNoSymlinkEscape', () => {
	it('allows a path that does not exist yet under a real directory', async () => {
		await expect(
			assertNoSymlinkEscape(root, path.join(root, 'new', 'file.txt')),
		).resolves.toBeUndefined();
	});

	it('rejects a link inside the share that points outside it', async () => {
		const outside = path.join(base, 'outside');
		await fs.mkdir(outside);
		const link = path.join(root, 'link');
		// A junction needs no admin rights on Windows; on POSIX it is a plain symlink.
		await fs.symlink(outside, link, 'junction');
		await expect(
			assertNoSymlinkEscape(root, path.join(link, 'x.txt')),
		).rejects.toThrow(PathEscapeError);
	});
});
