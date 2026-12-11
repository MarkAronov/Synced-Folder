/**
 * Electron main process: owns the sync engine, one window, and the IPC between
 * them. The old app ran a separate Node backend that the window talked to over
 * a network socket (and the installer never even shipped it); now the engine
 * lives here and the window can only call the typed API in ../shared/api.ts.
 */
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	app,
	BrowserWindow,
	dialog,
	type IpcMainInvokeEvent,
	ipcMain,
	session,
	shell,
} from 'electron';
import icon from '../../assets/icon.png?asset';
import { CHANNELS } from '../shared/api';
import { SyncEngine } from './engine/engine';
import { LIMITS } from './engine/protocol';
import { createHandlers } from './ipc';

let mainWindow: BrowserWindow | null = null;
let engine: SyncEngine | null = null;

/** Port peers connect to. Override with SYNCED_FOLDER_PORT when 9000 is taken. */
const port = Number(process.env.SYNCED_FOLDER_PORT) || LIMITS.DEFAULT_PORT;

/** Where the page is served from: the dev server, or the built file. */
const devUrl = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined;
const rendererIndex = path.join(__dirname, '../renderer/index.html');
const trustedPrefix = devUrl ?? pathToFileURL(rendererIndex).href;

/** Only our own window, showing our own page, may call the engine. */
function isTrusted(event: IpcMainInvokeEvent): boolean {
	return (
		mainWindow !== null &&
		event.sender === mainWindow.webContents &&
		(event.senderFrame?.url ?? '').startsWith(trustedPrefix)
	);
}

function createWindow(): void {
	const window = new BrowserWindow({
		width: 1040,
		height: 680,
		minWidth: 360,
		minHeight: 480,
		show: false,
		autoHideMenuBar: true,
		backgroundColor: '#0f1115',
		icon,
		webPreferences: {
			preload: path.join(__dirname, '../preload/index.js'),
			// Stated explicitly even where Electron's defaults already match, so the
			// hardening is visible and a future upgrade cannot quietly loosen it.
			contextIsolation: true,
			sandbox: true,
			nodeIntegration: false,
			webSecurity: true,
		},
	});
	mainWindow = window;

	window.once('ready-to-show', () => window.show());
	window.on('closed', () => {
		mainWindow = null;
	});

	// The page never needs to leave itself. Links open in the system browser,
	// and only for https, so a crafted link cannot launch other protocols.
	window.webContents.setWindowOpenHandler(({ url }) => {
		if (url.startsWith('https://')) void shell.openExternal(url);
		return { action: 'deny' };
	});
	window.webContents.on('will-navigate', (event, url) => {
		if (!url.startsWith(trustedPrefix)) event.preventDefault();
	});

	if (devUrl) void window.loadURL(devUrl);
	else void window.loadFile(rendererIndex);
}

async function pickDirectory(title: string): Promise<string | null> {
	const options = {
		title,
		properties: ['openDirectory', 'createDirectory'] as Array<
			'openDirectory' | 'createDirectory'
		>,
	};
	const result = mainWindow
		? await dialog.showOpenDialog(mainWindow, options)
		: await dialog.showOpenDialog(options);
	return result.canceled ? null : (result.filePaths[0] ?? null);
}

function registerIpc(running: SyncEngine): void {
	const handlers = createHandlers(running);
	for (const [channel, handler] of Object.entries(handlers)) {
		ipcMain.handle(channel, (event, ...args) => {
			if (!isTrusted(event)) {
				throw new Error('Untrusted IPC sender.');
			}
			return handler(...args);
		});
	}
	running.onChange(() => {
		mainWindow?.webContents.send(CHANNELS.stateChanged, running.getState());
	});
}

if (!app.requestSingleInstanceLock()) {
	// A second copy would fight the first for the sync port.
	app.quit();
} else {
	app.on('second-instance', () => {
		if (mainWindow?.isMinimized()) mainWindow.restore();
		mainWindow?.focus();
	});

	app.whenReady().then(async () => {
		// The page may not ask for browser permissions (camera, location, notifications...)
		// with one exception: writing text to the clipboard, which the copy buttons use.
		// Without this carve-out the blanket deny also broke "Copy pairing code".
		const allowed = (
			permission: string,
			contents: Electron.WebContents | null,
		) =>
			permission === 'clipboard-sanitized-write' &&
			contents === mainWindow?.webContents;
		session.defaultSession.setPermissionRequestHandler(
			(contents, permission, grant) => grant(allowed(permission, contents)),
		);
		session.defaultSession.setPermissionCheckHandler((contents, permission) =>
			allowed(permission, contents),
		);

		engine = new SyncEngine({
			name: os.hostname(),
			port,
			pickDirectory,
		});
		try {
			await engine.start();
		} catch (error) {
			dialog.showErrorBox(
				'Synced Folder could not start',
				error instanceof Error ? error.message : String(error),
			);
			app.quit();
			return;
		}
		registerIpc(engine);
		createWindow();

		app.on('activate', () => {
			if (BrowserWindow.getAllWindows().length === 0) createWindow();
		});
	});

	app.on('window-all-closed', () => {
		app.quit();
	});
	app.on('before-quit', () => {
		void engine?.stop();
	});
}
