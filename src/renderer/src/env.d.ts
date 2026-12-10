/// <reference types="vite/client" />
import type { EngineApi } from '../../shared/api';

declare global {
	interface Window {
		/** Exposed by src/preload/index.ts. */
		api: EngineApi;
	}
}
