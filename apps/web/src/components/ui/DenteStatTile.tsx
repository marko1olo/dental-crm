import React from "react";
import type { WorldCurrencyCode } from "@dental/shared/money";
import { DenteMoney } from "./DenteMoney";
import "./uiPrimitives.css";

export interface DenteStatTileProps {
	readonly label: string;
	readonly value?: React.ReactNode | undefined;
	readonly moneyKopecks?: number | bigint | null | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly delta?: string | undefined;
	readonly deltaTone?: "positive" | "negative" | "neutral" | undefined;
	readonly hint?: string | undefined;
	readonly icon?: React.ReactNode | undefined;
	readonly variant?: "flat" | "subtle" | undefined;
	readonly onClick?: (() => void) | undefined;
	readonly testId?: string | undefined;
	readonly className?: string | undefined;
}

const DELTA_CLASSES: Readonly<Record<NonNullable<DenteStatTileProps["deltaTone"]>, string>> = {
	positive: "bg-[var(--ok-bg)] text-[var(--ok-fg)]",
	negative: "bg-[var(--bad-bg)] text-[var(--bad-fg)]",
	neutral: "bg-[var(--paper-soft)] text-[var(--ink-muted)]",
};

/**
 * Single-layer KPI stat tile preventing border-in-border soup across portals, finance, and analytics.
 */
export const DenteStatTile: React.FC<DenteStatTileProps> = ({
	label,
	value,
	moneyKopecks,
	currencyCode,
	showKopecks = false,
	delta,
	deltaTone = "neutral",
	hint,
	icon,
	variant = "flat",
	onClick,
	testId,
	className = "",
}) => {
	const inner = (
		<>
			<div className="flex items-center justify-between gap-2 min-w-0">
				<span className="text-xs font-medium leading-4 text-[var(--ink-muted)] truncate">
					{label}
				</span>
				{icon ? (
					<span
						aria-hidden="true"
						className="inline-flex items-center justify-center shrink-0 text-[var(--ink-muted)] [&>svg]:w-4 [&>svg]:h-4"
					>
						{icon}
					</span>
				) : null}
			</div>

			<div className="flex flex-wrap items-baseline justify-between gap-2 mt-1.5 min-w-0">
				<div className="text-lg leading-6 font-semibold text-[var(--ink)] font-mono tabular-nums min-w-0 truncate">
					{moneyKopecks !== undefined ? (
						<DenteMoney
							kopecks={moneyKopecks}
							currencyCode={currencyCode}
							showKopecks={showKopecks}
							size="md"
							align="left"
							className="!text-lg !leading-6"
						/>
					) : (
						value ?? "—"
					)}
				</div>
				{delta ? (
					<span
						className={`inline-flex items-center h-5 px-1.5 rounded-full text-[11px] font-mono tabular-nums font-medium shrink-0 ${DELTA_CLASSES[deltaTone]}`}
					>
						{delta}
					</span>
				) : null}
			</div>

			{hint ? (
				<p className="m-0 mt-1 text-xs leading-4 text-[var(--ink-muted)] truncate">
					{hint}
				</p>
			) : null}
		</>
	);

	const baseClasses = [
		"box-border rounded-xl border p-3.5 sm:p-4 text-left min-w-0 w-full",
		variant === "subtle"
			? "border-[var(--line-subtle)] bg-[var(--paper-soft)]"
			: "border-[var(--line)] bg-[var(--paper)]",
		onClick
			? "dente-ui-control appearance-none hover:border-[var(--line-strong)] hover:bg-[var(--paper-soft)]/60 transition-colors cursor-pointer max-md:min-h-[44px]"
			: "",
		className,
	]
		.filter(Boolean)
		.join(" ");

	if (onClick) {
		return (
			<button
				type="button"
				data-testid={testId}
				onClick={onClick}
				className={baseClasses}
			>
				{inner}
			</button>
		);
	}

	return (
		<div data-testid={testId} className={baseClasses}>
			{inner}
		</div>
	);
};
