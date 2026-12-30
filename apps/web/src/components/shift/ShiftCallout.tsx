import type { ComponentPropsWithoutRef, ReactNode } from "react";

export interface ShiftCalloutProps extends ComponentPropsWithoutRef<"div"> {
	children: ReactNode;
	icon?: ReactNode;
}

/**
 * ShiftCallout component — renders warning/guidance callouts for shift management
 * using theme-aware semantic warning tokens across all light and dark themes.
 */
export function ShiftCallout({
	children,
	icon,
	className = "",
	...props
}: ShiftCalloutProps) {
	return (
		<div
			className={`hero-call-guidance flex items-start gap-2.5 p-3 rounded-xl text-xs sm:text-sm leading-relaxed bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)] ${className}`.trim()}
			{...props}
		>
			{icon ? (
				<span className="shrink-0 mt-0.5" aria-hidden="true">
					{icon}
				</span>
			) : null}
			<div className="flex-1 min-w-0">{children}</div>
		</div>
	);
}
