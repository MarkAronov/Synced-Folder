import { useCallback, useEffect, useState } from 'react';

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
