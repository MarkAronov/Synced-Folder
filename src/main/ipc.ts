/**
 * IPC handlers, kept free of Electron so they can be unit-tested: each takes
 * the raw arguments the page sent, validates them with zod (the page is not
 * trusted any more than a peer is), calls the engine and turns the outcome
 * into an ActionResult. Nothing here throws across the IPC boundary.
 *
 * index.ts registers these on ipcMain and checks who is calling.
 */
import { z } from 'zod';
import { type ActionResult, CHANNELS } from '../shared/api';
import type { SyncEngine } from './engine/engine';
import { EngineError } from './engine/protocol';

/** The slice of the engine the handlers use, so tests can pass a fake. */
export type EngineActions = Pick<
	SyncEngine,
	| 'getState'
	| 'addPartner'
	| 'removePartner'
	| 'shareFolder'
	| 'acceptOffer'
	| 'declineOffer'
	| 'removeShare'
>;

const id = z.uuid();
const schemas = {
	// Loose on purpose: the engine's own parser gives the precise message.
	addPartner: z.tuple([z.string().min(1).max(300), z.string().max(20)]),
	byId: z.tuple([id]),
	none: z.tuple([]),
};

type Handler = (...args: unknown[]) => Promise<unknown>;

export function createHandlers(
	engine: EngineActions,
	logError: (message: string, error: unknown) => void = console.error,
): Record<string, Handler> {
	const act =
		<S extends z.ZodTuple>(
			schema: S,
			run: (...args: z.infer<S>) => void | Promise<void>,
		): Handler =>
		async (...raw) => {
			const parsed = schema.safeParse(raw);
			if (!parsed.success) {
				return {
					ok: false,
					code: 'invalid-request',
					message: 'The request was not valid.',
				} satisfies ActionResult;
			}
			try {
				await run(...(parsed.data as z.infer<S>));
				return { ok: true } satisfies ActionResult;
			} catch (error) {
				if (error instanceof EngineError) {
					return {
						ok: false,
						code: error.code,
						message: error.message,
					} satisfies ActionResult;
				}
				logError('IPC handler failed', error);
				return {
					ok: false,
					code: 'internal',
					message: 'Something went wrong. Please try again.',
				} satisfies ActionResult;
			}
		};

	return {
		[CHANNELS.getState]: async () => engine.getState(),
		[CHANNELS.addPartner]: act(schemas.addPartner, (address, code) =>
			engine.addPartner(address, code),
		),
		[CHANNELS.removePartner]: act(schemas.byId, (peerId) =>
			engine.removePartner(peerId),
		),
		[CHANNELS.shareFolder]: act(schemas.byId, (peerId) =>
			engine.shareFolder(peerId),
		),
		[CHANNELS.acceptOffer]: act(schemas.byId, (offerId) =>
			engine.acceptOffer(offerId),
		),
		[CHANNELS.declineOffer]: act(schemas.byId, (offerId) =>
			engine.declineOffer(offerId),
		),
		[CHANNELS.removeShare]: act(schemas.byId, (shareId) =>
			engine.removeShare(shareId),
		),
	};
}
