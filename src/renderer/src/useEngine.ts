import { useCallback, useEffect, useState } from 'react';
import type { ActionResult, EngineState } from '../../shared/api';

/**
 * The renderer's only link to the sync engine: the current state (pushed from
 * the main process) plus one function per action. Failures come back as a
 * message to show, never as a thrown error.
 */
export function useEngine() {
	const [state, setState] = useState<EngineState | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		void window.api.getState().then((initial) => {
			if (active) setState(initial);
		});
		const unsubscribe = window.api.onState((next) => setState(next));
		return () => {
			active = false;
			unsubscribe();
		};
	}, []);

	/** Run an action, surface its error, and ignore a cancelled folder dialog. */
	const run = useCallback(
		async (action: Promise<ActionResult>): Promise<boolean> => {
			const result = await action;
			if (result.ok) {
				setError(null);
				return true;
			}
			setError(result.code === 'cancelled' ? null : result.message);
			return false;
		},
		[],
	);

	return {
		state,
		error,
		clearError: () => setError(null),
		addPartner: (address: string, code: string) =>
			run(window.api.addPartner(address, code)),
		removePartner: (id: string) => run(window.api.removePartner(id)),
		shareFolder: (peerId: string) => run(window.api.shareFolder(peerId)),
		acceptOffer: (id: string) => run(window.api.acceptOffer(id)),
		declineOffer: (id: string) => run(window.api.declineOffer(id)),
		removeShare: (id: string) => run(window.api.removeShare(id)),
	};
}
