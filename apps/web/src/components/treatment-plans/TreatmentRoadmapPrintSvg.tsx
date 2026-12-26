import React, { useId, useMemo } from "react";
import {
	DEFAULT_ROADMAP_LABELS,
	buildRoadmapArrowPolygonPoints,
	buildTreatmentRoadmapLayout,
	buildTreatmentRoadmapPrintSvgHtml,
	formatRoadmapStageCountRu,
	mapTreatmentPlanStagesToRoadmap,
	resolveRoadmapCardPrintPalette,
	type TreatmentRoadmapConnector,
	type TreatmentRoadmapLayout,
	type TreatmentRoadmapLayoutCard,
	type TreatmentRoadmapPrintLabels,
	type TreatmentRoadmapStageInput,
	type TreatmentRoadmapStageStatus,
} from "./treatmentRoadmapLayout";

export {
	buildTreatmentRoadmapLayout,
	buildTreatmentRoadmapPrintSvgHtml,
	mapTreatmentPlanStagesToRoadmap,
	type TreatmentRoadmapConnector,
	type TreatmentRoadmapLayout,
	type TreatmentRoadmapLayoutCard,
	type TreatmentRoadmapPrintLabels,
	type TreatmentRoadmapStageInput,
	type TreatmentRoadmapStageStatus,
};

export interface TreatmentRoadmapPrintSvgProps {
	readonly stages: readonly TreatmentRoadmapStageInput[];
	readonly maxStagesPerRow?: number | undefined;
	readonly labels?: TreatmentRoadmapPrintLabels | undefined;
	readonly formatAmount?: ((amountKopecks: bigint) => string) | undefined;
	readonly className?: string | undefined;
	readonly testId?: string | undefined;
}

/**
 * Print-safe A4 vector roadmap of treatment plan stages (React JSX, zero innerHTML, SSR-safe).
 * Designed for crisp contrast on white A4 paper and monochrome office laser printers;
 * automatically wraps to 2+ rows at `> 4` stages and returns `null` for `0` stages.
 */
export const TreatmentRoadmapPrintSvg: React.FC<TreatmentRoadmapPrintSvgProps> = ({
	stages,
	maxStagesPerRow = 4,
	labels,
	formatAmount,
	className = "",
	testId = "treatment-roadmap-print-svg",
}) => {
	const svgUid = useId().replace(/:/g, "");
	const layout = useMemo(
		() => buildTreatmentRoadmapLayout(stages, { maxStagesPerRow, labels, formatAmount }),
		[stages, maxStagesPerRow, labels, formatAmount],
	);

	if (!layout) {
		return null;
	}

	const heading = labels?.heading ?? DEFAULT_ROADMAP_LABELS.heading;
	const totalPrefix = labels?.totalPrefix ?? DEFAULT_ROADMAP_LABELS.totalPrefix;
	const stageCountLabel =
		labels?.stageCountLabel ?? formatRoadmapStageCountRu(layout.cards.length);

	return (
		<section
			data-testid={testId}
			data-roadmap-rows={layout.rowCount}
			data-roadmap-count={layout.cards.length}
			className={`print-paper-sheet p-3.5 rounded-xl bg-[var(--paper)] print:bg-white border border-[var(--line)] print:border-slate-300 space-y-2 break-inside-avoid ${className}`.trim()}
			style={{ breakInside: "avoid", pageBreakInside: "avoid" }}
		>
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h3 className="font-bold text-[var(--ink)] print:text-slate-900 tracking-normal text-[11px] m-0">
					{heading}
				</h3>
				<span className="text-[10px] text-[var(--ink-muted)] print:text-slate-600 font-mono tabular-nums">
					{stageCountLabel} · {totalPrefix}:{" "}
					<strong className="text-[var(--ink)] print:text-slate-900">
						{layout.totalFormatted}
					</strong>
				</span>
			</div>

			{/* Mobile readable stage stack on <=640px (hidden on desktop and in @media print where crisp A4 SVG prints) */}
			<ol
				data-testid={`${testId}-mobile-stack`}
				className="sm:hidden print:hidden m-0 p-0 list-none space-y-2"
			>
				{layout.cards.map((card) => {
					const pal = resolveRoadmapCardPrintPalette(card.status);
					const pillText =
						card.status === "completed"
							? `✓ ${card.statusLabel}`
							: card.statusLabel;
					return (
						<li
							key={`mobile-stage-${card.stageNumber}-${card.rowIndex}-${card.colIndex}`}
							data-roadmap-mobile-stage={card.stageNumber}
							data-roadmap-status={card.status}
							className="rounded-lg p-2.5 space-y-1.5 bg-[var(--paper)]"
							style={{
								border: `${pal.borderWidth}px ${pal.borderDash ? "dashed" : "solid"} ${pal.borderColor}`,
							}}
						>
							<div className="flex items-center justify-between gap-2">
								<span className="inline-flex items-center gap-2 min-w-0">
									<span
										aria-hidden="true"
										className="w-5 h-5 rounded-full inline-flex items-center justify-center text-[11px] font-bold font-mono shrink-0"
										style={{
											backgroundColor: pal.badgeFill,
											border: `1.25px solid ${pal.badgeStroke}`,
											color: pal.badgeText,
										}}
									>
										{card.stageNumber}
									</span>
									<span className="text-xs font-bold text-[var(--ink)] print:text-slate-900 leading-snug break-words">
										{card.title}
									</span>
								</span>
								<span
									className="px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 whitespace-nowrap"
									style={{
										backgroundColor: pal.pillFill,
										border: `1px solid ${pal.pillStroke}`,
										color: pal.pillText,
									}}
								>
									{pillText}
								</span>
							</div>
							<div className="flex items-baseline justify-between gap-2 pt-1 border-t border-[var(--line)] print:border-slate-200 text-[11px]">
								<span className="text-[var(--ink-muted)] print:text-slate-600">{card.timingText}</span>
								<span className="font-mono font-bold tabular-nums text-[var(--ink)] print:text-slate-900 whitespace-nowrap">
									{card.amountText}
								</span>
							</div>
						</li>
					);
				})}
			</ol>

			<svg
				role="img"
				aria-label={`${heading}: ${stageCountLabel}`}
				viewBox={`0 0 ${layout.width} ${layout.height}`}
				className="hidden sm:block print:block w-full h-auto max-w-full"
				style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}
			>
				<defs>
					{layout.cards.map((card) => (
						<clipPath
							key={`${svgUid}-clip-${card.stageNumber}`}
							id={`${svgUid}-roadmap-card-${card.stageNumber}`}
						>
							<rect
								x={card.x + 2}
								y={card.y + 2}
								width={Math.max(0, card.width - 4)}
								height={Math.max(0, card.height - 4)}
								rx={5}
							/>
						</clipPath>
					))}
				</defs>

				<g data-testid={`${testId}-connectors`}>
					{layout.connectors.map((conn, idx) => (
						<g key={`conn-${idx}`}>
							<path
								d={conn.pathD}
								fill="none"
								stroke="#475569"
								strokeWidth={1.4}
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
							<polygon
								points={buildRoadmapArrowPolygonPoints(conn)}
								fill="#475569"
							/>
						</g>
					))}
				</g>

				<g data-testid={`${testId}-cards`}>
					{layout.cards.map((card) => {
						const pal = resolveRoadmapCardPrintPalette(card.status);
						const badgeCx = card.x + 16;
						const badgeCy = card.y + 17;
						const pillText =
							card.status === "completed"
								? `✓ ${card.statusLabel}`
								: card.statusLabel;
						const pillW = Math.min(
							card.width - 38,
							Math.max(46, pillText.length * 5.6 + 12),
						);
						const pillX = card.x + card.width - pillW - 8;
						const pillY = card.y + 9;
						const titleStartY = card.y + 40;
						const timingY = card.y + 66;
						const dividerY = card.y + 72;
						const amountY = card.y + 85;

						return (
							<g
								key={`stage-${card.stageNumber}-${card.rowIndex}-${card.colIndex}`}
								data-roadmap-stage={card.stageNumber}
								data-roadmap-status={card.status}
							>
								<rect
									x={card.x}
									y={card.y}
									width={card.width}
									height={card.height}
									rx={7}
									fill="#ffffff"
									stroke={pal.borderColor}
									strokeWidth={pal.borderWidth}
									strokeDasharray={pal.borderDash}
								/>
								<g clipPath={`url(#${svgUid}-roadmap-card-${card.stageNumber})`}>
									<circle
										cx={badgeCx}
										cy={badgeCy}
										r={9}
										fill={pal.badgeFill}
										stroke={pal.badgeStroke}
										strokeWidth={1.25}
									/>
									<text
										x={badgeCx}
										y={badgeCy + 3.5}
										textAnchor="middle"
										fill={pal.badgeText}
										fontSize={9.5}
										fontWeight={700}
										fontFamily="var(--font-mono, ui-monospace, monospace)"
									>
										{card.stageNumber}
									</text>

									<rect
										x={pillX}
										y={pillY}
										width={pillW}
										height={16}
										rx={8}
										fill={pal.pillFill}
										stroke={pal.pillStroke}
										strokeWidth={0.85}
									/>
									<text
										x={pillX + pillW / 2}
										y={pillY + 11}
										textAnchor="middle"
										fill={pal.pillText}
										fontSize={8.2}
										fontWeight={600}
									>
										{pillText}
									</text>

									<text
										x={card.x + 9}
										y={titleStartY}
										fill="#111827"
										fontSize={10.2}
										fontWeight={700}
									>
										{card.titleLines.map((line, lineIdx) => (
											<tspan
												key={`t-${card.stageNumber}-${lineIdx}`}
												x={card.x + 9}
												dy={lineIdx === 0 ? 0 : 11.5}
											>
												{line}
											</tspan>
										))}
									</text>

									<text
										x={card.x + 9}
										y={timingY}
										fill="#4b5563"
										fontSize={8.8}
									>
										{card.timingText}
									</text>

									<line
										x1={card.x + 8}
										y1={dividerY}
										x2={card.x + card.width - 8}
										y2={dividerY}
										stroke="#d1d5db"
										strokeWidth={0.75}
									/>

									<text
										x={card.x + card.width - 9}
										y={amountY}
										textAnchor="end"
										fill="#111827"
										fontSize={10.5}
										fontWeight={700}
										fontFamily="var(--font-mono, ui-monospace, monospace)"
									>
										{card.amountText}
									</text>
								</g>
							</g>
						);
					})}
				</g>
			</svg>
		</section>
	);
};
