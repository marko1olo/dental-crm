import React, { useMemo } from "react";
import {
	CURATOR_STAGE_DEFINITIONS,
	type CuratorConversionMetrics,
	type CuratorFunnelStage,
} from "@dental/shared";
import { DenteButton } from "../ui";
import {
	DenteChartCard,
	DenteFunnelChart,
	type ChartDataRow,
	type DenteChartTableColumn,
	type FunnelStageItem,
} from "../ui/charts";

const FUNNEL_TABLE_COLUMNS: readonly DenteChartTableColumn[] = [
	{ key: "label", header: "Этап", format: "text", align: "left" },
	{ key: "count", header: "Планов", format: "number", align: "right" },
	{ key: "amountKopecks", header: "Сумма", format: "kopecks", align: "right" },
];

export interface CuratorConversionFunnelProps {
	readonly metrics: CuratorConversionMetrics;
	readonly selectedStage?: CuratorFunnelStage | "all" | undefined;
	readonly onSelectStage?: ((stage: CuratorFunnelStage | "all") => void) | undefined;
	readonly className?: string | undefined;
}

export function mapCuratorMetricsToFunnelStages(
	metrics: CuratorConversionMetrics,
): FunnelStageItem[] {
	return metrics.stagesBreakdown.map((stageItem, idx) => {
		const def = CURATOR_STAGE_DEFINITIONS.find((d) => d.stage === stageItem.stage);
		return {
			key: stageItem.stage,
			label: def?.shortTitle ?? stageItem.title,
			count: stageItem.count,
			amountKopecks: stageItem.totalKopecks,
			fromEntryPct: stageItem.conversionFromTopPercent,
			stepConversionPct: idx === 0 ? null : stageItem.conversionFromPreviousPercent,
			dropOffCount: stageItem.dropOffCount,
		};
	});
}

export const CuratorConversionFunnel: React.FC<CuratorConversionFunnelProps> = ({
	metrics,
	selectedStage = "all",
	onSelectStage,
	className = "",
}) => {
	const funnelStages = useMemo(() => mapCuratorMetricsToFunnelStages(metrics), [metrics]);
	const funnelTableRows = useMemo<readonly ChartDataRow[]>(
		() =>
			funnelStages.map((stage) => ({
				label: stage.label,
				count: stage.count,
				amountKopecks:
					typeof stage.amountKopecks === "bigint"
						? Number(stage.amountKopecks)
						: (stage.amountKopecks ?? 0),
			})),
		[funnelStages],
	);
	const totalPlans = metrics.totalPlansCount;

	return (
		<div data-testid="curator-conversion-funnel" className={className}>
			<DenteChartCard
				title="Воронка конверсии куратора"
				subtitle={`Сквозная конверсия: ${metrics.overallConversionPercent.toFixed(1)}% · Нажмите на этап для фильтрации очереди`}
				primaryMetricKopecks={metrics.totalPlansSumKopecks}
				dataTableColumns={FUNNEL_TABLE_COLUMNS}
				dataTableRows={funnelTableRows}
				csvExport={{
					filename: "DENTE_Curator_Funnel.csv",
				}}
				headerRightSlot={
					selectedStage !== "all" ? (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => onSelectStage?.("all")}
							clinicalAutonomy
						>
							Сбросить фильтр
						</DenteButton>
					) : undefined
				}
				isEmpty={funnelStages.length === 0 || totalPlans === 0}
				emptyState={{
					title: "Воронка куратора пока пуста",
					description: "После назначения планов лечения пациентам здесь отобразится конверсия по этапам.",
				}}
				heightDesktopPx={220}
				heightMobilePx={180}
			>
				<DenteFunnelChart
					stages={funnelStages}
					activeStageKey={selectedStage === "all" ? null : selectedStage}
					onStageSelect={(stage) => {
						const matched = CURATOR_STAGE_DEFINITIONS.find((d) => d.stage === stage.key);
						if (!matched) return;
						onSelectStage?.(selectedStage === matched.stage ? "all" : matched.stage);
					}}
					ariaLabel="Воронка конверсии куратора"
				/>
			</DenteChartCard>
		</div>
	);
};
