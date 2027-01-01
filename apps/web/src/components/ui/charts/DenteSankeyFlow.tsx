import React, { useId, useMemo, useState } from "react";
import { ArrowRight, GitBranch } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { DenteEmptyState } from "../DenteEmptyState";
import { DenteMoney } from "../DenteMoney";
import { DenteSegmented, type DenteSegmentedOption } from "../DenteSegmented";
import { formatChartKopecks, formatChartNumber, formatChartPercent } from "./chartFormatting";
import {
	buildSankeyLayout,
	type SankeyLayoutLink,
	type SankeyLayoutNode,
	type SankeyLinkInput,
	type SankeyNodeInput,
	type SankeyValueUnit,
} from "./sankeyLayout";
import "./chartsTokens.css";

export type SankeyViewMode = "flow" | "table";

export interface DenteSankeyFlowProps {
	readonly nodes: readonly SankeyNodeInput[];
	readonly links: readonly SankeyLinkInput[];
	readonly unit?: SankeyValueUnit | undefined;
	readonly countUnitLabel?: string | undefined;
	readonly locale?: string | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly title?: string | undefined;
	readonly subtitle?: string | undefined;
	readonly sourceColumnTitle?: string | undefined;
	readonly middleColumnTitle?: string | undefined;
	readonly targetColumnTitle?: string | undefined;
	readonly defaultViewMode?: SankeyViewMode | undefined;
	readonly showViewToggle?: boolean | undefined;
	readonly height?: number | undefined;
	readonly emptyTitle?: string | undefined;
	readonly emptyDescription?: string | undefined;
	readonly ariaLabel?: string | undefined;
	readonly testId?: string | undefined;
	readonly className?: string | undefined;
}

const VIEW_MODE_OPTIONS: readonly DenteSegmentedOption<SankeyViewMode>[] = [
	{ value: "flow", label: "Поток", testId: "sankey-mode-flow" },
	{ value: "table", label: "Таблица", testId: "sankey-mode-table" },
];

type ActiveFocus =
	| { readonly kind: "link"; readonly id: string }
	| { readonly kind: "node"; readonly id: string }
	| null;

function formatSankeyValue(
	value: bigint,
	unit: SankeyValueUnit,
	showKopecks: boolean,
	countUnitLabel: string,
	locale?: string | undefined,
): string {
	if (unit === "kopecks") {
		return formatChartKopecks(value, { showKopecks, locale });
	}
	const formattedCount = formatChartNumber(Number(value), { locale });
	return countUnitLabel ? `${formattedCount}\u00a0${countUnitLabel}` : formattedCount;
}

/**
 * Proportional SVG Sankey flow diagram for DENTE Chart System 2.0 (08U).
 * Zero external dependencies, exact BigInt kopecks, anti-collision label relaxation,
 * keyboard-accessible ribbon/node focus, built-in "Поток | Таблица" toggle, and 390px mobile list.
 */
export const DenteSankeyFlow: React.FC<DenteSankeyFlowProps> = ({
	nodes,
	links,
	unit = "kopecks",
	countUnitLabel,
	locale,
	showKopecks = false,
	title,
	subtitle,
	sourceColumnTitle = "Источник",
	middleColumnTitle,
	targetColumnTitle = "Назначение",
	defaultViewMode = "flow",
	showViewToggle = true,
	height = 280,
	emptyTitle = "Поток появится после первых операций",
	emptyDescription = "Проведите оплату или приём, чтобы увидеть распределение за период.",
	ariaLabel = "Диаграмма распределения потоков",
	testId = "dente-sankey-flow",
	className = "",
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveLocale = locale?.trim() || clinicLocale.staffUiLocale;
	const resolvedCountUnitLabel =
		countUnitLabel !== undefined
			? countUnitLabel
			: effectiveLocale.toLowerCase().startsWith("ru")
				? "шт."
				: "";
	const svgUid = useId().replace(/:/g, "");
	const [viewMode, setViewMode] = useState<SankeyViewMode>(defaultViewMode);
	const [hoveredFocus, setHoveredFocus] = useState<ActiveFocus>(null);
	const [pinnedFocus, setPinnedFocus] = useState<ActiveFocus>(null);

	const layout = useMemo(
		() => buildSankeyLayout(nodes, links, { height }),
		[nodes, links, height],
	);

	const activeFocus = hoveredFocus ?? pinnedFocus;

	const sortedLinks = useMemo(
		() =>
			[...layout.links].sort((a, b) =>
				b.value > a.value ? 1 : b.value < a.value ? -1 : 0,
			),
		[layout.links],
	);

	const activeReadout = useMemo<{
		readonly primaryText: string;
		readonly valueText: string;
		readonly shareText: string;
	} | null>(() => {
		if (!activeFocus) return null;
		if (activeFocus.kind === "link") {
			const link = layout.links.find((l) => l.id === activeFocus.id);
			if (!link) return null;
			return {
				primaryText: `${link.sourceLabel} → ${link.targetLabel}`,
				valueText: formatSankeyValue(link.value, unit, showKopecks, resolvedCountUnitLabel, effectiveLocale),
				shareText: formatChartPercent(link.shareOfTotalPct, effectiveLocale),
			};
		}
		const node = layout.nodes.find((n) => n.id === activeFocus.id);
		if (!node) return null;
		return {
			primaryText: node.label,
			valueText: formatSankeyValue(node.value, unit, showKopecks, resolvedCountUnitLabel, effectiveLocale),
			shareText: formatChartPercent(node.sharePct, effectiveLocale),
		};
	}, [activeFocus, resolvedCountUnitLabel, effectiveLocale, layout.links, layout.nodes, showKopecks, unit]);

	const isLinkHighlighted = (link: SankeyLayoutLink): boolean => {
		if (!activeFocus) return true;
		if (activeFocus.kind === "link") return activeFocus.id === link.id;
		return link.sourceId === activeFocus.id || link.targetId === activeFocus.id;
	};

	const isNodeHighlighted = (node: SankeyLayoutNode): boolean => {
		if (!activeFocus) return true;
		if (activeFocus.kind === "node") return activeFocus.id === node.id;
		const focusedLink = layout.links.find((l) => l.id === activeFocus.id);
		return Boolean(
			focusedLink &&
				(focusedLink.sourceId === node.id || focusedLink.targetId === node.id),
		);
	};

	const togglePin = (next: Exclude<ActiveFocus, null>) => {
		setPinnedFocus((prev) =>
			prev && prev.kind === next.kind && prev.id === next.id ? null : next,
		);
	};

	const handleInteractiveKeyDown = (
		e: React.KeyboardEvent,
		target: Exclude<ActiveFocus, null>,
	) => {
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			togglePin(target);
		} else if (e.key === "Escape") {
			setPinnedFocus(null);
			setHoveredFocus(null);
		}
	};

	return (
		<div
			data-testid={testId}
			data-sankey-mode={viewMode}
			className={`w-full min-w-0 max-w-full space-y-2.5 ${className}`.trim()}
		>
			{title || subtitle || (showViewToggle && !layout.isEmpty) ? (
				<div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
					<div className="min-w-0 flex-1">
						{title ? (
							<h3 className="m-0 text-xs font-bold text-[var(--ink-muted)] flex items-center gap-1.5">
								<GitBranch className="w-3.5 h-3.5 shrink-0 text-current" />
								<span className="truncate">{title}</span>
							</h3>
						) : null}
						{subtitle ? (
							<p className="m-0 mt-0.5 text-[11px] leading-4 text-[var(--ink-muted)]">
								{subtitle}
							</p>
						) : null}
					</div>
					{showViewToggle && !layout.isEmpty ? (
						<div className="shrink-0">
							<DenteSegmented
								size="sm"
								ariaLabel="Режим отображения потока"
								options={VIEW_MODE_OPTIONS}
								value={viewMode}
								onChange={setViewMode}
							/>
						</div>
					) : null}
				</div>
			) : null}

			{layout.isEmpty ? (
				<DenteEmptyState
					compact
					icon={<GitBranch className="w-8 h-8" strokeWidth={1.75} />}
					title={emptyTitle}
					description={emptyDescription}
				/>
			) : viewMode === "table" ? (
				<div
					data-testid={`${testId}-table`}
					className="w-full min-w-0 overflow-x-auto rounded-lg border border-[var(--line)] bg-[var(--paper)]"
				>
					<table className="dente-table w-full border-collapse text-xs">
						<caption className="sr-only">{ariaLabel}</caption>
						<thead>
							<tr className="border-b border-[var(--line)] bg-[var(--paper-soft)]/80">
								<th scope="col" className="px-3 py-2 text-left font-semibold text-[var(--ink-2)]">
									{layout.columnCount >= 3 ? "Откуда" : sourceColumnTitle}
								</th>
								<th scope="col" className="px-3 py-2 text-left font-semibold text-[var(--ink-2)]">
									{layout.columnCount >= 3 ? "Куда" : targetColumnTitle}
								</th>
								<th scope="col" className="px-3 py-2 text-right font-semibold text-[var(--ink-2)]">
									{unit === "kopecks" ? "Сумма" : "Количество"}
								</th>
								<th scope="col" className="px-3 py-2 text-right font-semibold text-[var(--ink-2)]">
									Доля
								</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-[var(--line-subtle,var(--line))]">
							{sortedLinks.map((link) => (
								<tr
									key={link.id}
									className="hover:bg-[var(--paper-soft)]/60 transition-colors"
								>
									<td className="px-3 py-2 text-[var(--ink)]">
										<span className="inline-flex items-center gap-1.5 min-w-0">
											<span
												aria-hidden="true"
												className="w-2 h-2 rounded-full shrink-0"
												style={{ backgroundColor: link.sourceColorVar }}
											/>
											<span className="truncate">{link.sourceLabel}</span>
										</span>
									</td>
									<td className="px-3 py-2 text-[var(--ink)]">
										<span className="inline-flex items-center gap-1.5 min-w-0">
											<span
												aria-hidden="true"
												className="w-2 h-2 rounded-full shrink-0"
												style={{ backgroundColor: link.targetColorVar }}
											/>
											<span className="truncate">{link.targetLabel}</span>
										</span>
									</td>
									<td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--ink)] whitespace-nowrap">
										{unit === "kopecks" ? (
											<DenteMoney
												kopecks={link.value}
												showKopecks={showKopecks}
												size="xs"
											/>
										) : (
											formatSankeyValue(link.value, unit, showKopecks, resolvedCountUnitLabel, effectiveLocale)
										)}
									</td>
									<td className="px-3 py-2 text-right font-mono tabular-nums text-[var(--ink-muted)] whitespace-nowrap">
										{formatChartPercent(link.shareOfTotalPct, effectiveLocale)}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : (
				<div className="space-y-2 min-w-0">
					{/* Live focus readout bar (updates on hover, click, or keyboard focus) */}
					<div
						data-testid={`${testId}-readout`}
						aria-live="polite"
						className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs min-h-[32px]"
					>
						{activeReadout ? (
							<>
								<span className="font-medium text-[var(--ink)] truncate">
									{activeReadout.primaryText}
								</span>
								<span className="inline-flex items-center gap-2 shrink-0 font-mono tabular-nums">
									<span className="dente-money font-semibold text-[var(--ink)]">
										{activeReadout.valueText}
									</span>
									<span className="text-[var(--ink-muted)]">
										({activeReadout.shareText})
									</span>
								</span>
							</>
						) : (
							<>
								<span className="text-[var(--ink-muted)]">
									{sourceColumnTitle} → {targetColumnTitle} ·{" "}
									<span className="hidden sm:inline">наведите на ленту для подробностей</span>
									<span className="sm:hidden">нажмите на строку для подробностей</span>
								</span>
								<span className="inline-flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
									<span className="text-[var(--ink-muted)]">Всего:</span>
									<span className="dente-money font-semibold text-[var(--ink)]">
										{formatSankeyValue(layout.totalValue, unit, showKopecks, resolvedCountUnitLabel, effectiveLocale)}
									</span>
								</span>
							</>
						)}
					</div>

					{/* Desktop & Tablet Vector SVG Diagram (hidden on narrow phones where grouped list below renders) */}
					<div className="hidden sm:block w-full min-w-0 overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2">
						<div className="flex items-center justify-between px-2 pb-1 text-[11px] font-medium text-[var(--ink-muted)]">
							<span>{sourceColumnTitle}</span>
							{layout.columnCount >= 3 && middleColumnTitle ? (
								<span>{middleColumnTitle}</span>
							) : null}
							<span>{targetColumnTitle}</span>
						</div>
						<svg
							role="img"
							aria-label={ariaLabel}
							viewBox={`0 0 ${layout.width} ${layout.height}`}
							className="dente-chart-svg block w-full h-auto"
							onMouseLeave={() => setHoveredFocus(null)}
						>
							<defs>
								{layout.links.map((link, idx) => (
									<linearGradient
										key={link.id}
										id={`${svgUid}-sankey-link-${idx}`}
										gradientUnits="userSpaceOnUse"
										x1={link.sourceX}
										y1="0"
										x2={link.targetX}
										y2="0"
									>
										<stop offset="0%" stopColor={link.colorVar ?? link.sourceColorVar} />
										<stop offset="100%" stopColor={link.colorVar ?? link.targetColorVar} />
									</linearGradient>
								))}
							</defs>

							{/* Cubic Bezier Flow Ribbons */}
							<g data-testid={`${testId}-ribbons`}>
								{layout.links.map((link, idx) => {
									const highlighted = isLinkHighlighted(link);
									const isPinned =
										pinnedFocus?.kind === "link" && pinnedFocus.id === link.id;
									const valueFormatted = formatSankeyValue(
										link.value,
										unit,
										showKopecks,
										resolvedCountUnitLabel,
										effectiveLocale,
									);
									const linkAria = `${link.sourceLabel} → ${link.targetLabel}: ${valueFormatted} (${formatChartPercent(link.shareOfTotalPct, effectiveLocale)})`;
									return (
										<path
											key={link.id}
											d={link.pathD}
											fill={`url(#${svgUid}-sankey-link-${idx})`}
											fillOpacity={
												activeFocus ? (highlighted ? 0.72 : 0.12) : 0.36
											}
											stroke={
												isPinned
													? "var(--ink)"
													: highlighted && activeFocus
														? link.sourceColorVar
														: "none"
											}
											strokeWidth={isPinned ? 1.25 : 0.75}
											strokeOpacity={0.75}
											tabIndex={0}
											role="button"
											aria-label={linkAria}
											aria-pressed={isPinned}
											className="cursor-pointer transition-opacity duration-150 focus:outline-none"
											onMouseEnter={() =>
												setHoveredFocus({ kind: "link", id: link.id })
											}
											onMouseLeave={() => setHoveredFocus(null)}
											onFocus={() =>
												setHoveredFocus({ kind: "link", id: link.id })
											}
											onBlur={() => setHoveredFocus(null)}
											onClick={() => togglePin({ kind: "link", id: link.id })}
											onKeyDown={(e) =>
												handleInteractiveKeyDown(e, {
													kind: "link",
													id: link.id,
												})
											}
										>
											<title>{linkAria}</title>
										</path>
									);
								})}
							</g>

							{/* Node Bars, Leader Ticks & Anti-Collision Labels */}
							<g data-testid={`${testId}-nodes`}>
								{layout.nodes.map((node) => {
									const highlighted = isNodeHighlighted(node);
									const isPinned =
										pinnedFocus?.kind === "node" && pinnedFocus.id === node.id;
									const valueFormatted = formatSankeyValue(
										node.value,
										unit,
										showKopecks,
										resolvedCountUnitLabel,
										effectiveLocale,
									);
									const nodeAria = `${node.label}: ${valueFormatted} (${formatChartPercent(node.sharePct, effectiveLocale)})`;
									const barCenterY = node.y + node.height / 2;
									const leaderStartX =
										node.labelAnchor === "end"
											? node.x - 1
											: node.labelAnchor === "start"
												? node.x + node.width + 1
												: node.x + node.width / 2;
									const leaderEndX =
										node.labelAnchor === "end"
											? node.labelX + 3
											: node.labelAnchor === "start"
												? node.labelX - 3
												: node.labelX;
									const lineCount = node.labelLines.length;
									const firstLineDy = lineCount > 1 ? -7 : -2;
									const isMiddleCol = node.labelAnchor === "middle";
									const longestTitleChars = Math.max(
										...node.labelLines.map((l) => l.length),
										valueFormatted.length + 7,
									);
									const pillW = Math.min(184, Math.max(92, longestTitleChars * 6.4 + 18));
									const pillH = lineCount > 1 ? 42 : 30;
									const pillY = isMiddleCol
										? Math.max(4, Math.min(layout.height - pillH - 4, node.labelY - pillH / 2))
										: 0;

									return (
										<g
											key={node.id}
											tabIndex={0}
											role="button"
											aria-label={nodeAria}
											aria-pressed={isPinned}
											opacity={highlighted ? 1 : 0.35}
											className="cursor-pointer transition-opacity duration-150 focus:outline-none"
											onMouseEnter={() =>
												setHoveredFocus({ kind: "node", id: node.id })
											}
											onMouseLeave={() => setHoveredFocus(null)}
											onFocus={() =>
												setHoveredFocus({ kind: "node", id: node.id })
											}
											onBlur={() => setHoveredFocus(null)}
											onClick={() => togglePin({ kind: "node", id: node.id })}
											onKeyDown={(e) =>
												handleInteractiveKeyDown(e, {
													kind: "node",
													id: node.id,
												})
											}
										>
											<title>{nodeAria}</title>
											<rect
												x={node.x}
												y={node.y}
												width={node.width}
												height={node.height}
												rx={3}
												fill={node.colorVar}
												stroke={isPinned ? "var(--ink)" : "var(--paper)"}
												strokeWidth={isPinned ? 1.5 : 1}
											/>
											{node.needsLeaderLine && !isMiddleCol ? (
												<line
													x1={leaderStartX}
													y1={barCenterY}
													x2={leaderEndX}
													y2={node.labelY}
													stroke="var(--chart-connector)"
													strokeWidth={1}
													strokeDasharray="2 2"
												/>
											) : null}
											{isMiddleCol ? (
												<rect
													x={node.labelX - pillW / 2}
													y={pillY}
													width={pillW}
													height={pillH}
													rx={8}
													fill="var(--paper)"
													fillOpacity={0.96}
													stroke="var(--line-strong, var(--line))"
													strokeWidth={1}
												/>
											) : null}
											<text
												x={node.labelX}
												y={isMiddleCol ? pillY + pillH / 2 : node.labelY}
												textAnchor={node.labelAnchor}
												fill="var(--ink)"
												fontSize={11.5}
												fontWeight={600}
											>
												{node.labelLines.map((line, lineIdx) => (
													<tspan
														key={`${node.id}-l-${lineIdx}`}
														x={node.labelX}
														dy={lineIdx === 0 ? firstLineDy : 12.5}
													>
														{line}
													</tspan>
												))}
												<tspan
													x={node.labelX}
													dy={13}
													fill="var(--ink-muted)"
													fontSize={10.5}
													fontWeight={500}
													fontFamily="var(--font-mono, ui-monospace, monospace)"
												>
													{valueFormatted} · {formatChartPercent(node.sharePct)}
												</tspan>
											</text>
										</g>
									);
								})}
							</g>
						</svg>
					</div>

					{/* Mobile 390px Ergonomic Grouped Flow List (zero horizontal scroll, >=44px tap targets) */}
					<div
						data-testid={`${testId}-mobile-list`}
						className="sm:hidden rounded-xl border border-[var(--line)] bg-[var(--paper)] divide-y divide-[var(--line-subtle,var(--line))] overflow-hidden"
					>
						{sortedLinks.map((link) => {
							const isSelected =
								pinnedFocus?.kind === "link" && pinnedFocus.id === link.id;
							const barPct = Math.max(4, Math.min(100, link.shareOfTotalPct));
							return (
								<button
									key={link.id}
									type="button"
									aria-pressed={isSelected}
									onClick={() => togglePin({ kind: "link", id: link.id })}
									className={[
										"dente-ui-control appearance-none flex flex-col items-stretch justify-center gap-1.5 w-full min-h-[48px] px-3 py-2.5 text-left transition-colors cursor-pointer",
										isSelected
											? "bg-[var(--paper-soft)]"
											: "bg-[var(--paper)] hover:bg-[var(--paper-soft)]",
									].join(" ")}
								>
									<div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 w-full min-w-0 text-xs">
										<span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0 font-medium text-[var(--ink)]">
											<span
												aria-hidden="true"
												className="w-2 h-2 rounded-full shrink-0"
												style={{ backgroundColor: link.sourceColorVar }}
											/>
											<span className="break-words">{link.sourceLabel}</span>
											<ArrowRight className="w-3 h-3 shrink-0 text-[var(--ink-muted)]" />
											<span className="break-words">{link.targetLabel}</span>
										</span>
										<span className="inline-flex items-baseline gap-1.5 shrink-0 ml-auto font-mono tabular-nums">
											<span className="dente-money font-semibold text-[var(--ink)]">
												{formatSankeyValue(
													link.value,
													unit,
													showKopecks,
													resolvedCountUnitLabel,
													effectiveLocale,
												)}
											</span>
											<span className="text-[11px] text-[var(--ink-muted)]">
												{formatChartPercent(link.shareOfTotalPct, effectiveLocale)}
											</span>
										</span>
									</div>
									<div className="w-full h-1.5 rounded-full bg-[var(--chart-bullet-track,var(--paper-soft))] overflow-hidden">
										<div
											className="h-full rounded-full"
											style={{
												width: `${barPct}%`,
												backgroundColor: link.colorVar ?? link.sourceColorVar,
											}}
										/>
									</div>
								</button>
							);
						})}
					</div>
				</div>
			)}
		</div>
	);
};
