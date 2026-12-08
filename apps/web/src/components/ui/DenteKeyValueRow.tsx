import React from "react";
import { CopyableValue } from "./CopyableValue";
import "./uiPrimitives.css";

export interface DenteKeyValueRowProps {
	readonly label: React.ReactNode;
	readonly value: React.ReactNode;
	readonly copyText?: string | undefined;
	readonly mono?: boolean | undefined;
	readonly hint?: string | undefined;
	readonly divider?: boolean | undefined;
	readonly testId?: string | undefined;
	readonly className?: string | undefined;
}

/**
 * Clean key-value row eliminating nested card borders in patient, finance, and portal summaries.
 */
export const DenteKeyValueRow: React.FC<DenteKeyValueRowProps> = ({
	label,
	value,
	copyText,
	mono = false,
	hint,
	divider = true,
	testId,
	className = "",
}) => {
	const renderedValue =
		copyText !== undefined && typeof value === "string" ? (
			<CopyableValue value={value} copyText={copyText} mono={mono} />
		) : (
			<span
				className={[
					"text-sm leading-5 font-medium text-[var(--ink)] text-right break-words",
					mono ? "font-mono tabular-nums" : "",
				]
					.filter(Boolean)
					.join(" ")}
			>
				{value}
			</span>
		);

	return (
		<div
			data-testid={testId}
			className={[
				"flex items-start justify-between gap-3 py-2 min-w-0",
				divider ? "border-b border-[var(--line)] last:border-b-0" : "",
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			<div className="min-w-0 flex-1">
				<div className="text-xs leading-4 text-[var(--ink-muted)] break-words">
					{label}
				</div>
				{hint ? (
					<div className="text-[11px] leading-4 text-[var(--ink-muted)]/80 mt-0.5 break-words">
						{hint}
					</div>
				) : null}
			</div>
			<div className="min-w-0 max-w-[65%] flex items-center justify-end">
				{renderedValue}
			</div>
		</div>
	);
};
