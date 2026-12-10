// @vitest-environment happy-dom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
	ActionResult,
	EngineApi,
	EngineState,
	Notice,
} from '../../shared/api';
import { App } from './App';

const OK: ActionResult = { ok: true };
const PAIRING_TTL_MS = 5 * 60_000;

function makeState(overrides: Partial<EngineState> = {}): EngineState {
	return {
		name: 'Desk',
		port: 9000,
		addresses: ['192.168.1.20'],
		pairingCode: '482913',
		pairingExpiresAt: Date.now() + PAIRING_TTL_MS,
		partners: [],
		shares: [],
		offers: [],
		notices: [],
		...overrides,
	};
}

const partner = (over: Partial<EngineState['partners'][number]> = {}) => ({
	id: 'p1',
	name: 'Laptop',
	address: '192.168.1.30:9000',
	online: true,
	...over,
});

/** Installs a fake window.api and returns handles to drive and inspect it. */
function installApi(
	initial: EngineState,
	results: Partial<Record<keyof EngineApi, ActionResult>> = {},
) {
	let listener: ((state: EngineState) => void) | null = null;
	const unsubscribe = vi.fn();
	const result = (name: keyof EngineApi) => async () => results[name] ?? OK;
	const api = {
		getState: vi.fn(async () => initial),
		addPartner: vi.fn(result('addPartner')),
		removePartner: vi.fn(result('removePartner')),
		shareFolder: vi.fn(result('shareFolder')),
		acceptOffer: vi.fn(result('acceptOffer')),
		declineOffer: vi.fn(result('declineOffer')),
		removeShare: vi.fn(result('removeShare')),
		onState: vi.fn((next: (state: EngineState) => void) => {
			listener = next;
			return unsubscribe;
		}),
	};
	window.api = api as unknown as EngineApi;
	return {
		api,
		unsubscribe,
		push: (state: EngineState) => act(() => listener?.(state)),
	};
}

async function renderApp(state: EngineState, results = {}) {
	const handles = installApi(state, results);
	const user = userEvent.setup();
	render(<App />);
	await screen.findByRole('heading', { name: 'Synced Folder' });
	return { user, ...handles };
}

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('loading and header', () => {
	it('shows a status message until the first state arrives', async () => {
		let resolve: (state: EngineState) => void = () => {};
		window.api = {
			getState: () => new Promise((r) => (resolve = r)),
			onState: () => () => {},
		} as unknown as EngineApi;
		render(<App />);
		expect(screen.getByRole('status').textContent).toBe('Starting');
		await act(async () => resolve(makeState()));
		expect(screen.getByRole('heading', { name: 'Synced Folder' })).toBeTruthy();
	});

	it('shows this computer and every address a partner could use, with the port', async () => {
		await renderApp(
			makeState({ addresses: ['192.168.1.20', '10.0.0.4'], port: 9100 }),
		);
		expect(screen.getByText('Desk')).toBeTruthy();
		expect(screen.getByText('192.168.1.20:9100')).toBeTruthy();
		expect(screen.getByText('10.0.0.4:9100')).toBeTruthy();
	});

	it('says so when there is no network', async () => {
		await renderApp(makeState({ addresses: [] }));
		expect(screen.getByText('no network found')).toBeTruthy();
	});

	it('unsubscribes from state pushes when it unmounts', async () => {
		const { unsubscribe } = await renderApp(makeState());
		cleanup();
		expect(unsubscribe).toHaveBeenCalledOnce();
	});

	it('applies a pushed state without a reload', async () => {
		const { push } = await renderApp(makeState());
		expect(screen.getByText(/No partners yet/)).toBeTruthy();
		push(makeState({ partners: [partner({ name: 'Studio PC' })] }));
		expect(screen.getByText('Studio PC')).toBeTruthy();
		expect(screen.queryByText(/No partners yet/)).toBeNull();
	});
});

describe('pairing code', () => {
	it('shows the code in two groups for the eye and digit by digit for screen readers', async () => {
		await renderApp(makeState({ pairingCode: '482913' }));
		expect(screen.getByText('482 913')).toBeTruthy();
		expect(screen.getByText('Pairing code 4 8 2 9 1 3')).toBeTruthy();
	});

	it('counts down to the code changing', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
		const expires = Date.now() + 65_000;
		installApi(makeState({ pairingExpiresAt: expires }));
		render(<App />);
		await act(async () => {});
		expect(screen.getByText('1:05')).toBeTruthy();
		act(() => vi.advanceTimersByTime(5_000));
		expect(screen.getByText('1:00')).toBeTruthy();
		act(() => vi.advanceTimersByTime(120_000));
		expect(screen.getByText('0:00')).toBeTruthy(); // never negative
	});
});

describe('connect form', () => {
	it('keeps Connect disabled until there is an address and a 6-digit code', async () => {
		const { user } = await renderApp(makeState());
		const connect = screen.getByRole('button', { name: 'Connect' });
		expect((connect as HTMLButtonElement).disabled).toBe(true);
		await user.type(screen.getByLabelText('Their address'), '192.168.1.30');
		expect((connect as HTMLButtonElement).disabled).toBe(true);
		await user.type(screen.getByLabelText('Their pairing code'), '12345');
		expect((connect as HTMLButtonElement).disabled).toBe(true);
		await user.type(screen.getByLabelText('Their pairing code'), '6');
		expect((connect as HTMLButtonElement).disabled).toBe(false);
	});

	it('only accepts digits in the code field', async () => {
		const { user } = await renderApp(makeState());
		const code = screen.getByLabelText(
			'Their pairing code',
		) as HTMLInputElement;
		await user.type(code, '4a8-2 9');
		expect(code.value).toBe('4829');
	});

	it('sends trimmed values and clears the form on success', async () => {
		const { user, api } = await renderApp(makeState());
		await user.type(
			screen.getByLabelText('Their address'),
			'  192.168.1.30:9000 ',
		);
		await user.type(screen.getByLabelText('Their pairing code'), '123456');
		await user.click(screen.getByRole('button', { name: 'Connect' }));
		expect(api.addPartner).toHaveBeenCalledWith('192.168.1.30:9000', '123456');
		expect(
			(screen.getByLabelText('Their address') as HTMLInputElement).value,
		).toBe('');
		expect(
			(screen.getByLabelText('Their pairing code') as HTMLInputElement).value,
		).toBe('');
	});

	it('keeps what was typed and shows the reason when connecting fails', async () => {
		const { user } = await renderApp(makeState(), {
			addPartner: {
				ok: false,
				code: 'invalid-code',
				message: 'That pairing code is not right, or it has expired.',
			},
		});
		await user.type(screen.getByLabelText('Their address'), '192.168.1.30');
		await user.type(screen.getByLabelText('Their pairing code'), '123456');
		await user.click(screen.getByRole('button', { name: 'Connect' }));
		expect((await screen.findByRole('alert')).textContent).toContain(
			'not right',
		);
		expect(
			(screen.getByLabelText('Their address') as HTMLInputElement).value,
		).toBe('192.168.1.30');
	});

	it('lets the user dismiss an error message', async () => {
		const { user } = await renderApp(makeState(), {
			addPartner: {
				ok: false,
				code: 'unreachable',
				message: 'Could not reach that address.',
			},
		});
		await user.type(screen.getByLabelText('Their address'), '10.0.0.9');
		await user.type(screen.getByLabelText('Their pairing code'), '123456');
		await user.click(screen.getByRole('button', { name: 'Connect' }));
		await screen.findByRole('alert');
		await user.click(screen.getByRole('button', { name: 'Dismiss message' }));
		expect(screen.queryByRole('alert')).toBeNull();
	});
});

describe('partners', () => {
	it('shows an empty state with the next step', async () => {
		await renderApp(makeState());
		expect(
			screen.getByText(/No partners yet\. Connect a computer/),
		).toBeTruthy();
	});

	it('marks status with text, not colour alone', async () => {
		await renderApp(
			makeState({
				partners: [
					partner(),
					partner({ id: 'p2', name: 'Old PC', online: false }),
				],
			}),
		);
		expect(screen.getByText('Online')).toBeTruthy();
		expect(screen.getByText('Offline')).toBeTruthy();
	});

	it('shares a folder with an online partner', async () => {
		const { user, api } = await renderApp(makeState({ partners: [partner()] }));
		await user.click(screen.getByRole('button', { name: 'Share a folder' }));
		expect(api.shareFolder).toHaveBeenCalledWith('p1');
	});

	it('cannot share with an offline partner', async () => {
		await renderApp(makeState({ partners: [partner({ online: false })] }));
		expect(
			(
				screen.getByRole('button', {
					name: 'Share a folder',
				}) as HTMLButtonElement
			).disabled,
		).toBe(true);
	});

	it('does not show an error when the user cancels the folder dialog', async () => {
		const { user } = await renderApp(makeState({ partners: [partner()] }), {
			shareFolder: {
				ok: false,
				code: 'cancelled',
				message: 'No folder was chosen.',
			},
		});
		await user.click(screen.getByRole('button', { name: 'Share a folder' }));
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('asks before removing a partner, and Cancel removes nothing', async () => {
		const { user, api } = await renderApp(makeState({ partners: [partner()] }));
		await user.click(screen.getByRole('button', { name: 'Remove Laptop' }));
		const dialog = await screen.findByRole('dialog');
		expect(within(dialog).getByText(/stop syncing on both sides/)).toBeTruthy();
		await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
		expect(api.removePartner).not.toHaveBeenCalled();
	});

	it('removes the partner once confirmed', async () => {
		const { user, api } = await renderApp(makeState({ partners: [partner()] }));
		await user.click(screen.getByRole('button', { name: 'Remove Laptop' }));
		await user.click(
			within(await screen.findByRole('dialog')).getByRole('button', {
				name: 'Remove partner',
			}),
		);
		expect(api.removePartner).toHaveBeenCalledWith('p1');
	});
});

describe('incoming offers', () => {
	const offer = { id: 'o1', name: 'Photos', peerId: 'p1', peerName: 'Laptop' };

	it('shows nothing when there are no offers', async () => {
		await renderApp(makeState());
		expect(
			screen.queryByRole('button', { name: 'Choose where to save' }),
		).toBeNull();
	});

	it('names who is sharing what and accepts by choosing a location', async () => {
		const { user, api } = await renderApp(makeState({ offers: [offer] }));
		expect(screen.getByText(/wants to share/).textContent).toContain('Photos');
		await user.click(
			screen.getByRole('button', { name: 'Choose where to save' }),
		);
		expect(api.acceptOffer).toHaveBeenCalledWith('o1');
	});

	it('declines an offer', async () => {
		const { user, api } = await renderApp(makeState({ offers: [offer] }));
		await user.click(screen.getByRole('button', { name: 'Decline' }));
		expect(api.declineOffer).toHaveBeenCalledWith('o1');
	});
});

describe('shared folders', () => {
	const share = (status: 'active' | 'waiting' | 'offline') => ({
		id: 's1',
		name: 'Photos',
		localPath: 'C:\\Users\\me\\Photos',
		peerId: 'p1',
		status,
	});

	it('shows an empty state', async () => {
		await renderApp(makeState());
		expect(screen.getByText(/Nothing is shared yet/)).toBeTruthy();
	});

	for (const [status, label] of [
		['active', 'Syncing'],
		['waiting', 'Waiting for partner to accept'],
		['offline', 'Paused, partner offline'],
	] as const) {
		it(`labels a ${status} share "${label}"`, async () => {
			await renderApp(
				makeState({ partners: [partner()], shares: [share(status)] }),
			);
			expect(screen.getByText(label)).toBeTruthy();
		});
	}

	it('shows the folder, the partner and the full path', async () => {
		await renderApp(
			makeState({ partners: [partner()], shares: [share('active')] }),
		);
		expect(screen.getByText(/with Laptop/)).toBeTruthy();
		expect(screen.getByText('C:\\Users\\me\\Photos')).toBeTruthy();
	});

	it('asks before stopping a share, then stops it', async () => {
		const { user, api } = await renderApp(
			makeState({ partners: [partner()], shares: [share('active')] }),
		);
		await user.click(
			screen.getByRole('button', { name: 'Stop sharing Photos' }),
		);
		const dialog = await screen.findByRole('dialog');
		expect(api.removeShare).not.toHaveBeenCalled();
		await user.click(
			within(dialog).getByRole('button', { name: 'Stop sharing' }),
		);
		expect(api.removeShare).toHaveBeenCalledWith('s1');
	});
});

describe('activity log', () => {
	const notice = (
		id: number,
		level: Notice['level'],
		message: string,
	): Notice => ({ id, level, message, at: Date.UTC(2026, 0, 1, 12, 0, id) });

	it('is always present as a live region, even when empty', async () => {
		await renderApp(makeState());
		expect(screen.getByRole('log', { name: 'Activity' })).toBeTruthy();
		expect(screen.getByText('Nothing has happened yet.')).toBeTruthy();
	});

	it('lists the newest first and names the level for screen readers', async () => {
		await renderApp(
			makeState({
				notices: [
					notice(1, 'info', 'First'),
					notice(2, 'warn', 'Second'),
					notice(3, 'error', 'Third'),
				],
			}),
		);
		const items = within(screen.getByRole('log')).getAllByRole('listitem');
		expect(items.map((item) => item.textContent)).toEqual([
			expect.stringContaining('Error: Third'),
			expect.stringContaining('Warning: Second'),
			expect.stringContaining('Info: First'),
		]);
	});
});

describe('copy buttons', () => {
	// userEvent.setup() installs its own clipboard stub, so the mock goes in after it.
	const mockClipboard = (writeText: () => Promise<void> | void) =>
		Object.defineProperty(navigator, 'clipboard', {
			value: { writeText },
			configurable: true,
		});

	it('copies the pairing code and says so', async () => {
		const { user } = await renderApp(makeState({ pairingCode: '482913' }));
		const writeText = vi.fn(async () => {});
		mockClipboard(writeText);
		await user.click(screen.getByRole('button', { name: 'Copy pairing code' }));
		expect(writeText).toHaveBeenCalledWith('482913');
		expect(
			(await screen.findAllByRole('status')).some(
				(s) => s.textContent === 'Copied',
			),
		).toBe(true);
	});

	it('says so when copying is refused', async () => {
		const { user } = await renderApp(makeState());
		mockClipboard(async () => {
			throw new Error('denied');
		});
		await user.click(screen.getByRole('button', { name: 'Copy pairing code' }));
		expect(
			(await screen.findAllByRole('status')).some(
				(s) => s.textContent === 'Could not copy',
			),
		).toBe(true);
	});
});
