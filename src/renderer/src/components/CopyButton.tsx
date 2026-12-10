import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { Button } from './ui/button';

/** Copies `text` and says so, both on screen and to screen readers. */
export function CopyButton({ text, label }: { text: string; label: string }) {
	const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

	const copy = async () => {
		try {
			await navigator.clipboard.writeText(text);
			setState('copied');
		} catch {
			setState('failed');
		}
		setTimeout(() => setState('idle'), 1800);
	};

	return (
		<>
			<Button variant="ghost" size="icon" aria-label={label} onClick={copy}>
				{state === 'copied' ? <Check /> : <Copy />}
			</Button>
			<span className="sr-only" role="status">
				{state === 'copied'
					? 'Copied'
					: state === 'failed'
						? 'Could not copy'
						: ''}
			</span>
		</>
	);
}
