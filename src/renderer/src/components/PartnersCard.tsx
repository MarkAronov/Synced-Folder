import { FolderPlus, Monitor, UserMinus, Wifi, WifiOff } from 'lucide-react';
import { useState } from 'react';
import type { PartnerView } from '../../../shared/api';
import { usePending } from '../lib/hooks';
import { ConfirmDialog } from './ConfirmDialog';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from './ui/card';

interface PartnersCardProps {
	partners: PartnerView[];
	onShare: (peerId: string) => Promise<boolean>;
	onRemove: (peerId: string) => Promise<boolean>;
}

export function PartnersCard({
	partners,
	onShare,
	onRemove,
}: PartnersCardProps) {
	const [removing, setRemoving] = useState<PartnerView | null>(null);
	const { pending, run } = usePending();

	return (
		<Card className="max-h-[45%] shrink-0">
			<CardHeader>
				<CardTitle>Partners</CardTitle>
				<CardDescription>Computers you have paired with.</CardDescription>
			</CardHeader>
			<CardContent className="overflow-y-auto">
				{partners.length === 0 ? (
					<p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
						No partners yet. Connect a computer to start sharing folders.
					</p>
				) : (
					<ul className="divide-y">
						{partners.map((partner) => (
							<li
								key={partner.id}
								className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
							>
								<div className="flex min-w-0 items-center gap-3">
									<Monitor
										className="size-5 shrink-0 text-muted-foreground"
										aria-hidden="true"
									/>
									<div className="min-w-0">
										<p className="truncate font-medium">{partner.name}</p>
										{partner.address && (
											<p className="truncate font-mono text-xs text-muted-foreground">
												{partner.address}
											</p>
										)}
									</div>
								</div>
								<div className="flex items-center gap-2">
									<Badge tone={partner.online ? 'success' : 'neutral'}>
										{partner.online ? (
											<Wifi aria-hidden="true" />
										) : (
											<WifiOff aria-hidden="true" />
										)}
										{partner.online ? 'Online' : 'Offline'}
									</Badge>
									<Button
										variant="outline"
										size="sm"
										disabled={
											!partner.online || pending === `share:${partner.id}`
										}
										onClick={() =>
											run(`share:${partner.id}`, () => onShare(partner.id))
										}
									>
										<FolderPlus />
										Share a folder
									</Button>
									<Button
										variant="ghost"
										size="icon"
										aria-label={`Remove ${partner.name}`}
										onClick={() => setRemoving(partner)}
									>
										<UserMinus />
									</Button>
								</div>
							</li>
						))}
					</ul>
				)}
			</CardContent>
			<ConfirmDialog
				open={removing !== null}
				onOpenChange={(open) => !open && setRemoving(null)}
				title={`Remove ${removing?.name ?? 'partner'}?`}
				description="Folders shared with this computer stop syncing on both sides. Files already copied stay where they are."
				confirmLabel="Remove partner"
				onConfirm={() => removing && void onRemove(removing.id)}
			/>
		</Card>
	);
}
