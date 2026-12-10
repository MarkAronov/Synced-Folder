/**
 * The contract between the Electron main process and the renderer: channel
 * names, the result shape and the API the preload script exposes as window.api.
 * Shared by main, preload and renderer; it holds types and constants only, so
 * importing it never pulls Node or zod into the renderer bundle.
 *
 * Replaces the old generic bridge (`sendMessage(channel: any, ...)`) which let
 * the page call any ipcMain handler by name (finding E2 in the plan). Here the
 * page can call exactly these seven methods and nothing else.
 */
import type { EngineState } from './types';

export type {
	EngineState,
	Notice,
	OfferView,
	PartnerView,
	ShareView,
} from './types';

export const CHANNELS = {
	getState: 'engine:get-state',
	addPartner: 'engine:add-partner',
	removePartner: 'engine:remove-partner',
	shareFolder: 'engine:share-folder',
	acceptOffer: 'engine:accept-offer',
	declineOffer: 'engine:decline-offer',
	removeShare: 'engine:remove-share',
	/** main to renderer push, sent whenever the state changes */
	stateChanged: 'engine:state-changed',
} as const;

/** Every action answers with this instead of throwing across the IPC boundary. */
export type ActionResult =
	| { ok: true }
	| { ok: false; code: string; message: string };

export interface EngineApi {
	getState(): Promise<EngineState>;
	addPartner(address: string, code: string): Promise<ActionResult>;
	removePartner(peerId: string): Promise<ActionResult>;
	shareFolder(peerId: string): Promise<ActionResult>;
	acceptOffer(offerId: string): Promise<ActionResult>;
	declineOffer(offerId: string): Promise<ActionResult>;
	removeShare(shareId: string): Promise<ActionResult>;
	/** Subscribe to state pushes; returns the unsubscribe function. */
	onState(listener: (state: EngineState) => void): () => void;
}
