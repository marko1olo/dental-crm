import React from "react";
import { createPortal } from "react-dom";
import { formatChartKopecks } from "./chartFormatting";
import "../uiPrimitives.css";
import "./chartsTokens.css";

export interface DenteChartTooltipSeriesItem {
	readonly key: string;
	readonly label: string;
	readonly color?: string | undefined;
	readonly valueKopecks?: number | bigint | null | undefined;
	readonly valueFormatted?: string | undefined;
	readonly unit?: string | undefined;
}

export interface DenteChartTooltipProps {
	readonly title?: string | undefined;
	readonly subtitle?: string | undefined;
	readonly items: readonly DenteChartTooltipSeriesItem[];
	readonly footer?: React.ReactNode | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly className?: string | undefined;
}

/**
 * Tonal DataViz tooltip popover.
 * Renders monetary series strictly via @dental/shared kopecks formatting in tabular-nums,
 * and disables backdrop-filter automatically on `.low-spec-mode`.
 */
export const DenteChartTooltip: React.FC<DenteChartTooltipProps> = ({
	title,
	subtitle,
	items,
	footer,
	showKopecks = false,
	className = "",
}) => {
	if (!title && items.length === 0 && !footer) {
		return null;
	}

	return (
		<div
			role="status"
			className={[
				"dente-chart-tooltip-surface box-border min-w-[180px] max-w-[280px] rounded-xl px-3 py-2.5 text-[var(--ink)] pointer-events-none",
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			{title ? (
				<div className="text-xs font-semibold leading-4 text-[var(--ink)] break-words">
					{title}
				</div>
			) : null}
			{subtitle ? (
				<div className="mt-0.5 text-xs leading-4 text-[var(--ink-muted)] break-words">
					{subtitle}
				</div>
			) : null}
			{items.length > 0 ? (
				<div className={title || subtitle ? "mt-2 space-y-1.5" : "space-y-1.5"}>
					{items.map((item) => {
						const formatted =
							item.valueFormatted ??
							(item.valueKopecks !== undefined
								? formatChartKopecks(item.valueKopecks, { showKopecks })
								: "—");
						return (
							<div
								key={item.key}
								className="flex items-center justify-between gap-3 text-xs leading-4 min-w-0"
							>
								<span className="inline-flex items-center gap-1.5 min-w-0 text-[var(--ink-2)]">
									<span
										aria-hidden="true"
										className="w-2 h-2 rounded-full shrink-0"
										style={{ backgroundColor: item.color ?? "var(--chart-series-1)" }}
									/>
									<span className="truncate">{item.label}</span>
								</span>
								<span className="font-mono tabular-nums font-semibold text-right text-[var(--ink)] whitespace-nowrap shrink-0">
									{formatted}
									{item.unit ? ` ${item.unit}` : ""}
								</span>
							</div>
						);
					})}
				</div>
			) : null}
			{footer ? (
				<div className="mt-2 pt-1.5 border-t border-[var(--line)] text-xs leading-4 text-[var(--ink-muted)]">
					{footer}
				</div>
			) : null}
		</div>
	);
};

export interface DentePortalChartTooltipProps extends DenteChartTooltipProps {
	readonly open: boolean;
	readonly anchorX: number;
	readonly anchorY: number;
}

/**
 * Viewport-clamped portal tooltip for custom SVG/Grid charts (e.g. DenteHeatmapGrid).
 * Prevents clipping beyond right/bottom viewport bounds on 390x844 and 1440x900.
 */
export const DentePortalChartTooltip: React.FC<DentePortalChartTooltipProps> = ({
	open,
	anchorX,
	anchorY,
	...tooltipProps
}) => {
	if (!open || typeof window === "undefined") {
		return null;
	}

	const estimatedWidth = 240;
	const estimatedHeight = 112;
	const clampedLeft = Math.max(
		8,
		Math.min(window.innerWidth - estimatedWidth - 8, anchorX - estimatedWidth / 2),
	);
	const showAbove = anchorY > estimatedHeight + 20;
	const top = showAbove
		? Math.max(8, anchorY - 12)
		: Math.min(window.innerHeight - estimatedHeight - 8, anchorY + 14);

	const node = (
		<div
			style={{
				position: "fixed",
				left: clampedLeft,
				top,
				transform: showAbove ? "translateY(-100%)" : undefined,
				zIndex: "var(--z-popover, 40)",
			}}
			className="pointer-events-none"
		>
			<DenteChartTooltip {...tooltipProps} />
		</div>
	);

	return typeof document !== "undefined" ? createPortal(node, document.body) : node;
};

export interface RechartsTooltipPayloadEntry {
	readonly dataKey?: string | number | undefined;
	readonly name?: string | number | undefined;
	readonly value?: number | string | readonly (number | string)[] | undefined;
	readonly color?: string | undefined;
	readonly payload?: unknown;
}

export interface DenteRechartsTooltipAdapterProps {
	readonly active?: boolean | undefined;
	readonly label?: string | number | undefined;
	readonly payload?: readonly RechartsTooltipPayloadEntry[] | undefined;
	readonly valueMode?: "kopecks" | "number" | "percent" | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly hideZeroItems?: boolean | undefined;
	readonly unit?: string | undefined;
	readonly resolveFooter?:
		| ((payload: readonly RechartsTooltipPayloadEntry[]) => React.ReactNode)
		| undefined;
}

export const DenteRechartsTooltipAdapter: React.FC<DenteRechartsTooltipAdapterProps> = ({
	active,
	label,
	payload,
	valueMode = "kopecks",
	showKopecks = false,
	hideZeroItems = false,
	unit,
	resolveFooter,
}) => {
	if (!active || !payload || payload.length === 0) {
		return null;
	}

	const filteredPayload = hideZeroItems
		? payload.filter((entry) => {
				if (entry.color === "transparent") return false;
				const rawVal = Array.isArray(entry.value) ? entry.value[0] : entry.value;
				const numVal = typeof rawVal === "number" ? rawVal : Number(rawVal);
				return Number.isFinite(numVal) && numVal !== 0;
			})
		: payload;

	if (filteredPayload.length === 0) {
		return null;
	}

	const items: DenteChartTooltipSeriesItem[] = filteredPayload.map((entry, idx) => {
		const rawVal = Array.isArray(entry.value) ? entry.value[0] : entry.value;
		const numVal = typeof rawVal === "number" ? rawVal : Number(rawVal);
		const key = String(entry.dataKey ?? entry.name ?? idx);
		const entryLabel = String(entry.name ?? entry.dataKey ?? `Серия ${idx + 1}`);

		if (valueMode === "kopecks") {
			return {
				key,
				label: entryLabel,
				color: entry.color,
				valueKopecks: Number.isFinite(numVal) ? Math.round(numVal) : null,
			};
		}

		if (valueMode === "percent") {
			const formattedPct = Number.isFinite(numVal)
				? `${numVal.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}%`
				: "—";
			return {
				key,
				label: entryLabel,
				color: entry.color,
				valueFormatted: formattedPct,
			};
		}

		return {
			key,
			label: entryLabel,
			color: entry.color,
			valueFormatted: Number.isFinite(numVal) ? numVal.toLocaleString("ru-RU") : "—",
			unit,
		};
	});

	const footerNode = resolveFooter ? resolveFooter(filteredPayload) : undefined;

	return (
		<DenteChartTooltip
			title={label !== undefined && label !== null ? String(label) : undefined}
			items={items}
			footer={footerNode}
			showKopecks={showKopecks}
		/>
	);
};
