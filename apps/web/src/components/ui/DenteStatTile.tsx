import React, { useState } from "react";
import { HelpCircle } from "lucide-react";
import type { WorldCurrencyCode } from "@dental/shared/money";
import { DenteMoney } from "./DenteMoney";
import { DenteProgressBar, type DenteProgressBarTone } from "./DenteProgressBar";
import { DenteSkeleton } from "./DenteSkeleton";
import { DenteTooltip } from "./DenteTooltip";
import {
	DenteSparkline,
	type DenteSparklineHoverPoint,
	type DenteSparklinePoint,
} from "./charts/DenteSparkline";
import "./uiPrimitives.css";

export type DenteStatTileAccentTone = "default" | "primary" | "positive" | "warning" | "negative";

export interface DenteStatTileProps {
	readonly label: string;
	readonly value?: React.ReactNode | undefined;
	readonly moneyKopecks?: number | bigint | null | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly delta?: string | undefined;
	readonly deltaTone?: "positive" | "negative" | "neutral" | undefined;
	readonly hint?: string | undefined;
	readonly formulaHint?: string | undefined;
	readonly icon?: React.ReactNode | undefined;
	readonly sparklineValues?: readonly (number | DenteSparklinePoint)[] | undefined;
	readonly sparklineColor?: string | undefined;
	readonly sparklineValueMode?: "kopecks" | "number" | "percent" | undefined;
	readonly sparklineVariant?: "line" | "bars" | undefined;
	readonly sparklineReferenceValue?: number | undefined;
	readonly progressPct?: number | undefined;
	readonly progressLabel?: string | undefined;
	readonly progressTargetPct?: number | undefined;
	readonly progressTone?: DenteProgressBarTone | undefined;
	readonly accentTone?: DenteStatTileAccentTone | undefined;
	readonly loading?: boolean | undefined;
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

const ACCENT_ICON_CLASSES: Readonly<Record<DenteStatTileAccentTone, string>> = {
	default: "text-[var(--ink-muted)]",
	primary: "text-[var(--primary-text)]",
	positive: "text-[var(--ok-fg)]",
	warning: "text-[var(--warn-fg)]",
	negative: "text-[var(--bad-fg)]",
};

/**
 * Single-layer KPI stat tile preventing border-in-border soup across portals, finance, and analytics.
 * Supports optional interactive inline sparkline (with live hover scrubbing), target progress bar,
 * formula explanation tooltip, and CLS-free loading skeleton.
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
	formulaHint,
	icon,
	sparklineValues,
	sparklineColor = "var(--chart-series-1)",
	sparklineValueMode,
	sparklineVariant = "line",
	sparklineReferenceValue,
	progressPct,
	progressLabel,
	progressTargetPct,
	progressTone,
	accentTone = "default",
	loading = false,
	variant = "flat",
	onClick,
	testId,
	className = "",
}) => {
	const [hoveredSpark, setHoveredSpark] = useState<DenteSparklineHoverPoint | null>(null);

	const hasSparkline = Boolean(sparklineValues && sparklineValues.length > 0);
	const resolvedSparkMode =
		sparklineValueMode ?? (moneyKopecks !== undefined ? "kopecks" : "number");
	const hasProgress = progressPct !== undefined && Number.isFinite(progressPct);

	const inner = loading ? (
		<div data-testid={testId ? `${testId}-skeleton` : "dente-stat-tile-skeleton"} className="space-y-2.5">
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs font-medium leading-4 text-[var(--ink-muted)] truncate">
					{label}
				</span>
				{icon ? (
					<span
						aria-hidden="true"
						className={`inline-flex items-center justify-center shrink-0 [&>svg]:w-4 [&>svg]:h-4 ${ACCENT_ICON_CLASSES[accentTone]}`}
					>
						{icon}
					</span>
				) : null}
			</div>
			<DenteSkeleton variant="line" lines={1} heightClass="h-6" widthClass="w-3/5" />
			{hint ? (
				<p className="m-0 text-xs leading-4 text-[var(--ink-muted)] truncate">
					{hint}
				</p>
			) : (
				<DenteSkeleton variant="line" lines={1} heightClass="h-3" widthClass="w-4/5" />
			)}
		</div>
	) : (
		<>
			<div className="flex items-center justify-between gap-2 min-w-0">
				<span className="inline-flex items-center gap-1 min-w-0">
					<span className="text-xs font-medium leading-4 text-[var(--ink-muted)] truncate">
						{label}
					</span>
					{formulaHint ? (
						<DenteTooltip content={formulaHint} side="top">
							<span
								role="img"
								tabIndex={0}
								aria-label={`Формула расчёта: ${label}`}
								data-testid="dente-stat-tile-formula"
								onClick={(e) => e.stopPropagation()}
								className="inline-flex items-center justify-center w-4 h-4 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-help shrink-0"
							>
								<HelpCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
							</span>
						</DenteTooltip>
					) : null}
				</span>
				{icon ? (
					<span
						aria-hidden="true"
						className={`inline-flex items-center justify-center shrink-0 [&>svg]:w-4 [&>svg]:h-4 ${ACCENT_ICON_CLASSES[accentTone]}`}
					>
						{icon}
					</span>
				) : null}
			</div>

			<div className="flex items-end justify-between gap-2.5 mt-1.5 min-w-0">
				<div className="min-w-0 flex-1">
					<div className="flex flex-wrap items-baseline gap-2 min-w-0">
						<div className="text-lg leading-6 font-semibold text-[var(--ink)] font-mono tabular-nums min-w-0 truncate">
							{hoveredSpark ? (
								<span data-testid="dente-stat-tile-spark-value">
									{hoveredSpark.formattedValue}
								</span>
							) : moneyKopecks !== undefined ? (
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
						{!hoveredSpark && delta ? (
							<span
								className={`inline-flex items-center h-5 px-1.5 rounded-full text-[11px] font-mono tabular-nums font-medium shrink-0 ${DELTA_CLASSES[deltaTone]}`}
							>
								{delta}
							</span>
						) : null}
					</div>
				</div>

				{hasSparkline && sparklineValues ? (
					<div
						className="shrink-0"
						onClick={(e) => {
							if (onClick) e.stopPropagation();
						}}
					>
						<DenteSparkline
							values={sparklineValues}
							variant={sparklineVariant}
							width={84}
							height={28}
							color={sparklineColor}
							valueMode={resolvedSparkMode}
							referenceValue={sparklineReferenceValue}
							interactive={true}
							onHoverPoint={setHoveredSpark}
							ariaLabel={`Динамика: ${label}`}
						/>
					</div>
				) : null}
			</div>

			{hasProgress && progressPct !== undefined ? (
				<div className="mt-2.5">
					<DenteProgressBar
						valuePct={progressPct}
						targetMarkerPct={progressTargetPct}
						tone={progressTone}
						size="sm"
						label={progressLabel}
						showValue={Boolean(progressLabel)}
						ariaLabel={progressLabel ? `${label}: ${progressLabel}` : label}
					/>
				</div>
			) : null}

			{hoveredSpark?.label || hint ? (
				<p className="m-0 mt-1.5 text-xs leading-4 text-[var(--ink-muted)] truncate">
					{hoveredSpark?.label ? `Период: ${hoveredSpark.label}` : hint}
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
