// @vitest-environment happy-dom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EngineApi, EngineState } from '../../shared/api';
import { App } from './App';

/** Names of the tabs in the small-window layout, in order (App.tsx TABS). */
const TAB_NAMES = ['Connect', 'Partners', 'Folders', 'Activity'];

const state: EngineState = {
	name: 'Desk',
	port: 9000,
	addresses: ['192.168.1.20'],
	pairingCode: '482913',
	pairingExpiresAt: Date.now() + 300_000,
	partners: [],
	shares: [],
	offers: [],
	notices: [],
};

/** happy-dom answers matchMedia from window.innerWidth/innerHeight. */
function resizeTo(width: number, height: number) {
	Object.assign(window, { innerWidth: width, innerHeight: height });
}

async function renderAt(width: number, height: number) {
	resizeTo(width, height);
	window.api = {
		getState: vi.fn(async () => state),
		onState: vi.fn(() => () => {}),
	} as unknown as EngineApi;
	render(<App />);
	await screen.findByRole('heading', { name: 'Synced Folder' });
}

afterEach(() => {
	cleanup();
	resizeTo(1024, 768);
});

describe('wide layout', () => {
	it('shows every section at once and no tab bar', async () => {
		await renderAt(1040, 680);
		expect(screen.queryByRole('navigation', { name: 'Sections' })).toBeNull();
		for (const title of ['Connect a computer', 'Partners', 'Shared folders']) {
			expect(screen.getByRole('heading', { name: title })).toBeTruthy();
		}
		expect(screen.getByRole('log', { name: 'Activity' })).toBeTruthy();
	});
});

describe('small-window layout', () => {
	// Either dimension being too small switches layout, not only the width.
	for (const [width, height] of [
		[600, 800],
		[1200, 500],
	]) {
		it(`switches to tabs at ${width}x${height}`, async () => {
			await renderAt(width, height);
			const nav = screen.getByRole('navigation', { name: 'Sections' });
			expect(
				Array.from(nav.querySelectorAll('button')).map((b) => b.textContent),
			).toEqual(TAB_NAMES);
		});
	}

	it('starts on Connect, with the addresses moved out of the header', async () => {
		await renderAt(600, 800);
		expect(
			screen.getByRole('heading', { name: 'Connect a computer' }),
		).toBeTruthy();
		expect(screen.getAllByText('192.168.1.20:9000')).toHaveLength(1);
		expect(screen.queryByRole('heading', { name: 'Partners' })).toBeNull();
	});

	it('shows one section per tab and marks the current one', async () => {
		await renderAt(600, 800);
		const user = userEvent.setup();
		const nav = screen.getByRole('navigation', { name: 'Sections' });
		for (const [tab, heading] of [
			['Partners', 'Partners'],
			['Folders', 'Shared folders'],
			['Activity', 'Activity'],
			['Connect', 'Connect a computer'],
		]) {
			await user.click(within(nav).getByRole('button', { name: tab }));
			expect(
				within(nav)
					.getByRole('button', { name: tab })
					.getAttribute('aria-current'),
			).toBe('page');
			expect(
				screen.getAllByRole('heading', { name: heading }).length,
			).toBeGreaterThan(0);
		}
	});

	it('leaves tab mode when the window grows', async () => {
		await renderAt(600, 800);
		expect(screen.getByRole('navigation', { name: 'Sections' })).toBeTruthy();
		// matchMedia is re-read on the next render; the resize event makes React
		// ask useSyncExternalStore again via its change subscription.
		resizeTo(1100, 800);
		await act(async () => window.dispatchEvent(new Event('resize')));
		expect(screen.queryByRole('navigation', { name: 'Sections' })).toBeNull();
	});
});
