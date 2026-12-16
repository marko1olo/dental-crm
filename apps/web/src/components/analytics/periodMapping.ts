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
import type { ExecutivePeriod } from "@dental/shared";

/** Нижняя граница «Всё время» для from= запросов. */
export const ALL_TIME_FROM_ISO = "1970-01-01";

/** Локальная календарная дата «сегодня» в формате YYYY-MM-DD. */
export function todayIso(): string {
	const now = new Date();
	return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** Диапазон «Всё время» для параметров from/to. */
export interface CustomRange {
	readonly from: string;
	readonly to: string;
}

export function allTimeCustomRange(): CustomRange {
	return { from: ALL_TIME_FROM_ISO, to: todayIso() };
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
