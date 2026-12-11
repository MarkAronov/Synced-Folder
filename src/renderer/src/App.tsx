import {
	CircleAlert,
	FolderSync,
	Link2,
	Monitor,
	ScrollText,
	X,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { ActivityLog } from './components/ActivityLog';
import { Addresses, Header } from './components/Header';
import { OffersList } from './components/OffersList';
import { PairingCard } from './components/PairingCard';
import { PartnersCard } from './components/PartnersCard';
import { SharesCard } from './components/SharesCard';
import { Button } from './components/ui/button';
import { useMediaQuery } from './lib/hooks';
import { cn } from './lib/utils';
import { useEngine } from './useEngine';

/**
 * Below this the app switches to the tabbed "small window" layout. The wide
 * layout needs about 900 x 600 to show every card without scrolling the page.
 */
const WIDE_QUERY = '(min-width: 900px) and (min-height: 600px)';

const TABS = [
	{ id: 'connect', label: 'Connect', icon: Link2 },
	{ id: 'partners', label: 'Partners', icon: Monitor },
	{ id: 'folders', label: 'Folders', icon: FolderSync },
	{ id: 'activity', label: 'Activity', icon: ScrollText },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function App() {
	const engine = useEngine();
	const wide = useMediaQuery(WIDE_QUERY);
	const [tab, setTab] = useState<TabId>('connect');
	const { state } = engine;

	if (!state) {
		return (
			<p className="p-8 text-muted-foreground" role="status">
				Starting
			</p>
		);
	}

	const pairing = <PairingCard state={state} onConnect={engine.addPartner} />;
	const partners = (
		<PartnersCard
			partners={state.partners}
			onShare={engine.shareFolder}
			onRemove={engine.removePartner}
		/>
	);
	const shares = (
		<SharesCard
			shares={state.shares}
			partners={state.partners}
			onRemove={engine.removeShare}
		/>
	);
	const activity = <ActivityLog notices={state.notices} />;

	let body: ReactNode;
	if (wide) {
		// Two columns that together fill the window. The left card is as tall as
		// it needs; the right column splits what is left, and a list that
		// outgrows its card scrolls inside that card, never the page.
		body = (
			<main className="grid min-h-0 flex-1 grid-cols-[minmax(0,5fr)_minmax(0,6fr)] gap-4 p-4">
				<div className="min-h-0">{pairing}</div>
				<div className="flex min-h-0 flex-col gap-4">
					{partners}
					{shares}
					{activity}
				</div>
			</main>
		);
	} else {
		body = (
			<>
				<main className="min-h-0 flex-1 overflow-y-auto p-3">
					{tab === 'connect' && (
						<div className="space-y-3">
							<Addresses state={state} />
							{pairing}
						</div>
					)}
					{tab === 'partners' && partners}
					{tab === 'folders' && shares}
					{tab === 'activity' && <div className="flex h-full">{activity}</div>}
				</main>
				<nav
					aria-label="Sections"
					className="grid shrink-0 grid-cols-4 border-t bg-card"
				>
					{TABS.map(({ id, label, icon: Icon }) => (
						<button
							key={id}
							type="button"
							aria-current={tab === id ? 'page' : undefined}
							onClick={() => setTab(id)}
							className={cn(
								'flex flex-col items-center gap-0.5 px-2 py-2 text-xs font-medium',
								tab === id ? 'text-primary' : 'text-muted-foreground',
							)}
						>
							<Icon className="size-5" aria-hidden="true" />
							{label}
						</button>
					))}
				</nav>
			</>
		);
	}

	return (
		<div className="flex h-dvh flex-col overflow-hidden">
			<Header state={state} compact={!wide} />
			{engine.error && (
				<div
					role="alert"
					className="mx-3 mt-3 flex shrink-0 items-start gap-3 rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm"
				>
					<CircleAlert
						className="mt-0.5 size-4 shrink-0 text-destructive"
						aria-hidden="true"
					/>
					<p className="flex-1">{engine.error}</p>
					<Button
						variant="ghost"
						size="icon"
						className="-m-1.5 size-8"
						aria-label="Dismiss message"
						onClick={engine.clearError}
					>
						<X />
					</Button>
				</div>
			)}
			{state.offers.length > 0 && (
				<div className="mx-3 mt-3 shrink-0">
					<OffersList
						offers={state.offers}
						onAccept={engine.acceptOffer}
						onDecline={engine.declineOffer}
					/>
				</div>
			)}
			{body}
		</div>
	);
}
