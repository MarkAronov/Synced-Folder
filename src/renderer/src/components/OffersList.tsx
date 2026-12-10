import { Inbox } from 'lucide-react';
import type { OfferView } from '../../../shared/api';
import { usePending } from '../lib/hooks';
import { Button } from './ui/button';
import { Card, CardContent } from './ui/card';

interface OffersListProps {
	offers: OfferView[];
	onAccept: (offerId: string) => Promise<boolean>;
	onDecline: (offerId: string) => Promise<boolean>;
}

/** Incoming share offers need a decision, so they sit above everything else. */
export function OffersList({ offers, onAccept, onDecline }: OffersListProps) {
	const { pending, run } = usePending();
	if (offers.length === 0) return null;
	return (
		<Card
			className="border-primary/50 bg-accent/40"
			aria-label="Incoming folder offers"
		>
			<CardContent className="space-y-3">
				{offers.map((offer) => (
					<div
						key={offer.id}
						className="flex flex-wrap items-center justify-between gap-3"
					>
						<p className="flex items-center gap-2">
							<Inbox
								className="size-5 text-accent-foreground"
								aria-hidden="true"
							/>
							<span>
								<strong>{offer.peerName}</strong> wants to share “{offer.name}”
							</span>
						</p>
						<div className="flex gap-2">
							<Button
								size="sm"
								disabled={pending === `accept:${offer.id}`}
								onClick={() =>
									run(`accept:${offer.id}`, () => onAccept(offer.id))
								}
							>
								Choose where to save
							</Button>
							<Button
								variant="outline"
								size="sm"
								onClick={() => onDecline(offer.id)}
							>
								Decline
							</Button>
						</div>
					</div>
				))}
			</CardContent>
		</Card>
	);
}
