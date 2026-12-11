import { CircleDashed, FolderSync, PauseCircle, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { PartnerView, ShareView } from '../../../shared/api';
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

interface SharesCardProps {
	shares: ShareView[];
	partners: PartnerView[];
	onRemove: (shareId: string) => Promise<boolean>;
}

const STATUS = {
	active: { tone: 'success', label: 'Syncing', icon: FolderSync },
	waiting: {
		tone: 'warning',
		label: 'Waiting for partner to accept',
		icon: CircleDashed,
	},
	offline: {
		tone: 'neutral',
		label: 'Paused, partner offline',
		icon: PauseCircle,
	},
} as const;

export function SharesCard({ shares, partners, onRemove }: SharesCardProps) {
	const [removing, setRemoving] = useState<ShareView | null>(null);
	const partnerName = (id: string) =>
		partners.find((p) => p.id === id)?.name ?? 'Unknown partner';

	return (
		<Card className="min-h-32 flex-1">
			<CardHeader>
				<CardTitle>Shared folders</CardTitle>
				<CardDescription>
					Changes in either copy are sent to the other automatically.
				</CardDescription>
			</CardHeader>
			<CardContent className="flex-1 overflow-y-auto">
				{shares.length === 0 ? (
					<p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
						Nothing is shared yet. Choose “Share a folder” next to a partner.
					</p>
				) : (
					<ul className="divide-y">
						{shares.map((share) => {
							const status = STATUS[share.status];
							const Icon = status.icon;
							return (
								<li
									key={share.id}
									className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
								>
									<div className="min-w-0">
										<p className="font-medium">
											{share.name}
											<span className="font-normal text-muted-foreground">
												{' '}
												with {partnerName(share.peerId)}
											</span>
										</p>
										<p
											className="truncate font-mono text-xs text-muted-foreground"
											title={share.localPath}
										>
											{share.localPath}
										</p>
									</div>
									<div className="flex items-center gap-2">
										<Badge tone={status.tone}>
											<Icon aria-hidden="true" />
											{status.label}
										</Badge>
										<Button
											variant="ghost"
											size="icon"
											aria-label={`Stop sharing ${share.name}`}
											onClick={() => setRemoving(share)}
										>
											<Trash2 />
										</Button>
									</div>
								</li>
							);
						})}
					</ul>
				)}
			</CardContent>
			<ConfirmDialog
				open={removing !== null}
				onOpenChange={(open) => !open && setRemoving(null)}
				title={`Stop sharing ${removing?.name ?? 'folder'}?`}
				description="Syncing stops on both computers. The files stay where they are on each side."
				confirmLabel="Stop sharing"
				onConfirm={() => removing && void onRemove(removing.id)}
			/>
		</Card>
	);
}
