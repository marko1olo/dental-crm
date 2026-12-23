/**
 * apps/web/src/components/analytics/periodMapping.ts
 *
 * Единый маппинг периодов шапки аналитики (DATE_RANGES: today/week/month/quarter/year/all)
 * на канонические периоды бэкенда (executivePeriodSchema: day|yesterday|week|month|quarter|year|custom).
 *
 * R30 MC-7: у бэкенда нет периода "all" (неизвестное значение тихо падает в "month" в
 * resolveExecutiveDateRange). Честный all-time на веб-слое — период "custom" с
 * from=1970-01-01, to=<сегодня>: /api/v1/manager/reports/* и legacy /api/reports/*
 * поддерживают from/to (resolvePeriod отдаёт from/to приоритет над period).
 */

import type { AnalyticsPeriod } from "./analyticsCatalogData.js";
import {
	type ExecutivePeriod,
	formatDateKeyInTimeZone,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { useAppStore } from "../../store/appStore.js";

/** Каноническая IANA таймзона по умолчанию для клиники РФ. */
export const DEFAULT_ANALYTICS_CLINIC_TIMEZONE = "Europe/Moscow";

/** Нижняя граница «Всё время» для /api/v1/manager/reports/* запросов. */
export const ALL_TIME_FROM_ISO = "1970-01-01";

/**
 * Безопасная глубина диапазона для /api/reports/* (серверный лимит MAX_PERIOD_DAYS = 400).
 * 395 календарных дней гарантируют spanDays < 400 даже с учётом 23:59:59.999 и перехода DST.
 */
export const REPORTS_MAX_LOOKBACK_DAYS = 395;

/** Сдвиг календарной даты YYYY-MM-DD на deltaDays без зависимости от локальной TZ браузера. */
export function shiftIsoCalendarDays(isoDate: string, deltaDays: number): string {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
	if (!match) return isoDate;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
	const y = shifted.getUTCFullYear();
	const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
	const d = String(shifted.getUTCDate()).padStart(2, "0");
	return `${y}-${m}-${d}`;
}

/**
 * Определяет действующую IANA-таймзону клиники (явный параметр -> профиль в сторе -> Europe/Moscow).
 * Никогда не полагается на локальную таймзону ОС браузера.
 */
export function resolveClinicCalendarTimeZone(clinicTimezone?: string | null): string {
	const storeState = useAppStore.getState();
	const draftTz = storeState.clinicProfileDraft?.timezone;
	const dashboardTz = storeState.dashboard?.clinicSettings?.profile?.timezone;
	const candidate =
		(typeof clinicTimezone === "string" && clinicTimezone.trim()) ||
		(typeof draftTz === "string" && draftTz.trim()) ||
		(typeof dashboardTz === "string" && dashboardTz.trim()) ||
		DEFAULT_ANALYTICS_CLINIC_TIMEZONE;
	return resolveValidIanaTimeZone(candidate, DEFAULT_ANALYTICS_CLINIC_TIMEZONE);
}

/** Календарная дата «сегодня» в таймзоне клиники в формате YYYY-MM-DD. */
export function todayIso(
	clinicTimezone?: string | null,
	now: Date = new Date(),
): string {
	const tz = resolveClinicCalendarTimeZone(clinicTimezone);
	return formatDateKeyInTimeZone(now, tz);
}

/** Диапазон «Всё время» для параметров from/to. */
export interface CustomRange {
	readonly from: string;
	readonly to: string;
}

export function allTimeCustomRange(
	clinicTimezone?: string | null,
	now: Date = new Date(),
): CustomRange {
	return { from: ALL_TIME_FROM_ISO, to: todayIso(clinicTimezone, now) };
}

/**
 * Максимально широкий валидный диапазон для /api/reports/* (MAX_PERIOD_DAYS = 400).
 * Используется вместо from=1970-01-01 там, где сервер валидирует spanDays <= 400.
 */
export function boundedReportsAllTimeRange(
	clinicTimezone?: string | null,
	now: Date = new Date(),
	maxLookbackDays: number = REPORTS_MAX_LOOKBACK_DAYS,
): CustomRange {
	const to = todayIso(clinicTimezone, now);
	const safeLookback = Math.max(1, Math.min(REPORTS_MAX_LOOKBACK_DAYS, Math.floor(maxLookbackDays)));
	return { from: shiftIsoCalendarDays(to, -safeLookback), to };
}

/** Календарный вчерашний день в таймзоне клиники для /api/reports/* (periodQuerySchema не знает yesterday). */
export function yesterdayRange(
	clinicTimezone?: string | null,
	now: Date = new Date(),
): CustomRange {
	const yest = shiftIsoCalendarDays(todayIso(clinicTimezone, now), -1);
	return { from: yest, to: yest };
}

const DATE_RANGE_TO_PERIOD: Readonly<Record<string, AnalyticsPeriod>> = {
	today: "day",
	yesterday: "yesterday",
	week: "week",
	month: "month",
	quarter: "quarter",
	year: "year",
	all: "custom",
};

/**
 * DATE_RANGES → AnalyticsPeriod (SSOT хук аналитики).
 * Раньше "all" не имел ветки и тихо запрашивал месяц (R30 MC-7).
 */
export function mapDateRangeToAnalyticsPeriod(dateRange: string): AnalyticsPeriod {
	return DATE_RANGE_TO_PERIOD[dateRange] ?? "month";
}

/**
 * DATE_RANGES → ExecutivePeriod (проп period пульта руководителя).
 */
export function mapDateRangeToExecutivePeriod(dateRange: string): ExecutivePeriod {
	return (DATE_RANGE_TO_PERIOD[dateRange] ?? "month") as ExecutivePeriod;
}

/**
 * Обратный маппинг: период бэкенда → значение DATE_RANGES шапки.
 * Раньше не знал all/custom — внутренний селектор ExecutiveDashboard
 * и внешний сегмент-контрол переставали синхронизироваться (R30 MC-7).
 */
export function mapPeriodToDateRange(period: string): string {
	if (period === "custom") return "all";
	if (period === "day") return "today";
	if (period === "yesterday") return "yesterday";
	if (period === "week" || period === "month" || period === "quarter" || period === "year") {
		return period;
	}
	return "month";
}

/** Честный лейбл периода, включая custom = «Всё время». */
export function analyticsPeriodLabel(period: string): string {
	if (period === "custom") return "Всё время";
	if (period === "day") return "Сегодня";
	if (period === "yesterday") return "Вчера";
	if (period === "week") return "Текущая неделя";
	if (period === "month") return "Текущий месяц";
	if (period === "quarter") return "Квартал";
	if (period === "year") return "Текущий год";
	return "Текущий период";
}
