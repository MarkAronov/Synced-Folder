import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { CHANNELS } from '../shared/api';
import { EngineError } from './engine/protocol';
import { createHandlers, type EngineActions } from './ipc';

function fakeEngine(overrides: Partial<EngineActions> = {}) {
	const engine = {
		getState: vi.fn(() => ({ name: 'x' }) as never),
		addPartner: vi.fn(async () => {}),
		removePartner: vi.fn(async () => {}),
		shareFolder: vi.fn(async () => {}),
		acceptOffer: vi.fn(async () => {}),
		declineOffer: vi.fn(() => {}),
		removeShare: vi.fn(async () => {}),
		...overrides,
	};
	return engine;
}

const id = () => randomUUID();

describe('IPC handlers', () => {
	it('exposes exactly the actions in the contract and nothing else', () => {
		const channels = Object.keys(createHandlers(fakeEngine())).sort();
		const expected = Object.entries(CHANNELS)
			.filter(([name]) => name !== 'stateChanged') // that one is main-to-renderer only
			.map(([, channel]) => channel)
			.sort();
		expect(channels).toEqual(expected);
	});

	it('returns the engine state for getState', async () => {
		const handlers = createHandlers(fakeEngine());
		expect(await handlers[CHANNELS.getState]?.()).toEqual({ name: 'x' });
	});

	it('passes valid arguments through and reports success', async () => {
		const engine = fakeEngine();
		const handlers = createHandlers(engine);
		const peer = id();
		expect(
			await handlers[CHANNELS.addPartner]?.('10.0.0.5:9000', '123456'),
		).toEqual({ ok: true });
		expect(engine.addPartner).toHaveBeenCalledWith('10.0.0.5:9000', '123456');
		expect(await handlers[CHANNELS.shareFolder]?.(peer)).toEqual({ ok: true });
		expect(engine.shareFolder).toHaveBeenCalledWith(peer);
		expect(await handlers[CHANNELS.declineOffer]?.(peer)).toEqual({ ok: true });
	});

	// The page is untrusted input to the main process, like a peer is.
	const hostile: Array<[string, unknown[]]> = [
		['no arguments', []],
		['wrong type', [42]],
		['not a uuid', ['../../etc']],
		['too many arguments', [id(), 'extra']],
		['object instead of string', [{ toString: () => 'x' }]],
	];
	for (const channel of [
		'removePartner',
		'shareFolder',
		'acceptOffer',
		'declineOffer',
		'removeShare',
	] as const) {
		for (const [label, args] of hostile) {
			it(`${channel} rejects ${label} without calling the engine`, async () => {
				const engine = fakeEngine();
				const result = await createHandlers(engine)[CHANNELS[channel]]?.(
					...args,
				);
				expect(result).toMatchObject({ ok: false, code: 'invalid-request' });
				for (const fn of [
					engine.removePartner,
					engine.shareFolder,
					engine.acceptOffer,
					engine.declineOffer,
					engine.removeShare,
				]) {
					expect(fn).not.toHaveBeenCalled();
				}
			});
		}
	}

	it('rejects malformed addPartner arguments', async () => {
		const engine = fakeEngine();
		const handlers = createHandlers(engine);
		for (const args of [
			[],
			['only-address'],
			['', '123456'],
			['a'.repeat(301), '1'],
			['ok', 'c'.repeat(21)],
			[1, 2],
		]) {
			expect(await handlers[CHANNELS.addPartner]?.(...args)).toMatchObject({
				ok: false,
				code: 'invalid-request',
			});
		}
		expect(engine.addPartner).not.toHaveBeenCalled();
	});

	it('turns an EngineError into its code and message', async () => {
		const engine = fakeEngine({
			addPartner: vi.fn(async () => {
				throw new EngineError(
					'invalid-code',
					'That pairing code is not right.',
				);
			}),
		});
		expect(
			await createHandlers(engine)[CHANNELS.addPartner]?.('10.0.0.5', '123456'),
		).toEqual({
			ok: false,
			code: 'invalid-code',
			message: 'That pairing code is not right.',
		});
	});

	it('hides unexpected errors from the page but logs them', async () => {
		const logError = vi.fn();
		const engine = fakeEngine({
			removeShare: vi.fn(async () => {
				throw new Error('EACCES: C:\\Users\\someone\\secret path');
			}),
		});
		const result = await createHandlers(engine, logError)[
			CHANNELS.removeShare
		]?.(id());
		expect(result).toEqual({
			ok: false,
			code: 'internal',
			message: 'Something went wrong. Please try again.',
		});
		expect(JSON.stringify(result)).not.toContain('secret path');
		expect(logError).toHaveBeenCalledOnce();
	});
});
