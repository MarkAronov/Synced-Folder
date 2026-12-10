/**
 * Plain data the main process sends to the renderer. No imports on purpose:
 * this file is in the renderer's type graph, which must not reach Node code.
 */
export interface PartnerView {
	id: string;
	name: string;
	/** How we reach them, or the address they connected from. */
	address: string | null;
	online: boolean;
}
export interface ShareView {
	id: string;
	name: string;
	localPath: string;
	peerId: string;
	/** waiting: offered, not yet accepted. active: syncing. offline: partner not connected. */
	status: 'waiting' | 'active' | 'offline';
}
export interface OfferView {
	id: string;
	name: string;
	peerId: string;
	peerName: string;
}
export interface Notice {
	id: number;
	level: 'info' | 'warn' | 'error';
	message: string;
	at: number;
}
export interface EngineState {
	name: string;
	port: number;
	/** Local IPv4 addresses a partner could use. */
	addresses: string[];
	pairingCode: string;
	pairingExpiresAt: number;
	partners: PartnerView[];
	shares: ShareView[];
	offers: OfferView[];
	notices: Notice[];
}
