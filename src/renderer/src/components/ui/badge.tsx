import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

const badgeVariants = cva(
	'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium [&_svg]:size-3',
	{
		variants: {
			tone: {
				neutral: 'bg-muted text-muted-foreground',
				success: 'border-success/40 bg-success/10 text-success',
				warning: 'border-warning/40 bg-warning/10 text-warning',
			},
		},
		defaultVariants: { tone: 'neutral' },
	},
);

/** Status is always icon plus text, never colour alone (WCAG 1.4.1). */
export function Badge({
	className,
	tone,
	...props
}: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
	return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
