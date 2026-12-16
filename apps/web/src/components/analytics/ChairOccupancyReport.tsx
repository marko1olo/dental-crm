/**
 * apps/web/src/components/analytics/ChairOccupancyReport.tsx
 *
 * Отчёт загрузки кресел клиники (SSOT, F9-B):
 * - <DenteHeatmapGrid> (7×12) с переключателем «Загрузка кресел | Неявки» (подключён парсер NoShowHeatmapData);
 * - Сравнительный бар загрузки кресел с целевой зоной 65–85% (<DenteBarChart>);
 * - <DenteVirtualTable> с мобильными карточками.
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Armchair, Printer, RefreshCw } from "lucide-react";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { parseJsonEnvelope, isPlainRecord } from "../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import type { NoShowHeatmapData } from "../../pages/analyticsDoctorMetricTypes";
import {
	mapNoShowHeatmapToGridCells,
	parseNoShowHeatmapData,
} from "../../pages/analyticsDoctorPayloadParser";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteSegmented,
	DenteVirtualTable,
	type DenteSegmentedOption,
	type DenteVirtualColumn,
} from "../ui";
import {
	DenteBarChart,
	DenteChartCard,
	DenteHeatmapGrid,
	useClinicKpiTargetCorridor,
	type ChartDataRow,
	type HeatmapCellDatum,
} from "../ui/charts";
import {
	isChairBarUnderCorridor,
	navigateToScheduleFreeSlots,
} from "./chairScheduleDrilldown";
import "./styles/analyticsStudio.css";

export interface ChairLoadApiRow {
	readonly chairId: string | null;
	readonly chairName?: string | null;
	readonly appointments?: number | null;
	readonly bookedMinutes?: number | null;
	readonly utilization?: number | null;
}

export interface ChairLoadItem {
	readonly chairId: string | null;
	readonly chairName: string;
	readonly appointments: number;
	readonly bookedMinutes: number;
	readonly utilization: number | null;
	readonly plannedHours: number;
	readonly workedHours: number;
	readonly freeHours: number;
	readonly utilizationPercent: number;
	readonly status: "low" | "optimal" | "high";
}

export interface ChairLoadBasis {
	readonly workingDays: number;
	readonly minutesPerDay: number;
	readonly totalMinutesPerChair: number;
	readonly note: string;
}

export interface ChairOccupancyReportProps {
	readonly period?: string;
	readonly onPeriodChange?: (period: string) => void;
	readonly onPrint?: () => void;
}

type OccupancyPeriod = "day" | "week" | "month" | "quarter" | "year";
type HeatmapViewMode = "occupancy" | "noshow";

export interface AppointmentHeatmapInput {
	readonly startsAt?: string | Date | null | undefined;
	readonly endsAt?: string | Date | null | undefined;
	readonly status?: string | null | undefined;
	readonly chairId?: string | null | undefined;
}

const PERIOD_OPTIONS: readonly DenteSegmentedOption<OccupancyPeriod>[] = [
	{ value: "day", label: "Сегодня" },
	{ value: "week", label: "Неделя" },
	{ value: "month", label: "Месяц" },
	{ value: "quarter", label: "Квартал" },
	{ value: "year", label: "Год" },
];

const HEATMAP_MODE_OPTIONS: readonly DenteSegmentedOption<HeatmapViewMode>[] = [
	{ value: "occupancy", label: "Загрузка кресел" },
	{ value: "noshow", label: "Неявки" },
];

const HEATMAP_HOURS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20] as const;

function isOccupancyPeriod(value: string): value is OccupancyPeriod {
	return value === "day" || value === "week" || value === "month" || value === "quarter" || value === "year";
}

function parseChairBasis(raw: unknown): ChairLoadBasis | null {
	// [S31 P3-4] Честный знаменатель: при отсутствии/битой базе плановых часов — null вместо выдуманных 24 смен × 12 ч
	if (!isPlainRecord(raw)) {
		return null;
	}
	const workingDays = typeof raw.workingDays === "number" ? raw.workingDays : null;
	const minutesPerDay = typeof raw.minutesPerDay === "number" ? raw.minutesPerDay : null;
	const totalMinutesPerChair = typeof raw.totalMinutesPerChair === "number" ? raw.totalMinutesPerChair : null;
	if (workingDays === null || minutesPerDay === null || totalMinutesPerChair === null) {
		return null;
	}
	return {
		workingDays,
		minutesPerDay,
		totalMinutesPerChair,
		note: typeof raw.note === "string" ? raw.note : "",
	};
}

function parseChairRows(raw: unknown): ChairLoadApiRow[] {
	if (!Array.isArray(raw)) return [];
	return raw.flatMap((entry) => {
		if (!isPlainRecord(entry)) return [];
		return [
			{
				chairId: typeof entry.chairId === "string" ? entry.chairId : null,
				chairName: typeof entry.chairName === "string" ? entry.chairName : null,
				appointments: typeof entry.appointments === "number" ? entry.appointments : null,
				bookedMinutes: typeof entry.bookedMinutes === "number" ? entry.bookedMinutes : null,
				utilization: typeof entry.utilization === "number" ? entry.utilization : null,
			},
		];
	});
}

function resolvePeriodStartMs(period: OccupancyPeriod, nowMs: number): number {
	const dt = new Date(nowMs);
	if (period === "day") {
		return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
	}
	if (period === "week") return nowMs - 7 * 24 * 60 * 60 * 1000;
	if (period === "month") return nowMs - 30 * 24 * 60 * 60 * 1000;
	if (period === "quarter") return nowMs - 90 * 24 * 60 * 60 * 1000;
	return nowMs - 365 * 24 * 60 * 60 * 1000;
}

/**
 * Pure builder for 7x12 hourly occupancy cells from real clinic appointments.
 * Returns empty array if no appointments match the period (zero fake data).
 */
export function buildChairOccupancyHeatmapCells(
	appointments: readonly AppointmentHeatmapInput[],
	chairsCount: number,
	period: OccupancyPeriod,
	nowMs = Date.now(),
): HeatmapCellDatum[] {
	const safeChairs = Math.max(1, chairsCount);
	const startMs = resolvePeriodStartMs(period, nowMs);
	const slotMinutesMap = new Map<string, number>();
	const slotActiveCountMap = new Map<string, number>();
	const observedDaysByWeekday = new Map<number, Set<string>>();
	let matchedAppointments = 0;

	for (const appt of appointments) {
		const status = (appt.status ?? "").toLowerCase();
		if (status === "cancelled" || status === "no_show") continue;
		if (!appt.startsAt) continue;

		const start = new Date(appt.startsAt);
		if (Number.isNaN(start.getTime())) continue;
		const ms = start.getTime();
		if (ms < startMs || ms > nowMs) continue;

		const end = appt.endsAt ? new Date(appt.endsAt) : new Date(ms + 60 * 60 * 1000);
		const durationMin = Math.max(
			15,
			Math.min(240, Math.round((end.getTime() - ms) / 60000) || 60),
		);
		const jsDay = start.getDay();
		const dayIndex = jsDay === 0 ? 6 : jsDay - 1;
		const dateKey = `${start.getFullYear()}-${start.getMonth() + 1}-${start.getDate()}`;
		const daySet = observedDaysByWeekday.get(dayIndex) ?? new Set<string>();
		daySet.add(dateKey);
		observedDaysByWeekday.set(dayIndex, daySet);

		const startHour = start.getHours();
		if (startHour < 9 || startHour > 20) continue;

		matchedAppointments += 1;
		const key = `${dayIndex}:${startHour}`;
		slotMinutesMap.set(key, (slotMinutesMap.get(key) ?? 0) + Math.min(60, durationMin));
		slotActiveCountMap.set(key, (slotActiveCountMap.get(key) ?? 0) + 1);
	}

	if (matchedAppointments === 0) return [];

	const cells: HeatmapCellDatum[] = [];
	for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
		const weekdaySamples = Math.max(1, observedDaysByWeekday.get(dayIndex)?.size ?? 1);
		const capacityMinutes = safeChairs * 60 * weekdaySamples;
		for (const hour of HEATMAP_HOURS) {
			const key = `${dayIndex}:${hour}`;
			const bookedMin = slotMinutesMap.get(key) ?? 0;
			const activeCount = slotActiveCountMap.get(key) ?? 0;
			const valuePct = Math.min(100, Math.round((bookedMin / capacityMinutes) * 100));
			cells.push({
				dayIndex,
				hour,
				valuePct,
				occupiedCount: Math.min(safeChairs, Math.ceil(activeCount / weekdaySamples)),
				capacityCount: safeChairs,
			});
		}
	}
	return cells;
}

export function buildChairComparisonBarData(chairs: readonly ChairLoadItem[]): ChartDataRow[] {
	return chairs.map((chair) => ({
		chairId: chair.chairId ?? "",
		chairName: chair.chairName,
		utilizationPercent: chair.utilizationPercent,
	}));
}

/**
 * [S31 P2-2] Статус кресла строго по настраиваемому коридору нормы (единый источник — настройки KPI).
 */
function resolveChairLoadStatus(
	percent: number,
	minPct: number,
	maxPct: number,
): ChairLoadItem["status"] {
	if (percent < minPct) return "low";
	if (percent > maxPct) return "high";
	return "optimal";
}

function getStatusBadgeMeta(status: ChairLoadItem["status"]): {
	readonly tone: "success" | "warning" | "danger";
	readonly label: string;
} {
	if (status === "optimal") return { tone: "success", label: "Норма" };
	if (status === "high") return { tone: "danger", label: "Перегруз" };
	return { tone: "warning", label: "Резерв" };
}

function resolveBarColorVar(status: ChairLoadItem["status"]): string {
	if (status === "optimal") return "var(--chart-series-1)";
	if (status === "high") return "var(--bad-fg)";
	return "var(--warn-fg)";
}

export const ChairOccupancyReport: React.FC<ChairOccupancyReportProps> = ({
	period = "month",
	onPeriodChange,
	onPrint,
}) => {
	const appLogic = useOptionalAppLogicContext();
	const [activePeriod, setActivePeriod] = useState<OccupancyPeriod>(
		isOccupancyPeriod(period) ? period : "month",
	);
	const [heatmapMode, setHeatmapMode] = useState<HeatmapViewMode>("occupancy");
	const [loading, setLoading] = useState<boolean>(true);
	const [chairs, setChairs] = useState<ChairLoadItem[]>([]);
	const [basis, setBasis] = useState<ChairLoadBasis | null>(null);
	const [noShowHeatmap, setNoShowHeatmap] = useState<NoShowHeatmapData | undefined>(undefined);

	// [S31 P2-2] Единый источник нормы загрузки — настраиваемый коридор из настроек KPI (объявлен выше fetchChairs: статус строк считается по нему)
	const targetCorridor = useClinicKpiTargetCorridor({
		targetPreset: "chair_occupancy",
	});
	const corridorMinPct = targetCorridor.corridor?.minPct ?? 65;
	const corridorMaxPct = targetCorridor.corridor?.maxPct ?? 85;
	const corridorSpanLabel = `${corridorMinPct}–${corridorMaxPct}%`;

	useEffect(() => {
		if (isOccupancyPeriod(period)) {
			setActivePeriod(period);
		}
	}, [period]);

	const handlePeriodSelect = useCallback(
		(p: OccupancyPeriod) => {
			setActivePeriod(p);
			onPeriodChange?.(p);
		},
		[onPeriodChange],
	);

	const fetchChairs = useCallback(async (p: string) => {
		setLoading(true);
		try {
			const [occRes, kpiRes] = await Promise.allSettled([
				fetch(`/api/v1/manager/reports/chair-occupancy?period=${encodeURIComponent(p)}`, {
					headers: denteClinicalReadHeaders(),
				}),
				fetch(`/api/v1/manager/reports/kpi?period=${encodeURIComponent(p)}`, {
					headers: denteClinicalReadHeaders(),
				}),
			]);

			if (kpiRes.status === "fulfilled" && kpiRes.value.ok) {
				try {
					const kpiPayload = await parseJsonEnvelope(
						kpiRes.value,
						isPlainRecord,
						"Не удалось разобрать теплокарту неявок",
					);
					setNoShowHeatmap(parseNoShowHeatmapData(kpiPayload.noShowHeatmap));
				} catch (kpiParseErr: unknown) {
					clientLogger.warn(
						"Failed to parse KPI noShowHeatmap",
						kpiParseErr,
						{ module: "ChairOccupancyReport" },
					);
				}
			} else if (kpiRes.status === "rejected" || (kpiRes.status === "fulfilled" && !kpiRes.value.ok)) {
				clientLogger.warn(
					"Optional KPI noShowHeatmap request unavailable",
					kpiRes.status === "rejected" ? kpiRes.reason : { status: kpiRes.value.status },
					{ module: "ChairOccupancyReport" },
				);
			}

			if (occRes.status === "fulfilled" && occRes.value.ok) {
				const payload = await parseJsonEnvelope(
					occRes.value,
					isPlainRecord,
					"Не удалось загрузить загрузку кресел",
				);
				const b = parseChairBasis(payload.basis);
				const plannedH = b ? Math.round(b.totalMinutesPerChair / 60) : 0;
				const rawRows = parseChairRows(payload.chairs ?? payload.rows);
				const mappedRows: ChairLoadItem[] = rawRows.map((r) => {
					const workedH = Math.round(((r.bookedMinutes || 0) / 60) * 10) / 10;
					const uPercent = typeof r.utilization === "number" ? Math.round(r.utilization * 100) : 0;
					const freeH = Math.max(0, Math.round((plannedH - workedH) * 10) / 10);
					return {
						chairId: r.chairId,
						chairName: r.chairName || "Стоматологическое кресло",
						appointments: Number(r.appointments || 0),
						bookedMinutes: Number(r.bookedMinutes || 0),
						utilization: r.utilization ?? null,
						plannedHours: plannedH,
						workedHours: workedH,
						freeHours: freeH,
						utilizationPercent: uPercent,
						status: resolveChairLoadStatus(uPercent, corridorMinPct, corridorMaxPct),
					};
				});

				setChairs(mappedRows);
				setBasis(b);
				setLoading(false);
				return;
			}

			clientLogger.warn(
				"Failed to fetch chair utilization from API",
				occRes.status === "fulfilled" ? { status: occRes.value.status, period: p } : occRes.reason,
				{ module: "ChairOccupancyReport" },
			);
			showToast("Не удалось загрузить загрузку кресел", "error");
		} catch (err: unknown) {
			clientLogger.warn(
				"Failed to fetch chair utilization from API",
				err,
				{ module: "ChairOccupancyReport" },
			);
			showToast("Не удалось загрузить загрузку кресел", "error");
		}

		// [S31 P1-3] Честный empty-стейт в любом режиме — никаких витринных кресел и теплокарт при сбое API
		setChairs([]);
		setBasis(null);
		setNoShowHeatmap(undefined);
		setLoading(false);
	}, [corridorMaxPct, corridorMinPct]);

	useEffect(() => {
		void fetchChairs(activePeriod);
	}, [activePeriod, fetchChairs]);

	const effectiveChairs = useMemo<ChairLoadItem[]>(
		() =>
			chairs.map((chair) => ({
				...chair,
				status:
					chair.utilizationPercent < corridorMinPct
						? "low"
						: chair.utilizationPercent > corridorMaxPct
							? "high"
							: "optimal",
			})),
		[chairs, corridorMinPct, corridorMaxPct],
	);

	const totalPlanned = effectiveChairs.reduce((sum, c) => sum + c.plannedHours, 0);
	const totalWorked = effectiveChairs.reduce((sum, c) => sum + c.workedHours, 0);
	const totalFree = Math.max(0, Math.round((totalPlanned - totalWorked) * 10) / 10);
	const clinicAvgUtilization =
		totalPlanned > 0 ? Math.round((totalWorked / totalPlanned) * 100) : 0;
	const clinicStatus: "low" | "optimal" | "high" =
		clinicAvgUtilization < corridorMinPct
			? "low"
			: clinicAvgUtilization > corridorMaxPct
				? "high"
				: "optimal";
	const clinicStatusMeta = getStatusBadgeMeta(clinicStatus);

	const appointmentsSource = useMemo<readonly AppointmentHeatmapInput[]>(() => {
		const list = appLogic?.dashboard?.appointments;
		return Array.isArray(list) ? list : [];
	}, [appLogic?.dashboard?.appointments]);

	const chairsCountForGrid = Math.max(1, chairs.length);

	const occupancyCells = useMemo(
		() =>
			// [S31 P1-3] Только живые приёмы из расписания; пусто — честный empty-стейт без витринной синтетики
			buildChairOccupancyHeatmapCells(appointmentsSource, chairsCountForGrid, activePeriod),
		[activePeriod, appointmentsSource, chairsCountForGrid],
	);

	const noShowCells = useMemo(
		() => mapNoShowHeatmapToGridCells(noShowHeatmap, chairsCountForGrid),
		[chairsCountForGrid, noShowHeatmap],
	);

	const activeHeatmapCells = heatmapMode === "occupancy" ? occupancyCells : noShowCells;
	const isHeatmapEmpty =
		!loading &&
		(heatmapMode === "occupancy"
			? occupancyCells.length === 0
			: noShowCells.length === 0 ||
				((noShowHeatmap?.totalCancelled ?? 0) === 0 && (noShowHeatmap?.totalNoShow ?? 0) === 0));

	const comparisonBarData = useMemo(() => buildChairComparisonBarData(chairs), [chairs]);

	const columns = useMemo<readonly DenteVirtualColumn<ChairLoadItem>[]>(
		() => [
			{
				key: "chair",
				header: "Кресло клиники",
				render: (chair) => (
					<div className="flex items-center gap-2 font-semibold text-[var(--ink)]">
						<Armchair className="w-4 h-4 text-[var(--primary)] shrink-0" strokeWidth={1.75} />
						<span>{chair.chairName}</span>
					</div>
				),
			},
			{
				key: "planned",
				header: "План",
				align: "right",
				render: (chair) => (
					<span className="tabular-nums text-[var(--ink-muted)]">{chair.plannedHours} ч.</span>
				),
			},
			{
				key: "worked",
				header: "Факт",
				align: "right",
				render: (chair) => (
					<span className="tabular-nums font-medium">{chair.workedHours} ч.</span>
				),
			},
			{
				key: "free",
				header: "Свободно",
				align: "right",
				render: (chair) => (
					<span className="tabular-nums text-[var(--warn-fg)]">{chair.freeHours} ч.</span>
				),
			},
			{
				key: "utilization",
				header: "Загрузка",
				align: "right",
				render: (chair) => (
					<span className="tabular-nums font-bold text-[var(--ink)]">
						{chair.utilizationPercent}%
					</span>
				),
			},
			{
				key: "status",
				header: `Статус нормы (${corridorSpanLabel})`,
				render: (chair) => {
					const meta = getStatusBadgeMeta(chair.status);
					return (
						<DenteBadge tone={meta.tone} dot>
							{meta.label}
						</DenteBadge>
					);
				},
			},
			{
				key: "bar",
				header: `Шкала нормы ${corridorSpanLabel}`,
				widthClass: "w-40",
				render: (chair) => (
					<div className="relative w-full bg-[var(--line)] h-2.5 rounded-full overflow-hidden">
						<div
							aria-hidden="true"
							className="absolute inset-y-0 bg-[var(--ok-bg)]/70 border-x border-[var(--ok-fg)]/40"
							style={{
								left: `${corridorMinPct}%`,
								width: `${Math.max(1, corridorMaxPct - corridorMinPct)}%`,
							}}
						/>
						<div
							className="relative h-full transition-all duration-300 rounded-full"
							style={{
								width: `${Math.min(100, chair.utilizationPercent)}%`,
								backgroundColor: resolveBarColorVar(chair.status),
							}}
						/>
					</div>
				),
			},
		],
		[corridorMinPct, corridorMaxPct, corridorSpanLabel],
	);

	return (
		<div className="space-y-6" data-testid="chair-occupancy-report">
			<div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 p-2 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
				<DenteSegmented
					options={PERIOD_OPTIONS}
					value={activePeriod}
					onChange={handlePeriodSelect}
					size="sm"
					ariaLabel="Период загрузки кресел"
				/>

				<div className="flex items-center justify-end gap-2 shrink-0">
					<DenteButton
						variant="secondary"
						size="sm"
						clinicalAutonomy
						loading={loading}
						leftIcon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
						onClick={() => void fetchChairs(activePeriod)}
						title="Обновить загрузку"
						aria-label="Обновить загрузку"
					/>
					{onPrint ? (
						<DenteButton
							variant="secondary"
							size="sm"
							clinicalAutonomy
							leftIcon={<Printer className="w-3.5 h-3.5" strokeWidth={1.75} />}
							onClick={onPrint}
						>
							Печать отчёта
						</DenteButton>
					) : null}
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
				<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)] mb-1">
						<span>Средняя загрузка клиники</span>
						<DenteBadge tone={clinicStatusMeta.tone}>
							{clinicStatus === "optimal" ? `Норма ${corridorSpanLabel}` : clinicStatusMeta.label}
						</DenteBadge>
					</div>
					<div className="text-xl font-bold text-[var(--ink)] tabular-nums">
						{loading ? "..." : `${clinicAvgUtilization}%`}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						Кресел в работе: {chairs.length}
					</div>
				</div>

				<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
					<div className="text-xs text-[var(--ink-muted)] mb-1">Часов в плане (база)</div>
					<div className="text-xl font-bold text-[var(--ink)] tabular-nums">
						{loading ? "..." : `${totalPlanned} ч.`}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						{basis
							? `${basis.workingDays} смен по ${Math.round(basis.minutesPerDay / 60)} ч.`
							: "База плановых часов не настроена"}
					</div>
				</div>

				<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
					<div className="text-xs text-[var(--ink-muted)] mb-1">Отработано часов</div>
					<div className="text-xl font-bold text-[var(--ink)] tabular-nums">
						{loading ? "..." : `${totalWorked} ч.`}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						Фактическое время приёмов
					</div>
				</div>

				<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
					<div className="text-xs text-[var(--ink-muted)] mb-1">Свободные окна (часы)</div>
					<div className="text-xl font-bold text-[var(--warn-fg)] tabular-nums">
						{loading ? "..." : `${totalFree} ч.`}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						Резерв для дозаписи пациентов
					</div>
				</div>
			</div>

			<div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
				<DenteChartCard
					title="Тепловая карта по дням и часам (7×12)"
					subtitle={
						heatmapMode === "occupancy"
							? "Концентрация занятости кресел по часам (09:00–20:00)"
							: noShowHeatmap?.peakDay && noShowHeatmap.peakHour !== null
								? `Отмен: ${noShowHeatmap.totalCancelled} · Неявок: ${noShowHeatmap.totalNoShow} (пик: ${noShowHeatmap.peakDay}, ${String(noShowHeatmap.peakHour).padStart(2, "0")}:00)`
								: "Отмены и неявки по дням недели и часам"
					}
					headerRightSlot={
						<DenteSegmented
							size="sm"
							ariaLabel="Режим тепловой карты"
							options={HEATMAP_MODE_OPTIONS}
							value={heatmapMode}
							onChange={setHeatmapMode}
						/>
					}
					loading={loading}
					isEmpty={isHeatmapEmpty}
					emptyState={{
						title:
							heatmapMode === "occupancy"
								? "Нет приёмов за выбранный период"
								: "Отмен и неявок за период не зафиксировано",
						description:
							heatmapMode === "occupancy"
								? "Теплокарта заполнится после появления приёмов в расписании."
								: "Все записанные пациенты пришли на приём без отмен.",
					}}
					heightDesktopPx={260}
					heightMobilePx={210}
				>
					<DenteHeatmapGrid
						mode={heatmapMode}
						cells={activeHeatmapCells}
						ariaLabel={
							heatmapMode === "occupancy"
								? "Теплокарта загрузки кресел по дням и часам"
								: "Теплокарта отмен и неявок по дням и часам"
						}
					/>
				</DenteChartCard>

				<DenteChartCard
					title="Сравнение загрузки кресел"
					subtitle={`Фактическая занятость относительно целевой нормы ${corridorSpanLabel}`}
					primaryMetricFormatted={`${clinicAvgUtilization}%`}
					loading={loading}
					isEmpty={!loading && comparisonBarData.length === 0}
					emptyState={{
						title: "Нет данных по креслам за период",
						description: "График сравнения появится после появления смен или записей в креслах.",
					}}
					heightDesktopPx={260}
					heightMobilePx={200}
				>
					<DenteBarChart
						data={comparisonBarData}
						xKey="chairName"
						layout="vertical"
						valueMode="percent"
						targetPreset="chair_occupancy"
						height={Math.max(200, effectiveChairs.length * 46 + 44)}
						isBarClickable={(row) =>
							isChairBarUnderCorridor(row, "utilizationPercent", corridorMinPct)
						}
						underCorridorTooltipHint="Нажмите, чтобы открыть свободные окна"
						onBarClick={(row) => {
							if (!isChairBarUnderCorridor(row, "utilizationPercent", corridorMinPct)) {
								return;
							}
							navigateToScheduleFreeSlots({
								chairId: typeof row.chairId === "string" ? row.chairId : null,
								chairName: typeof row.chairName === "string" ? row.chairName : null,
								clinicTimezone:
									typeof appLogic?.clinicProfileDraft?.timezone === "string"
										? appLogic.clinicProfileDraft.timezone
										: null,
							});
						}}
						series={[
							{
								dataKey: "utilizationPercent",
								label: "Загрузка кресла",
								color: "var(--chart-series-1)",
							},
						]}
					/>
				</DenteChartCard>
			</div>

			<DenteVirtualTable
				rows={effectiveChairs}
				columns={columns}
				getRowKey={(chair, idx) => chair.chairId || `chair-${idx}`}
				rowHeightPx={48}
				containerHeightPx={440}
				ariaLabel="Загрузка кресел клиники"
				emptyState={
					<DenteEmptyState
						icon={<Armchair className="w-10 h-10" strokeWidth={1.5} />}
						title={
							loading
								? "Загрузка данных о креслах..."
								: "Нет данных о загрузке за выбранный период"
						}
						description={
							loading
								? "Получение статистики смен и занятости из расписания"
								: "За выбранный интервал приёмов на креслах не зарегистрировано или смены ещё не начаты"
						}
					/>
				}
				renderMobileCard={(chair) => {
					const meta = getStatusBadgeMeta(chair.status);
					return (
						<div className="space-y-2.5 min-w-0">
							<div className="flex flex-wrap items-start justify-between gap-2">
								<div className="font-semibold text-sm text-[var(--ink)] flex items-start gap-1.5 min-w-0 flex-1">
									<Armchair className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" strokeWidth={1.75} />
									<span className="min-w-0 break-words leading-snug">{chair.chairName}</span>
								</div>
								<div className="flex items-center gap-1.5 shrink-0">
									<DenteBadge tone={meta.tone} dot>
										{meta.label}
									</DenteBadge>
									<DenteBadge tone="neutral">{chair.utilizationPercent}%</DenteBadge>
								</div>
							</div>

							<div className="relative w-full bg-[var(--line)] h-2 rounded-full overflow-hidden">
								<div
									aria-hidden="true"
									className="absolute inset-y-0 bg-[var(--ok-bg)]/70 border-x border-[var(--ok-fg)]/40"
									style={{
										left: `${corridorMinPct}%`,
										width: `${Math.max(1, corridorMaxPct - corridorMinPct)}%`,
									}}
								/>
								<div
									className="relative h-full transition-all duration-300 rounded-full"
									style={{
										width: `${Math.min(100, chair.utilizationPercent)}%`,
										backgroundColor: resolveBarColorVar(chair.status),
									}}
								/>
							</div>

							<div className="grid grid-cols-3 gap-2 pt-1 text-center text-xs">
								<div className="p-1.5 rounded-lg bg-[var(--paper-soft)]">
									<div className="text-[11px] text-[var(--ink-muted)]">План</div>
									<div className="font-semibold text-[var(--ink)] tabular-nums">{chair.plannedHours} ч.</div>
								</div>
								<div className="p-1.5 rounded-lg bg-[var(--paper-soft)]">
									<div className="text-[11px] text-[var(--ink-muted)]">Факт</div>
									<div className="font-semibold text-[var(--ink)] tabular-nums">{chair.workedHours} ч.</div>
								</div>
								<div className="p-1.5 rounded-lg bg-[var(--paper-soft)]">
									<div className="text-[11px] text-[var(--ink-muted)]">Окна</div>
									<div className="font-semibold text-[var(--warn-fg)] tabular-nums">{chair.freeHours} ч.</div>
								</div>
							</div>
						</div>
					);
				}}
			/>

			<div className="text-[11px] text-[var(--ink-muted)] flex items-center gap-2 px-1">
				<span
					aria-hidden="true"
					className="w-2 h-2 rounded-full shrink-0"
					style={{ backgroundColor: "var(--chart-series-1)" }}
				/>
				<span>Оптимальная клиническая загрузка кресел: норма {corridorSpanLabel} от сменного фонда.</span>
			</div>
		</div>
	);
};
