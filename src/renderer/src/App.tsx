import { type FormEvent, useState } from 'react';
import { useEngine } from './useEngine';

/** Plain, working markup. The next commit restyles it; the behaviour stays. */
export function App() {
	const engine = useEngine();
	const [address, setAddress] = useState('');
	const [code, setCode] = useState('');
	const { state } = engine;

	if (!state) return <p>Starting…</p>;

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (await engine.addPartner(address, code)) {
			setAddress('');
			setCode('');
		}
	};

	return (
		<main>
			<h1>Synced Folder</h1>
			<p>
				This computer: {state.addresses.join(', ') || 'no network found'}, port{' '}
				{state.port}. Pairing code: <strong>{state.pairingCode}</strong>
			</p>
			{engine.error && <p role="alert">{engine.error}</p>}

			<h2>Partners</h2>
			<ul>
				{state.partners.map((p) => (
					<li key={p.id}>
						{p.name} {p.online ? '(online)' : '(offline)'}
						<button
							type="button"
							disabled={!p.online}
							onClick={() => engine.shareFolder(p.id)}
						>
							Share a folder
						</button>
						<button type="button" onClick={() => engine.removePartner(p.id)}>
							Remove
						</button>
					</li>
				))}
			</ul>
			<form onSubmit={submit}>
				<label>
					Partner address
					<input
						value={address}
						onChange={(e) => setAddress(e.target.value)}
						placeholder="192.168.1.20:9000"
					/>
				</label>
				<label>
					Their pairing code
					<input
						value={code}
						onChange={(e) => setCode(e.target.value)}
						inputMode="numeric"
						maxLength={6}
					/>
				</label>
				<button type="submit">Connect</button>
			</form>

			<h2>Incoming offers</h2>
			<ul>
				{state.offers.map((o) => (
					<li key={o.id}>
						{o.peerName} wants to share “{o.name}”
						<button type="button" onClick={() => engine.acceptOffer(o.id)}>
							Accept
						</button>
						<button type="button" onClick={() => engine.declineOffer(o.id)}>
							Decline
						</button>
					</li>
				))}
			</ul>

			<h2>Shared folders</h2>
			<ul>
				{state.shares.map((s) => (
					<li key={s.id}>
						{s.name} at {s.localPath} ({s.status})
						<button type="button" onClick={() => engine.removeShare(s.id)}>
							Stop sharing
						</button>
					</li>
				))}
			</ul>

			<h2>Activity</h2>
			<ul aria-live="polite">
				{[...state.notices].reverse().map((n) => (
					<li key={n.id}>{n.message}</li>
				))}
			</ul>
		</main>
	);
}
