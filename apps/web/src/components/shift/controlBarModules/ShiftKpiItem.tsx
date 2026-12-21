import React from "react";

export interface ShiftKpiItemProps {
	readonly label: string;
	readonly children: React.ReactNode;
	readonly isHighlight?: boolean;
}

export const ShiftKpiItem: React.FC<ShiftKpiItemProps> = ({ label, children, isHighlight }) => (
	<div
		className={`flex items-center justify-between gap-2 min-w-0 py-1 px-2.5 first:pl-0 last:pr-0 ${
			isHighlight ? "rounded-lg bg-[var(--primary-soft)]/55 px-2.5" : ""
		}`}
	>
		<span
			className={`text-xs whitespace-nowrap ${
				isHighlight
					? "font-semibold text-[var(--primary-text,var(--primary))]"
					: "font-medium text-[var(--ink-muted)]"
			}`}
		>
			{label}
		</span>
		{children}
	</div>
);
