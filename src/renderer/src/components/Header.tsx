import { FolderSync } from 'lucide-react';
import type { EngineState } from '../../../shared/api';
import { CopyButton } from './CopyButton';

/** The addresses other computers can reach this one on, each with a copy button. */
export function Addresses({ state }: { state: EngineState }) {
	return (
		<div className="flex flex-wrap items-center gap-x-1 gap-y-1 text-sm">
			<span className="text-muted-foreground">Reachable at</span>
			{state.addresses.length === 0 ? (
				<span className="font-medium">no network found</span>
			) : (
				state.addresses.map((address) => (
					<span key={address} className="flex items-center">
						<code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.8rem]">
							{address}:{state.port}
						</code>
						<CopyButton
							text={`${address}:${state.port}`}
							label={`Copy address ${address}:${state.port}`}
						/>
					</span>
				))
			)}
		</div>
	);
}

/**
 * App name, plus the addresses in the wide layout. The compact (small window)
 * layout moves the addresses into the Connect tab so the header stays one line
 * tall and every pixel below it goes to content.
 */
export function Header({
	state,
	compact,
}: {
	state: EngineState;
	compact: boolean;
}) {
	return (
		<header className="shrink-0 border-b bg-card">
			<div className="flex items-center justify-between gap-4 px-4 py-2.5">
				<div className="flex items-center gap-3">
					<span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
						<FolderSync className="size-4.5" aria-hidden="true" />
					</span>
					<div>
						<h1 className="text-base leading-tight font-semibold">
							Synced Folder
						</h1>
						<p className="text-xs text-muted-foreground">{state.name}</p>
					</div>
				</div>
				{!compact && <Addresses state={state} />}
			</div>
		</header>
	);
}
