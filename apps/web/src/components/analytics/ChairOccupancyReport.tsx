/**
 * apps/web/src/components/analytics/ChairOccupancyReport.tsx
 *
 * Отчёт загрузки кресел клиники (SSOT, F9-B):
 * - <DenteHeatmapGrid> (7×12) с переключателем «Загрузка кресел | Неявки» (подключён парсер NoShowHeatmapData);
 * - Сравнительный бар загрузки кресел с целевой зоной 65–85% (<DenteBarChart>);
 * - <DenteVirtualTable> с мобильными карточками.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Armchair, CalendarClock, Printer, RefreshCw } from "lucide-react";
import {
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../store/appStore";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { parseJsonEnvelope, isPlainRecord } from "../../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../../lib/demoMode";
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
	DenteProgressBar,
	DenteRingGauge,
	DenteSegmented,
	DenteVirtualTable,
	type DenteSegmentedOption,
	type DenteVirtualColumn,
} from "../ui";
import {
	buildChartSummaryStats,
	DenteBarChart,
	DenteChartCard,
	DenteHeatmapGrid,
	useClinicKpiTargetCorridor,
	type ChartDataRow,
	type DenteChartTableColumn,
	type HeatmapCellDatum,
} from "../ui/charts";
import { getOccupancyStatus } from "./analyticsCatalogData";
import { boundedReportsAllTimeRange, resolveClinicCalendarTimeZone, yesterdayRange } from "./periodMapping";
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
	readonly hidePeriodSelector?: boolean | undefined;
}

type OccupancyPeriod = "day" | "week" | "month" | "quarter" | "year" | "custom";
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
	{ value: "custom", label: "Всё время" },
];

const HEATMAP_MODE_OPTIONS: readonly DenteSegmentedOption<HeatmapViewMode>[] = [
	{ value: "occupancy", label: "Загрузка кресел" },
	{ value: "noshow", label: "Неявки" },
];

const CHAIR_COMPARISON_TABLE_COLUMNS: readonly DenteChartTableColumn[] = [
	{ key: "chairName", header: "Кресло", format: "text", align: "left" },
	{ key: "utilizationPercent", header: "Загрузка", format: "percent", align: "right" },
];

const HEATMAP_HOURS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20] as const;

function isOccupancyPeriod(value: string): value is OccupancyPeriod {
	return (
		value === "day" ||
		value === "week" ||
		value === "month" ||
		value === "quarter" ||
		value === "year" ||
		// R30 MC-7: «Всё время» — честный период, а не тихий месяц
		value === "custom"
	);
}

function parseChairBasis(raw: unknown): ChairLoadBasis {
	if (!isPlainRecord(raw)) {
		return { workingDays: 24, minutesPerDay: 720, totalMinutesPerChair: 17280, note: "" };
	}
	return {
		workingDays: typeof raw.workingDays === "number" ? raw.workingDays : 24,
		minutesPerDay: typeof raw.minutesPerDay === "number" ? raw.minutesPerDay : 720,
		totalMinutesPerChair: typeof raw.totalMinutesPerChair === "number" ? raw.totalMinutesPerChair : 17280,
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

function getZonedDayKey(ms: number, timeZone: string): string {
	const parts = getClinicWallClockParts(ms, timeZone);
	return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function resolvePeriodStartMs(
	period: OccupancyPeriod,
	nowMs: number,
	clinicTimezone?: string | null,
): number {
	if (period === "custom") return 0; // R30 MC-7: «Всё время» — вся история
	if (period === "day") {
		const tz = resolveClinicCalendarTimeZone(clinicTimezone);
		return getClinicDayBoundsUtc(getZonedDayKey(nowMs, tz), tz).startUtc.getTime();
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
	clinicTimezone?: string | null,
): HeatmapCellDatum[] {
	const safeChairs = Math.max(1, chairsCount);
	const tz = resolveClinicCalendarTimeZone(clinicTimezone);
	const startMs = resolvePeriodStartMs(period, nowMs, tz);
	const todayDayKey = period === "day" ? getZonedDayKey(nowMs, tz) : null;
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

		const parts = getClinicWallClockParts(ms, tz);
		const dateKey = `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
		if (todayDayKey && dateKey !== todayDayKey) continue;

		const end = appt.endsAt ? new Date(appt.endsAt) : new Date(ms + 60 * 60 * 1000);
		const durationMin = Math.max(
			15,
			Math.min(240, Math.round((end.getTime() - ms) / 60000) || 60),
		);
		const jsDay = parts.weekday;
		const dayIndex = jsDay === 0 ? 6 : jsDay - 1;
		const daySet = observedDaysByWeekday.get(dayIndex) ?? new Set<string>();
		daySet.add(dateKey);
		observedDaysByWeekday.set(dayIndex, daySet);

		const startHour = parts.hour;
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

function buildDemoOccupancyHeatmapCells(chairsCount: number): HeatmapCellDatum[] {
	const safeChairs = Math.max(1, chairsCount);
	const cells: HeatmapCellDatum[] = [];
	for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
		for (const hour of HEATMAP_HOURS) {
			const isWeekend = dayIndex >= 5;
			const isPeak = hour >= 10 && hour <= 13 || hour >= 16 && hour <= 19;
			const basePct = isWeekend ? (isPeak ? 58 : 35) : isPeak ? 82 : 66;
			const valuePct = Math.min(96, Math.max(18, basePct - ((dayIndex + hour) % 3) * 6));
			cells.push({
				dayIndex,
				hour,
				valuePct,
				occupiedCount: Math.max(1, Math.round((valuePct / 100) * safeChairs)),
				capacityCount: safeChairs,
			});
		}
	}
	return cells;
}

function buildDemoNoShowHeatmap(): NoShowHeatmapData {
	const cells: NoShowHeatmapData["cells"][number][] = [];
	const dayNames = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
	for (let dow = 1; dow <= 7; dow++) {
		for (const hour of HEATMAP_HOURS) {
			const isSpike = (dow === 1 && hour === 9) || (dow === 5 && hour >= 18);
			const noShowCount = isSpike ? 2 : dow === 3 && hour === 14 ? 1 : 0;
			const cancelledCount = dow === 2 && hour === 11 ? 1 : 0;
			cells.push({
				dayOfWeek: dow,
				dayName: dayNames[dow - 1] ?? "Пн",
				hour,
				cancelledCount,
				noShowCount,
				totalLost: cancelledCount + noShowCount,
			});
		}
	}
	return {
		totalCancelled: 1,
		totalNoShow: 5,
		peakDay: "Пятница",
		peakHour: 18,
		cells,
	};
}

function getStatusBadgeMeta(status: ChairLoadItem["status"]): {
	readonly tone: "success" | "warning" | "danger";
	readonly label: string;
} {
	if (status === "optimal") return { tone: "success", label: "Норма" };
	if (status === "high") return { tone: "danger", label: "Перегруз" };
	return { tone: "warning", label: "Резерв" };
}

export const ChairOccupancyReport: React.FC<ChairOccupancyReportProps> = ({
	period = "month",
	onPeriodChange,
	onPrint,
	hidePeriodSelector = false,
}) => {
	const dashboardAppointments = useAppStore((s) => s.dashboard?.appointments);
	const clinicTimezone = useEffectiveClinicTimezone();
	const [activePeriod, setActivePeriod] = useState<OccupancyPeriod>(
		isOccupancyPeriod(period) ? period : "month",
	);
	const [heatmapMode, setHeatmapMode] = useState<HeatmapViewMode>("occupancy");
	const [loading, setLoading] = useState<boolean>(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [chairs, setChairs] = useState<ChairLoadItem[]>([]);
	const [basis, setBasis] = useState<ChairLoadBasis | null>(null);
	const [noShowHeatmap, setNoShowHeatmap] = useState<NoShowHeatmapData | undefined>(undefined);
	const fetchAbortRef = useRef<AbortController | null>(null);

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
		fetchAbortRef.current?.abort();
		const controller = new AbortController();
		fetchAbortRef.current = controller;
		setLoading(true);
		setLoadError(null);
		try {
			// HM-01: boundedReportsAllTimeRange (395 дней) не размывает загрузку кресел на 56 лет
			const range =
				p === "custom"
					? boundedReportsAllTimeRange(clinicTimezone)
					: p === "yesterday"
						? yesterdayRange(clinicTimezone)
						: null;
			const periodQuery = range
				? `from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`
				: `period=${encodeURIComponent(p)}`;
			const [occRes, kpiRes] = await Promise.allSettled([
				fetch(`/api/v1/manager/reports/chair-occupancy?${periodQuery}`, {
					headers: denteClinicalReadHeaders(),
					signal: controller.signal,
				}),
				fetch(`/api/v1/manager/reports/kpi?${periodQuery}`, {
					headers: denteClinicalReadHeaders(),
					signal: controller.signal,
				}),
			]);

			if (controller.signal.aborted) return;

			if (kpiRes.status === "fulfilled" && kpiRes.value.ok) {
				try {
					const kpiPayload = await parseJsonEnvelope(
						kpiRes.value,
						isPlainRecord,
						"Не удалось разобрать теплокарту неявок",
					);
					if (controller.signal.aborted) return;
					setNoShowHeatmap(parseNoShowHeatmapData(kpiPayload.noShowHeatmap));
				} catch (kpiParseErr: unknown) {
					if (controller.signal.aborted) return;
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
				if (controller.signal.aborted) return;
				const b = parseChairBasis(payload.basis);
				const plannedH = Math.round(b.totalMinutesPerChair / 60);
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
						status: getOccupancyStatus(uPercent),
					};
				});

				setChairs(mappedRows);
				setBasis(b);
				setLoadError(null);
				setLoading(false);
				return;
			}

			clientLogger.warn(
				"Failed to fetch chair utilization from API",
				occRes.status === "fulfilled" ? { status: occRes.value.status, period: p } : occRes.reason,
				{ module: "ChairOccupancyReport" },
			);
			if (!isDemoShowcaseMode()) {
				const statusMsg =
					occRes.status === "fulfilled"
						? `Не удалось загрузить загрузку кресел (HTTP ${occRes.value.status})`
						: "Не удалось загрузить загрузку кресел. Проверьте подключение к серверу.";
				setLoadError(statusMsg);
				showToast("Не удалось загрузить загрузку кресел", "error");
			}
		} catch (err: unknown) {
			if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
				return;
			}
			clientLogger.warn(
				"Failed to fetch chair utilization from API",
				err,
				{ module: "ChairOccupancyReport" },
			);
			if (!isDemoShowcaseMode()) {
				setLoadError(
					err instanceof Error && err.message
						? err.message
						: "Не удалось загрузить загрузку кресел",
				);
				showToast("Не удалось загрузить загрузку кресел", "error");
			}
		}

		if (controller.signal.aborted) return;

		if (isDemoShowcaseMode()) {
			const demoRows: ChairLoadItem[] = [
				{
					chairId: "chair-1",
					chairName: "Кресло 1 (Терапия и эндодонтия)",
					appointments: 54,
					bookedMinutes: 8100,
					utilization: 0.78,
					plannedHours: 173,
					workedHours: 135,
					freeHours: 38,
					utilizationPercent: 78,
					status: "optimal",
				},
				{
					chairId: "chair-2",
					chairName: "Кресло 2 (Ортопедия и хирургия)",
					appointments: 42,
					bookedMinutes: 6720,
					utilization: 0.65,
					plannedHours: 173,
					workedHours: 112,
					freeHours: 61,
					utilizationPercent: 65,
					status: "optimal",
				},
				{
					chairId: "chair-3",
					chairName: "Кресло 3 (Гигиена и профилактика)",
					appointments: 36,
					bookedMinutes: 4680,
					utilization: 0.45,
					plannedHours: 173,
					workedHours: 78,
					freeHours: 95,
					utilizationPercent: 45,
					status: "low",
				},
			];
			setChairs(demoRows);
			setBasis({
				workingDays: 24,
				minutesPerDay: 720,
				totalMinutesPerChair: 10380,
				note: "Знаменатель: 24 рабочих дн. × 12 ч. Отменённые приёмы в занятые часы не входят.",
			});
			setNoShowHeatmap(buildDemoNoShowHeatmap());
		} else {
			setChairs([]);
			setBasis(null);
			setNoShowHeatmap(undefined);
		}
		setLoading(false);
	}, [clinicTimezone]);

	useEffect(() => {
		void fetchChairs(activePeriod);
		return () => {
			fetchAbortRef.current?.abort();
		};
	}, [activePeriod, fetchChairs]);

	const targetCorridor = useClinicKpiTargetCorridor({
		targetPreset: "chair_occupancy",
	});
	const corridorMinPct = targetCorridor.corridor?.minPct ?? 65;
	const corridorMaxPct = targetCorridor.corridor?.maxPct ?? 85;
	const corridorSpanLabel = `${corridorMinPct}–${corridorMaxPct}%`;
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
	const totalWorked =
		Math.round(effectiveChairs.reduce((sum, c) => sum + c.workedHours, 0) * 10) / 10;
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
		return Array.isArray(dashboardAppointments) ? dashboardAppointments : [];
	}, [dashboardAppointments]);

	const chairsCountForGrid = Math.max(1, chairs.length);

	const occupancyCells = useMemo(() => {
		const liveCells = buildChairOccupancyHeatmapCells(
			appointmentsSource,
			chairsCountForGrid,
			activePeriod,
			Date.now(),
			typeof clinicTimezone === "string" ? clinicTimezone : undefined,
		);
		if (liveCells.length > 0) return liveCells;
		return isDemoShowcaseMode() ? buildDemoOccupancyHeatmapCells(chairsCountForGrid) : [];
	}, [activePeriod, appointmentsSource, chairsCountForGrid, clinicTimezone]);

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
	const chairSummaryStats = useMemo(
		() =>
			buildChartSummaryStats({
				values: effectiveChairs.map((c) => c.utilizationPercent),
				valueMode: "percent",
			}),
		[effectiveChairs],
	);

	const columns = useMemo<readonly DenteVirtualColumn<ChairLoadItem>[]>(
		() => [
			{
				key: "chair",
				header: "Кресло клиники",
				render: (chair) => (
					<div className="flex items-center gap-2 font-semibold text-[var(--ink)]">
						<Armchair className="w-4 h-4 text-[var(--primary-text)] shrink-0" strokeWidth={1.75} />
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
					const isUnderNorm = chair.utilizationPercent < corridorMinPct;
					return (
						<div className="flex items-center gap-2">
							<DenteBadge tone={meta.tone} dot>
								{meta.label}
							</DenteBadge>
							{isUnderNorm ? (
								<DenteButton
									variant="secondary"
									size="sm"
									clinicalAutonomy
									leftIcon={<CalendarClock className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
									onClick={() => {
										navigateToScheduleFreeSlots({
											chairId: chair.chairId,
											chairName: chair.chairName,
											clinicTimezone: typeof clinicTimezone === "string" ? clinicTimezone : null,
										});
									}}
									title="Открыть свободные окна в расписании"
								>
									Окна
								</DenteButton>
							) : null}
						</div>
					);
				},
			},
			{
				key: "bar",
				header: `Шкала нормы ${corridorSpanLabel}`,
				widthClass: "w-40",
				render: (chair) => (
					<DenteProgressBar
						valuePct={chair.utilizationPercent}
						targetRange={[corridorMinPct, corridorMaxPct]}
						ariaLabel={`Загрузка ${chair.chairName}`}
					/>
				),
			},
		],
		[clinicTimezone, corridorMinPct, corridorMaxPct, corridorSpanLabel],
	);

	return (
		<div className="space-y-4 sm:space-y-6" data-testid="chair-occupancy-report">
			{!hidePeriodSelector && (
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
			)}

			{loadError && !loading && (
				<div
					className="p-3.5 rounded-xl border border-[var(--danger-line,var(--danger-soft))] bg-[var(--danger-soft)] text-[var(--danger)] flex items-center justify-between gap-3 text-sm"
					role="alert"
					data-testid="chair-occupancy-error-banner"
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertCircle className="w-4 h-4 shrink-0" />
						<span className="truncate">{loadError}</span>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => void fetchChairs(activePeriod)}
						clinicalAutonomy
					>
						Повторить
					</DenteButton>
				</div>
			)}

			<div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
				<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm flex items-center justify-between gap-3">
					<div className="min-w-0 flex-1">
						<div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)] mb-1">
							<span>Средняя загрузка клиники</span>
							{!loadError && (
								<DenteBadge tone={clinicStatusMeta.tone} dot>
									{clinicStatus === "optimal" ? `Норма ${corridorSpanLabel}` : clinicStatusMeta.label}
								</DenteBadge>
							)}
						</div>
						<div className="text-xl font-bold text-[var(--ink)] font-mono tabular-nums">
							{loading || loadError ? "—" : `${clinicAvgUtilization}%`}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
							{loadError ? "Данные не загружены" : `Кресел в работе: ${chairs.length}`}
						</div>
					</div>
					{!loading && !loadError ? (
						<DenteRingGauge
							valuePct={clinicAvgUtilization}
							targetRange={[corridorMinPct, corridorMaxPct]}
							sizePx={56}
							strokeWidth={5}
							ariaLabel="Средняя загрузка кресел клиники"
							testId="chair-occupancy-avg-ring"
						/>
					) : null}
				</div>

				<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
					<div className="text-xs text-[var(--ink-muted)] mb-1">Часов в плане (база)</div>
					<div className="text-xl font-bold text-[var(--ink)] tabular-nums">
						{loading || loadError ? "—" : `${totalPlanned} ч.`}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						{loadError ? "Нет связи с сервером" : `${basis?.workingDays || 0} смен по ${Math.round((basis?.minutesPerDay || 720) / 60)} ч.`}
					</div>
				</div>

				<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
					<div className="text-xs text-[var(--ink-muted)] mb-1">Отработано часов</div>
					<div className="text-xl font-bold text-[var(--ink)] tabular-nums">
						{loading || loadError ? "—" : `${totalWorked} ч.`}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						Фактическое время приёмов
					</div>
				</div>

				<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
					<div className="text-xs text-[var(--ink-muted)] mb-1">Свободные окна (часы)</div>
					<div className="text-xl font-bold text-[var(--warn-fg)] tabular-nums">
						{loading || loadError ? "—" : `${totalFree} ч.`}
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
					summaryStats={chairSummaryStats}
					dataTableColumns={CHAIR_COMPARISON_TABLE_COLUMNS}
					dataTableRows={comparisonBarData}
					csvExport={{
						filename: `DENTE_Chairs_${activePeriod}.csv`,
					}}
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
								clinicTimezone: typeof clinicTimezone === "string" ? clinicTimezone : null,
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
									<Armchair className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" strokeWidth={1.75} />
									<span className="min-w-0 break-words leading-snug">{chair.chairName}</span>
								</div>
								<div className="flex items-center gap-1.5 shrink-0">
									<DenteBadge tone={meta.tone} dot>
										{meta.label}
									</DenteBadge>
									<DenteBadge tone="neutral">{chair.utilizationPercent}%</DenteBadge>
								</div>
							</div>

							<DenteProgressBar
								valuePct={chair.utilizationPercent}
								targetRange={[corridorMinPct, corridorMaxPct]}
								size="sm"
								ariaLabel={`Загрузка ${chair.chairName}`}
							/>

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
							{chair.utilizationPercent < corridorMinPct ? (
								<DenteButton
									variant="secondary"
									size="sm"
									fullWidth
									clinicalAutonomy
									leftIcon={<CalendarClock className="w-4 h-4 text-[var(--primary-text)]" />}
									onClick={() => {
										navigateToScheduleFreeSlots({
											chairId: chair.chairId,
											chairName: chair.chairName,
											clinicTimezone: typeof clinicTimezone === "string" ? clinicTimezone : null,
										});
									}}
								>
									Открыть свободные окна
								</DenteButton>
							) : null}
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
				<span>Оптимальная клиническая загрузка кресел: норма 65–85% от сменного фонда.</span>
			</div>
		</div>
	);
};
