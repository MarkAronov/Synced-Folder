import { FolderSync } from 'lucide-react';
import type { EngineState } from '../../../shared/api';
import { CopyButton } from './CopyButton';

/** App name plus the addresses other computers can reach this one on. */
export function Header({ state }: { state: EngineState }) {
	return (
		<header className="border-b bg-card">
			<div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-4">
				<div className="flex items-center gap-3">
					<span className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
						<FolderSync className="size-5" aria-hidden="true" />
					</span>
					<div>
						<h1 className="text-lg leading-tight font-semibold">
							Synced Folder
						</h1>
						<p className="text-sm text-muted-foreground">{state.name}</p>
					</div>
				</div>
				<div className="flex flex-wrap items-center gap-x-1 gap-y-0 text-sm">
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
			</div>
		</header>
	);
}
