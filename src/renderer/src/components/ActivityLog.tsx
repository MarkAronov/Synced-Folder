import { CircleAlert, Info, TriangleAlert } from 'lucide-react';
import type { Notice } from '../../../shared/api';
import { formatTime } from '../lib/format';
import { cn } from '../lib/utils';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';

const LEVEL = {
	info: { icon: Info, className: 'text-muted-foreground', label: 'Info' },
	warn: { icon: TriangleAlert, className: 'text-warning', label: 'Warning' },
	error: { icon: CircleAlert, className: 'text-destructive', label: 'Error' },
} as const;

/**
 * What the engine has been doing.
 *
 * role="log" is a polite live region, so it never interrupts. It sits on a
 * wrapper that is always rendered: a live region must exist before content is
 * added to it or screen readers may not announce the first entry. It is not on
 * the <ul> because "log" is not a valid role for a list and would orphan its
 * items (axe: aria-allowed-role, listitem).
 */
export function ActivityLog({ notices }: { notices: Notice[] }) {
	return (
		<Card className="min-h-32 flex-1">
			<CardHeader>
				<CardTitle>Activity</CardTitle>
			</CardHeader>
			<CardContent className="flex-1 overflow-y-auto">
				<div role="log" aria-label="Activity">
					{notices.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							Nothing has happened yet.
						</p>
					) : (
						<ul className="space-y-1.5 text-sm">
							{[...notices].reverse().map((notice) => {
								const level = LEVEL[notice.level];
								const Icon = level.icon;
								return (
									<li key={notice.id} className="flex items-start gap-2">
										<Icon
											className={cn('mt-0.5 size-4 shrink-0', level.className)}
											aria-hidden="true"
										/>
										<span className="sr-only">{level.label}: </span>
										<span className="flex-1">{notice.message}</span>
										<time
											className="shrink-0 font-mono text-xs text-muted-foreground"
											dateTime={new Date(notice.at).toISOString()}
										>
											{formatTime(notice.at)}
										</time>
									</li>
								);
							})}
						</ul>
					)}
				</div>
			</CardContent>
		</Card>
	);
}
