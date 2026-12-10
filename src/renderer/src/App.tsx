import { CircleAlert, X } from 'lucide-react';
import { ActivityLog } from './components/ActivityLog';
import { Header } from './components/Header';
import { OffersList } from './components/OffersList';
import { PairingCard } from './components/PairingCard';
import { PartnersCard } from './components/PartnersCard';
import { SharesCard } from './components/SharesCard';
import { Button } from './components/ui/button';
import { useEngine } from './useEngine';

export function App() {
	const engine = useEngine();
	const { state } = engine;

	if (!state) {
		return (
			<p className="p-8 text-muted-foreground" role="status">
				Starting
			</p>
		);
	}

	return (
		<div className="min-h-screen">
			<Header state={state} />
			<main className="mx-auto max-w-5xl space-y-6 px-6 py-8">
				{engine.error && (
					<div
						role="alert"
						className="flex items-start gap-3 rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm"
					>
						<CircleAlert
							className="mt-0.5 size-4 shrink-0 text-destructive"
							aria-hidden="true"
						/>
						<p className="flex-1">{engine.error}</p>
						<Button
							variant="ghost"
							size="icon"
							className="-m-2 size-8"
							aria-label="Dismiss message"
							onClick={engine.clearError}
						>
							<X />
						</Button>
					</div>
				)}
				<OffersList
					offers={state.offers}
					onAccept={engine.acceptOffer}
					onDecline={engine.declineOffer}
				/>
				<div className="grid gap-6 lg:grid-cols-2">
					<PairingCard state={state} onConnect={engine.addPartner} />
					<PartnersCard
						partners={state.partners}
						onShare={engine.shareFolder}
						onRemove={engine.removePartner}
					/>
				</div>
				<SharesCard
					shares={state.shares}
					partners={state.partners}
					onRemove={engine.removeShare}
				/>
				<ActivityLog notices={state.notices} />
			</main>
		</div>
	);
}
