import { Link2, Loader2, ShieldCheck } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import type { EngineState } from '../../../shared/api';
import { formatCountdown, groupCode } from '../lib/format';
import { useNow, usePending } from '../lib/hooks';
import { CopyButton } from './CopyButton';
import { Button } from './ui/button';
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from './ui/card';
import { Input } from './ui/input';

interface PairingCardProps {
	state: EngineState;
	onConnect: (address: string, code: string) => Promise<boolean>;
}

/**
 * Both halves of pairing: the code this computer shows, and the form for
 * connecting to another computer with the code it shows.
 */
export function PairingCard({ state, onConnect }: PairingCardProps) {
	const [address, setAddress] = useState('');
	const [code, setCode] = useState('');
	const { pending, run } = usePending();
	const now = useNow();
	const remaining = state.pairingExpiresAt - now;

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		const ok = await run('connect', () =>
			onConnect(address.trim(), code.trim()),
		);
		if (ok) {
			setAddress('');
			setCode('');
		}
	};

	return (
		<Card className="overflow-y-auto">
			<CardHeader>
				<CardTitle>Connect a computer</CardTitle>
				<CardDescription>
					Both computers need this app open. Pair once, then share as many
					folders as you like.
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="rounded-lg border border-dashed bg-accent/50 p-4">
					<p className="flex items-center gap-2 text-sm font-medium text-accent-foreground">
						<ShieldCheck className="size-4" aria-hidden="true" />
						Your pairing code
					</p>
					<div className="mt-1 flex items-center justify-between gap-2">
						<p className="font-mono text-4xl font-semibold tracking-widest">
							{/* Digits one by one for screen readers; the grouped form is for eyes. */}
							<span aria-hidden="true">{groupCode(state.pairingCode)}</span>
							<span className="sr-only">
								Pairing code {state.pairingCode.split('').join(' ')}
							</span>
						</p>
						<CopyButton text={state.pairingCode} label="Copy pairing code" />
					</div>
					<p className="mt-1 text-sm text-muted-foreground">
						Read this to the other computer. It works once and changes in{' '}
						<span className="font-mono">{formatCountdown(remaining)}</span>.
					</p>
				</div>

				<form
					onSubmit={submit}
					className="space-y-4"
					aria-label="Connect to a partner"
				>
					<div className="space-y-1.5">
						<label htmlFor="partner-address" className="text-sm font-medium">
							Their address
						</label>
						<Input
							id="partner-address"
							value={address}
							onChange={(event) => setAddress(event.target.value)}
							placeholder="192.168.1.20:9000"
							className="font-mono"
							autoComplete="off"
							spellCheck={false}
							required
						/>
					</div>
					<div className="space-y-1.5">
						<label htmlFor="partner-code" className="text-sm font-medium">
							Their pairing code
						</label>
						<Input
							id="partner-code"
							value={code}
							onChange={(event) =>
								setCode(event.target.value.replace(/\D/g, ''))
							}
							placeholder="123456"
							className="font-mono"
							inputMode="numeric"
							maxLength={6}
							autoComplete="off"
							required
						/>
					</div>
					<Button
						type="submit"
						disabled={
							pending === 'connect' ||
							code.length !== 6 ||
							address.trim() === ''
						}
					>
						{pending === 'connect' ? (
							<Loader2 className="animate-spin" />
						) : (
							<Link2 />
						)}
						{pending === 'connect' ? 'Connecting' : 'Connect'}
					</Button>
				</form>
			</CardContent>
		</Card>
	);
}
