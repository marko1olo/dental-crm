import React, { useId } from "react";
import { LOSS_CALCULATOR_ASSUMPTIONS } from "../data/lossCalculator";
import {
	type LossFlowSankeyInput,
	type LossFlowSankeyLayout,
	type LossFlowSankeyLayoutOptions,
	type LossFlowSankeyLink,
	type LossFlowSankeyNode,
	buildLossFlowSankeyLayout,
	relaxVerticalPositions,
} from "../lib/lossFlowSankeyLayout";
import { formatWebsiteRubles } from "../lib/money";

export {
	type LossFlowSankeyInput,
	type LossFlowSankeyLayout,
	type LossFlowSankeyLayoutOptions,
	type LossFlowSankeyLink,
	type LossFlowSankeyNode,
	buildLossFlowSankeyLayout,
	relaxVerticalPositions,
};

function resolveBarFill(tone: LossFlowSankeyNode["tone"]): string {
	if (tone === "teal") return "var(--primary)";
	if (tone === "amber") return "var(--warn-fg)";
	if (tone === "slate") return "var(--ink-2)";
	return "var(--line-strong)";
}

export interface LossFlowSankeySvgProps extends LossFlowSankeyInput {
	readonly className?: string | undefined;
}

export const LossFlowSankeySvg: React.FC<LossFlowSankeySvgProps> = ({
	stalledPlansLossKopecks,
	emptySlotsLossKopecks,
	missedRecallsLossKopecks,
	recoverySharePct = LOSS_CALCULATOR_ASSUMPTIONS.conservativeRecoverySharePct,
	className = "",
}) => {
	const rawId = useId();
	const sankeyUid = `lfs-${rawId.replace(/:/g, "")}`;
	const layout = buildLossFlowSankeyLayout({
		stalledPlansLossKopecks,
		emptySlotsLossKopecks,
		missedRecallsLossKopecks,
		recoverySharePct,
	});

	if (layout.isEmpty) {
		return (
			<div
				className={`rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-5 text-sm text-[var(--ink-2)] ${className}`}
				data-testid="loss-flow-sankey-empty"
				data-sankey-uid={sankeyUid}
			>
				Укажите количество кресел и средний чек выше нуля, чтобы увидеть распределение потерь по каналам.
			</div>
		);
	}

	return (
		<div
			className={`rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 sm:p-5 flex flex-col gap-4 ${className}`}
			data-testid="loss-flow-sankey"
			data-sankey-uid={sankeyUid}
		>
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<div className="space-y-0.5">
					<div className="text-xs font-semibold text-[var(--accent-text)]">
						Структура потерь в месяц и возврат с DENTE
					</div>
					<p className="text-xs text-[var(--ink-muted)]">
						Сумма трёх каналов утечки равна сумме возврата ({layout.recoverySharePct}%) и резерва роста ({layout.reserveSharePct}%).
					</p>
				</div>
				<div className="text-xs text-[var(--ink-2)] flex items-center gap-1.5">
					<span>Итого поток:</span>
					<span className="dente-money font-bold text-[var(--ink)]">
						{formatWebsiteRubles(layout.totalMonthlyLeakKopecks)}/мес
					</span>
				</div>
			</div>

			{/* Десктоп и планшет (>= 640px): чистый пропорциональный SVG-поток */}
			<div className="hidden sm:block" data-testid="loss-flow-sankey-desktop">
				<div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ink-muted)] px-1 pb-1.5">
					<span>Упущенная выручка клиники в месяц</span>
					<span>Распределение после запуска DENTE</span>
				</div>
				<svg
					viewBox={`0 0 ${layout.width} ${layout.height}`}
					className="w-full h-auto block"
					role="img"
					aria-label={`Поток потерь клиники: всего ${formatWebsiteRubles(layout.totalMonthlyLeakKopecks)} в месяц, консервативный возврат с DENTE ${formatWebsiteRubles(layout.recoveredMonthlyKopecks)}, резерв роста ${formatWebsiteRubles(layout.reserveMonthlyKopecks)}`}
				>
					<defs id={`${sankeyUid}-defs`}>
						{layout.links.map((link) => {
							const sourceNode = layout.leftNodes.find((n) => n.id === link.sourceId);
							const startColor = resolveBarFill(sourceNode?.tone ?? "teal");
							const endColor = link.isRecovered ? "var(--primary)" : "var(--line-strong)";
							return (
								<linearGradient
									key={link.id}
									id={`${sankeyUid}-grad-${link.id}`}
									x1="0%"
									y1="0%"
									x2="100%"
									y2="0%"
								>
									<stop offset="0%" stopColor={startColor} stopOpacity={link.isRecovered ? 0.36 : 0.16} />
									<stop offset="100%" stopColor={endColor} stopOpacity={link.isRecovered ? 0.48 : 0.2} />
								</linearGradient>
							);
						})}
					</defs>

					{layout.links.map((link) => (
						<path
							key={link.id}
							d={link.pathD}
							fill={`url(#${sankeyUid}-grad-${link.id})`}
							stroke={link.isRecovered ? "var(--primary)" : "var(--line-strong)"}
							strokeOpacity={link.isRecovered ? 0.22 : 0.2}
							strokeWidth={0.75}
						/>
					))}

					{layout.leftNodes.map((node) => (
						<g key={node.id}>
							<rect
								x={node.x}
								y={node.y}
								width={node.width}
								height={node.height}
								rx={4}
								fill={resolveBarFill(node.tone)}
							/>
							{node.needsLeaderLine && (
								<line
									x1={node.x - 2}
									y1={node.barCenterY}
									x2={node.labelX + 5}
									y2={node.labelY}
									stroke="var(--line-strong)"
									strokeWidth={1}
									strokeDasharray="2 2"
								/>
							)}
							<text
								x={node.labelX}
								y={node.labelY - 5}
								textAnchor="end"
								fill="var(--ink)"
								fontSize={12.5}
								fontWeight={600}
							>
								{node.label}
							</text>
							<text
								x={node.labelX}
								y={node.labelY + 13}
								textAnchor="end"
								fill="var(--ink-2)"
								fontSize={12}
								fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
							>
								{`${formatWebsiteRubles(node.valueKopecks)} · ${node.sharePct}%`}
							</text>
						</g>
					))}

					{layout.rightNodes.map((node) => {
						const isRecovered = node.id === "dente_recovered";
						return (
							<g key={node.id}>
								<rect
									x={node.x}
									y={node.y}
									width={node.width}
									height={node.height}
									rx={4}
									fill={resolveBarFill(node.tone)}
								/>
								{node.needsLeaderLine && (
									<line
										x1={node.x + node.width + 2}
										y1={node.barCenterY}
										x2={node.labelX - 5}
										y2={node.labelY}
										stroke="var(--line-strong)"
										strokeWidth={1}
										strokeDasharray="2 2"
									/>
								)}
								<text
									x={node.labelX}
									y={node.labelY - 6}
									textAnchor="start"
									fill={isRecovered ? "var(--accent-text)" : "var(--ink)"}
									fontSize={13}
									fontWeight={700}
								>
									{node.label}
								</text>
								<text
									x={node.labelX}
									y={node.labelY + 13}
									textAnchor="start"
									fill={isRecovered ? "var(--accent-text)" : "var(--ink-2)"}
									fontSize={13}
									fontWeight={700}
									fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
								>
									{`${formatWebsiteRubles(node.valueKopecks)}/мес · ${node.sharePct}%`}
								</text>
							</g>
						);
					})}
				</svg>
			</div>

			{/* Мобильный вид (< 640px, 390×844): адаптивные пропорциональные карточки без сжатия SVG */}
			<div className="sm:hidden flex flex-col gap-3" data-testid="loss-flow-sankey-mobile">
				<div
					className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--ink-2)]"
					data-testid="loss-flow-sankey-mobile-legend"
				>
					<span className="inline-flex items-center gap-1.5">
						<span className="w-2.5 h-2.5 rounded-full bg-[var(--primary)] shrink-0" aria-hidden="true" />
						<span>Возврат DENTE · {layout.recoverySharePct}%</span>
					</span>
					<span className="inline-flex items-center gap-1.5">
						<span className="w-2.5 h-2.5 rounded-full bg-[var(--line-strong)] shrink-0" aria-hidden="true" />
						<span>Резерв роста · {layout.reserveSharePct}%</span>
					</span>
				</div>

				{layout.leftNodes.map((node) => {
					const shareWidth = Math.max(6, Math.min(100, node.sharePct));
					return (
						<article
							key={node.id}
							className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 flex flex-col gap-2"
						>
							<div className="flex items-baseline justify-between gap-2">
								<span className="text-sm font-semibold text-[var(--ink)]">{node.label}</span>
								<span className="dente-money text-sm font-bold text-[var(--ink)] shrink-0">
									{formatWebsiteRubles(node.valueKopecks)}
								</span>
							</div>

							<div className="w-full h-2.5 rounded-full bg-[var(--paper-soft)] overflow-hidden flex">
								<div
									className="h-full bg-[var(--primary)]"
									style={{ width: `${(shareWidth * layout.recoverySharePct) / 100}%` }}
								/>
								<div
									className="h-full bg-[var(--line-strong)]"
									style={{ width: `${(shareWidth * layout.reserveSharePct) / 100}%` }}
								/>
							</div>

							<div className="flex items-center justify-between gap-2 text-xs">
								<span className="text-[var(--ink-muted)]">Доля потерь: {node.sharePct}%</span>
								<span className="dente-money font-semibold text-[var(--accent-text)]">
									Возврат DENTE: {formatWebsiteRubles(node.recoverableKopecks)}
								</span>
							</div>
						</article>
					);
				})}

				<div className="grid grid-cols-2 gap-2.5 pt-0.5">
					<div className="rounded-xl border border-[var(--primary-border)] bg-[var(--primary-surface)] p-3 space-y-0.5">
						<div className="text-[11px] font-semibold text-[var(--accent-text)]">
							Возврат DENTE · {layout.recoverySharePct}%
						</div>
						<div className="dente-money text-sm font-bold text-[var(--accent-text)] whitespace-nowrap">
							{formatWebsiteRubles(layout.recoveredMonthlyKopecks)}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)]">в месяц</div>
					</div>
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 space-y-0.5">
						<div className="text-[11px] font-semibold text-[var(--ink-muted)]">
							Резерв роста · {layout.reserveSharePct}%
						</div>
						<div className="dente-money text-sm font-bold text-[var(--ink)] whitespace-nowrap">
							{formatWebsiteRubles(layout.reserveMonthlyKopecks)}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)]">в месяц</div>
					</div>
				</div>
			</div>
		</div>
	);
};

export default LossFlowSankeySvg;
