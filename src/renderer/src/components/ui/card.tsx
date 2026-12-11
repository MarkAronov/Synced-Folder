import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

export function Card({ className, ...props }: HTMLAttributes<HTMLElement>) {
	return (
		<section
			className={cn(
				'flex min-h-0 flex-col rounded-xl border bg-card text-card-foreground shadow-sm',
				className,
			)}
			{...props}
		/>
	);
}

export function CardHeader({
	className,
	...props
}: HTMLAttributes<HTMLDivElement>) {
	return (
		<div className={cn('shrink-0 space-y-1 px-5 pt-4', className)} {...props} />
	);
}

export function CardTitle({
	className,
	...props
}: HTMLAttributes<HTMLHeadingElement>) {
	return <h2 className={cn('text-base font-semibold', className)} {...props} />;
}

export function CardDescription({
	className,
	...props
}: HTMLAttributes<HTMLParagraphElement>) {
	return (
		<p className={cn('text-sm text-muted-foreground', className)} {...props} />
	);
}

export function CardContent({
	className,
	...props
}: HTMLAttributes<HTMLDivElement>) {
	return <div className={cn('min-h-0 px-5 py-4', className)} {...props} />;
}
