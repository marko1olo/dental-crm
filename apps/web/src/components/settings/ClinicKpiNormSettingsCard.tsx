import React, { useMemo } from "react";
import { BarChart3 } from "lucide-react";
import {
	isClinicKpiTargetPresetKey,
	resolveClinicKpiTargetCorridor,
	type ClinicKpiCorridorTuple,
	type ClinicKpiTargetPresetKey,
} from "@dental/shared/settings";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useSafeClinicQueryClient,
} from "../../lib/query/index.js";
import { DenteSegmented, type DenteSegmentedOption } from "../ui/index.js";
import {
	isChairBarUnderCorridor,
	navigateToScheduleFreeSlots,
} from "../analytics/chairScheduleDrilldown.js";
import {
	DenteBarChart,
	DenteChartCard,
	DenteHeatmapGrid,
	type HeatmapCellDatum,
} from "../ui/charts/index.js";

export interface ClinicKpiNormSettingsCardProps {
	readonly effectivePresetValue?: unknown;
	readonly onChangePresetSetting?: ((value: Record<ClinicKpiTargetPresetKey, ClinicKpiCorridorTuple>) => void) | undefined;
}

type KpiCorridorOption = "standard" | "intensive";

const KPI_CORRIDOR_OPTIONS: readonly DenteSegmentedOption<KpiCorridorOption>[] = [
	{ value: "standard", label: "Норма 65–85%", testId: "kpi-corridor-standard" },
	{ value: "intensive", label: "Норма 70–90%", testId: "kpi-corridor-intensive" },
];

const PREVIEW_CHAIR_OCCUPANCY = [
	{ name: "Кр. 1", pct: 78 },
	{ name: "Кр. 2", pct: 84 },
	{ name: "Кр. 3", pct: 69 },
	{ name: "Кр. 4", pct: 58 },
	{ name: "Кр. 5", pct: 91 },
];

const PREVIEW_HEATMAP_CELLS: readonly HeatmapCellDatum[] = [
	{ dayIndex: 0, hour: 9, valuePct: 54, occupiedCount: 2, capacityCount: 4 },
	{ dayIndex: 0, hour: 10, valuePct: 75, occupiedCount: 3, capacityCount: 4 },
	{ dayIndex: 0, hour: 11, valuePct: 82, occupiedCount: 3, capacityCount: 4 },
	{ dayIndex: 0, hour: 12, valuePct: 68, occupiedCount: 3, capacityCount: 4 },
	{ dayIndex: 1, hour: 9, valuePct: 72, occupiedCount: 3, capacityCount: 4 },
	{ dayIndex: 1, hour: 10, valuePct: 84, occupiedCount: 3, capacityCount: 4 },
	{ dayIndex: 1, hour: 11, valuePct: 92, occupiedCount: 4, capacityCount: 4 },
	{ dayIndex: 1, hour: 12, valuePct: 79, occupiedCount: 3, capacityCount: 4 },
	{ dayIndex: 2, hour: 9, valuePct: 65, occupiedCount: 3, capacityCount: 4 },
	{ dayIndex: 2, hour: 10, valuePct: 78, occupiedCount: 3, capacityCount: 4 },
	{ dayIndex: 2, hour: 11, valuePct: 85, occupiedCount: 3, capacityCount: 4 },
	{ dayIndex: 2, hour: 12, valuePct: 61, occupiedCount: 2, capacityCount: 4 },
];

function isPlainObj(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Clinic-wide KPI target corridor card inside `Settings -> Finance -> Reporting`.
 * Persists `clinic.kpi.target_norm_presets` via SettingsV2 and previews the shared
 * corridor across chair occupancy, rebooking, plan execution, and heatmap charts.
 */
export const ClinicKpiNormSettingsCard: React.FC<ClinicKpiNormSettingsCardProps> = ({
	effectivePresetValue,
	onChangePresetSetting,
}) => {
	const queryClient = useSafeClinicQueryClient();
	const orgId = resolveActiveClinicQueryOrgId();

	const overrides = useMemo(
		() =>
			isPlainObj(effectivePresetValue)
				? { "clinic.kpi.target_norm_presets": effectivePresetValue }
				: undefined,
		[effectivePresetValue],
	);

	const activeCorridor = useMemo(
		() => resolveClinicKpiTargetCorridor("chair_occupancy", overrides),
		[overrides],
	);

	const activeOption: KpiCorridorOption =
		activeCorridor.minPct === 70 && activeCorridor.maxPct === 90
			? "intensive"
			: "standard";

	const handleCorridorChange = (nextMode: KpiCorridorOption) => {
		const tuple: ClinicKpiCorridorTuple =
			nextMode === "intensive" ? [70, 90] : [65, 85];
		const nextBundle: Record<ClinicKpiTargetPresetKey, ClinicKpiCorridorTuple> = {
			chair_occupancy: tuple,
			rebooking: tuple,
			plan_execution: tuple,
		};

		queryClient.setQueryData(
			clinicQueryKeys.settings.resolved(orgId),
			(prev: unknown) => {
				const prevRecord = isPlainObj(prev) ? prev : {};
				const prevValues = isPlainObj(prevRecord.values)
					? prevRecord.values
					: prevRecord;
				const updatedMap: Record<string, unknown> = {
					...prevValues,
					"clinic.kpi.target_norm_presets": nextBundle,
				};
				for (const key of Object.keys(updatedMap)) {
					if (isClinicKpiTargetPresetKey(key)) {
						updatedMap[key] = tuple;
					}
				}
				return isPlainObj(prevRecord.values)
					? { ...prevRecord, values: updatedMap }
					: { values: updatedMap };
			},
		);

		onChangePresetSetting?.(nextBundle);
	};

	return (
		<section className="space-y-2 md:space-y-4 min-w-0 w-full max-w-full" data-testid="clinic-kpi-norm-settings-card">
			<div className="flex flex-wrap items-center justify-between gap-2 pb-0.5">
				<div className="flex items-start gap-2.5 min-w-0">
					<div className="p-2 rounded-lg bg-[var(--paper-soft)] text-[var(--primary-text)] border border-[var(--line)] shrink-0">
						<BarChart3 className="w-5 h-5" aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<h3 className="text-base font-semibold text-[var(--ink)]">
							Целевая норма клиники
						</h3>
						<p className="hidden sm:block text-xs text-[var(--ink-muted)] mt-0.5">
							Единый коридор нормы для кресел, повторной записи и планов лечения
						</p>
					</div>
				</div>

				<DenteSegmented
					value={activeOption}
					onChange={handleCorridorChange}
					options={KPI_CORRIDOR_OPTIONS}
					size="sm"
					ariaLabel="Выбор пресета целевой нормы клиники"
				/>
			</div>

			<div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 md:gap-4 min-w-0">
				<DenteChartCard
					title="Загрузка кресел"
					subtitle="По кабинетам клиники, %"
					heightMobilePx={96}
					heightDesktopPx={180}
				>
					<DenteBarChart
						data={PREVIEW_CHAIR_OCCUPANCY}
						xKey="name"
						valueMode="percent"
						targetPreset="chair_occupancy"
						kpiOverrides={overrides}
						disableAnimation
						height={114}
						isBarClickable={(row) =>
							isChairBarUnderCorridor(row, "pct", activeCorridor.minPct)
						}
						underCorridorTooltipHint="Нажмите, чтобы открыть свободные окна"
						onBarClick={(row) => {
							if (!isChairBarUnderCorridor(row, "pct", activeCorridor.minPct)) {
								return;
							}
							navigateToScheduleFreeSlots({
								chairId: typeof row.chairId === "string" ? row.chairId : null,
								chairName: typeof row.name === "string" ? row.name : null,
							});
						}}
						series={[{ dataKey: "pct", label: "Загрузка" }]}
					/>
				</DenteChartCard>

				<DenteChartCard
					title="Тепловая карта загрузки"
					subtitle="По часам смены, %"
					heightMobilePx={96}
					heightDesktopPx={180}
				>
					<DenteHeatmapGrid
						mode="occupancy"
						targetPreset="chair_occupancy"
						kpiOverrides={overrides}
						cells={PREVIEW_HEATMAP_CELLS}
						hours={[9, 10, 11, 12]}
						dayLabels={["Пн", "Вт", "Ср"]}
					/>
				</DenteChartCard>
			</div>
		</section>
	);
};

ClinicKpiNormSettingsCard.displayName = "ClinicKpiNormSettingsCard";
