import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

// Dev only: Vite's React refresh injects an inline script and a websocket, which
// the strict policy in index.html (right for the built app) would block.
const relaxCspInDev: Plugin = {
	name: 'relax-csp-in-dev',
	apply: 'serve',
	transformIndexHtml: (html) =>
		html
			.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
			.replace("connect-src 'self'", "connect-src 'self' ws://localhost:*"),
};

// Defaults do the rest: main = src/main/index.ts, preload = src/preload/index.ts,
// renderer root = src/renderer (index.html), output in out/{main,preload,renderer}.
// Dependencies listed in package.json "dependencies" are left external and
// packaged by electron-builder; everything else is bundled.
export default defineConfig({
	main: {},
	preload: {},
	renderer: {
		plugins: [react(), tailwindcss(), relaxCspInDev],
	},
});
