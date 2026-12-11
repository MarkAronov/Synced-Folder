import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

/** Re-render every `intervalMs` with the current time (for countdowns). */
export function useNow(intervalMs = 1000): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), intervalMs);
		return () => clearInterval(id);
	}, [intervalMs]);
	return now;
}

/** Tracks which action is in flight so its button can show it and ignore double clicks. */
export function usePending() {
	const [pending, setPending] = useState<string | null>(null);
	const run = useCallback(async <T>(key: string, action: () => Promise<T>) => {
		setPending(key);
		try {
			return await action();
		} finally {
			setPending(null);
		}
	}, []);
	return { pending, run };
}

/**
 * Whether a CSS media query currently matches, live as the window resizes.
 * useSyncExternalStore is the React-sanctioned way to read browser state that
 * changes outside React (no tearing, no effect-then-setState flash).
 */
export function useMediaQuery(query: string): boolean {
	return useSyncExternalStore(
		(onChange) => {
			const list = window.matchMedia(query);
			list.addEventListener('change', onChange);
			return () => list.removeEventListener('change', onChange);
		},
		() => window.matchMedia(query).matches,
	);
}
