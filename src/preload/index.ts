/**
 * Runs in the sandboxed preload context and exposes the typed API as
 * window.api. Each method is one fixed channel; there is no way to name an
 * arbitrary channel from the page. (The old preload also imported `dialog`,
 * which only exists in the main process; that was dead code and is gone.)
 */
import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS, type EngineApi, type EngineState } from '../shared/api';

const api: EngineApi = {
	getState: () => ipcRenderer.invoke(CHANNELS.getState),
	addPartner: (address, code) =>
		ipcRenderer.invoke(CHANNELS.addPartner, address, code),
	removePartner: (peerId) => ipcRenderer.invoke(CHANNELS.removePartner, peerId),
	shareFolder: (peerId) => ipcRenderer.invoke(CHANNELS.shareFolder, peerId),
	acceptOffer: (offerId) => ipcRenderer.invoke(CHANNELS.acceptOffer, offerId),
	declineOffer: (offerId) => ipcRenderer.invoke(CHANNELS.declineOffer, offerId),
	removeShare: (shareId) => ipcRenderer.invoke(CHANNELS.removeShare, shareId),
	onState: (listener) => {
		const handler = (_event: unknown, state: EngineState) => listener(state);
		ipcRenderer.on(CHANNELS.stateChanged, handler);
		return () => {
			ipcRenderer.removeListener(CHANNELS.stateChanged, handler);
		};
	},
};

contextBridge.exposeInMainWorld('api', api);
