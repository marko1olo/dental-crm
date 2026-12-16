/**
 * apps/web/src/components/analytics/analyticsCatalogData.ts
 *
 * ЕДИНЫЙ SSOT АНАЛИТИКИ КЛИНИКИ, ВЫРУЧКИ И ДАШБОРДА РУКОВОДИТЕЛЯ (Мандат 8n & Мандат 8ap).
 *
 * 3 КЛЮЧЕВЫХ СТОЛПА УПРАВЛЕНЧЕСКОГО КОНТРОЛЯ:
 * 1. Выручка и Касса (Наличные, Безнал, СБП, Аванс; Средний чек; точные целочисленные копейки).
 * 2. Загрузка кресел (% занятости кабинетов, норма 65–85%, часы приёма / доступные часы).
 * 3. Эффективность врачей и Повторная явка (Recall %, средняя длительность визита, выручка).
 *
 * (Мандат 8ap: Реляционная правда из PostgreSQL 18, zero fake simulation).
 */

import { isPlainRecord } from "../../lib/apiResponseHandler.js";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders.js";
import { isDemoShowcaseMode } from "../../lib/demoMode.js";
import {
	escapeCsvCell,
	formatKopecksCompactSpacedRu,
	formatKopecksToRub,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";

function calcSharePercent(numerator: number, denominator: number): number {
	if (denominator <= 0) return 0;
	const shareRatio = numerator / denominator;
	return Math.round(shareRatio * 100);
}

function readNumProp(obj: Record<string, unknown>, key: string): number | undefined {
	const v = obj[key];
	return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function readStrProp(obj: Record<string, unknown>, key: string): string | undefined {
	const v = obj[key];
	return typeof v === "string" && v.length > 0 ? v : undefined;
}

export type AnalyticsPeriod = "day" | "yesterday" | "week" | "month" | "quarter" | "year" | "custom";

export interface AnalyticsPeriodOption {
	readonly key: AnalyticsPeriod;
	readonly label: string;
	readonly shortLabel: string;
}

export const ANALYTICS_PERIOD_OPTIONS: readonly AnalyticsPeriodOption[] = [
	{ key: "day", label: "Сегодня", shortLabel: "День" },
	{ key: "yesterday", label: "Вчера", shortLabel: "Вчера" },
	{ key: "week", label: "Текущая неделя", shortLabel: "Неделя" },
	{ key: "month", label: "Текущий месяц", shortLabel: "Месяц" },
	{ key: "quarter", label: "Квартал", shortLabel: "Квартал" },
	{ key: "year", label: "Текущий год", shortLabel: "Год" },
] as const;

export interface PaymentMethodItem {
	readonly id: "cash" | "card" | "sbp" | "deposit";
	readonly label: string;
	readonly amountKopecks: number;
	readonly percent: number;
	readonly formatted: string;
}

export interface PaymentBreakdownSSOT {
	readonly cashKopecks: number;
	readonly cardDmsKopecks: number;
	readonly sbpKopecks: number;
	readonly depositKopecks: number;
	readonly totalKopecks: number;
	readonly methods: readonly PaymentMethodItem[];
}

export interface ServiceCategoryDistribution {
	readonly category: string;
	readonly count: number;
	readonly revenueKopecks: number;
	readonly sharePercent: number;
	readonly formattedRevenue: string;
}

export interface DoctorPerformanceSSOT {
	readonly id: string;
	readonly name: string;
	readonly specialty: string;
	readonly revenueKopecks: number;
	readonly revenueFormatted: string;
	readonly visitsCount: number;
	readonly chairHours: number;
	readonly averageCheckKopecks: number;
	readonly averageCheckFormatted: string;
	readonly rebookingPercent: number;
}

export interface PatientRecallCohort {
	readonly cohortKey: string;
	readonly cohortLabel: string;
	readonly monthsInactive: number;
	readonly patientsCount: number;
	readonly recallRatePercent: number;
	readonly recommendedService: string;
	readonly messageTemplate: string;
}

export interface ClinicAnalyticsSSOT {
	readonly period: AnalyticsPeriod;
	readonly periodLabel: string;
	readonly revenueKopecks: number;
	readonly revenueFormatted: string;
	readonly averageCheckKopecks: number;
	readonly averageCheckFormatted: string;
	readonly chairOccupancyPercent: number;
	readonly chairOccupancyStatus: "low" | "optimal" | "high";
	readonly occupiedMinutes: number;
	readonly availableMinutes: number;
	readonly totalChairsCount: number;
	readonly rebookingRatePercent: number;
	readonly rebookingStatus: "critical" | "warning" | "healthy";
	readonly totalVisitsCount: number;
	readonly completedVisitsCount: number;
	readonly noShowVisitsCount: number;
	readonly activeDoctorsCount: number;
	readonly paymentBreakdown: PaymentBreakdownSSOT;
	readonly serviceStructure: readonly ServiceCategoryDistribution[];
	readonly doctors: readonly DoctorPerformanceSSOT[];
	readonly recallCohorts: readonly PatientRecallCohort[];
	readonly cohortLtv?: readonly Record<string, unknown>[] | undefined;
	readonly noShowHeatmap?: Record<string, unknown> | undefined;
	readonly isLiveApi: boolean;
	readonly updatedAtIso: string;
	readonly isEmpty?: boolean;
}

/**
 * Каноническое безопасное форматирование рублей из целочисленных копеек (Мандат 8bm, SSOT @dental/shared).
 */
export {
	formatKopecksCompactSpacedRu as formatKopecksToRubles,
	kopecksToRubles,
	formatKopecksToRub,
};

/**
 * Нормализация категории медицинских услуг и направлений на чистый клинический русский язык (Мандат 8x).
 */
export function normalizeServiceCategoryRu(rawCategory?: string | null): string {
	const c = (rawCategory || "").toLowerCase().trim();
	if (!c) return "Процедура";
	if (c.includes("consult") || c.includes("консуль")) return "Консультация";
	if (c.includes("therap") || c.includes("терап")) return "Терапия";
	if (c.includes("surg") || c.includes("хирург")) return "Хирургия";
	if (c.includes("orthoped") || c.includes("ортопед")) return "Ортопедия";
	if (c.includes("orthodont") || c.includes("ортодонт")) return "Ортодонтия";
	if (c.includes("pediatric") || c.includes("детств") || c.includes("детск")) return "Детская";
	if (c.includes("hygiene") || c.includes("гигиен")) return "Гигиена";
	if (c.includes("implant") || c.includes("имплант")) return "Имплантация";
	if (c.includes("periodont") || c.includes("пародонт")) return "Пародонтология";
	if (c.includes("diagnost") || c.includes("диагност")) return "Диагностика";
	return rawCategory || "Процедура";
}

/**
 * Расчет статуса загрузки кресла: норма стоматологической практики 65–85%.
 */
export function getOccupancyStatus(percent: number): "low" | "optimal" | "high" {
	if (percent < 65) return "low";
	if (percent <= 85) return "optimal";
	return "high";
}

/**
 * Расчет статуса повторной явки (Recall): здоровый уровень стоматологии >= 70%.
 */
export function getRebookingStatus(percent: number): "critical" | "warning" | "healthy" {
	if (percent < 50) return "critical";
	if (percent < 70) return "warning";
	return "healthy";
}

/**
 * Генерация персонализированного сообщения WhatsApp для возврата пациента из когорты.
 * Строго First-Principles без псевдонаучного regex-парсинга заметок.
 */
export function generatePatientRecallWhatsAppMessage(
	patientName: string,
	doctorName: string,
	clinicName: string = "Стоматологическая клиника",
	monthsInactive: number = 6,
): string {
	const cleanPatient = patientName.trim() || "Уважаемый пациент";
	const cleanDoctor = doctorName.trim() || "лечащего врача";

	if (monthsInactive <= 3) {
		return `${cleanPatient}, добрый день! Напоминаем о плановом контрольном осмотре у ${cleanDoctor} в клинике «${clinicName}». Проверим состояние реставраций и эмали.`;
	}
	if (monthsInactive <= 6) {
		return `${cleanPatient}, здравствуйте! Прошло 6 месяцев после вашего завершающего лечения в «${clinicName}». Самое время пройти профилактическую гигиену Air-Flow у ${cleanDoctor} для сохранения гарантии.`;
	}
	return `${cleanPatient}, здравствуйте! Прошло более ${monthsInactive} месяцев с вашего последнего визита к ${cleanDoctor} в «${clinicName}». Приглашаем на годовой профосмотр и диагностику для ранней профилактики.`;
}

/**
 * Честное пустое состояние аналитики (Zero Operations / Empty State) без псевдонаучных чисел.
 */
export function createEmptyAnalyticsState(period: AnalyticsPeriod = "month"): ClinicAnalyticsSSOT {
	const periodLabel =
		ANALYTICS_PERIOD_OPTIONS.find((p) => p.key === period)?.label ?? "Текущий период";

	const methods: PaymentMethodItem[] = [
		{ id: "card", label: "Банковские карты", amountKopecks: 0, percent: 0, formatted: "0 ₽" },
		{ id: "sbp", label: "СБП QR-код", amountKopecks: 0, percent: 0, formatted: "0 ₽" },
		{ id: "cash", label: "Наличные (касса)", amountKopecks: 0, percent: 0, formatted: "0 ₽" },
		{ id: "deposit", label: "Аванс / Депозит", amountKopecks: 0, percent: 0, formatted: "0 ₽" },
	];

	return {
		period,
		periodLabel,
		revenueKopecks: 0,
		revenueFormatted: "0 ₽",
		averageCheckKopecks: 0,
		averageCheckFormatted: "0 ₽",
		chairOccupancyPercent: 0,
		chairOccupancyStatus: "low",
		occupiedMinutes: 0,
		availableMinutes: 0,
		totalChairsCount: 0,
		rebookingRatePercent: 0,
		rebookingStatus: "critical",
		totalVisitsCount: 0,
		completedVisitsCount: 0,
		noShowVisitsCount: 0,
		activeDoctorsCount: 0,
		paymentBreakdown: {
			cashKopecks: 0,
			cardDmsKopecks: 0,
			sbpKopecks: 0,
			depositKopecks: 0,
			totalKopecks: 0,
			methods,
		},
		serviceStructure: [],
		doctors: [],
		recallCohorts: [],
		isLiveApi: true,
		updatedAtIso: new Date().toISOString(),
		isEmpty: true,
	};
}

/**
 * Загрузка актуальных данных управленческой аналитики из реального API бэкенда Fastify (PostgreSQL 18).
 */
export async function fetchClinicAnalyticsSSOT(
	period: AnalyticsPeriod = "month",
	signal?: AbortSignal,
	customRange?: { from: string; to: string },
): Promise<ClinicAnalyticsSSOT> {
	try {
		const queryParams = new URLSearchParams();
		queryParams.set("period", period);
		if (customRange?.from) queryParams.set("from", customRange.from);
		if (customRange?.to) queryParams.set("to", customRange.to);

		const requestInit: RequestInit = {
			method: "GET",
			headers: denteClinicalReadHeaders({ Accept: "application/json" }),
			credentials: "same-origin",
		};
		if (signal) {
			requestInit.signal = signal;
		}

		// Запрос к каноническому эндпоинту Fastify
		const res = await fetch(`/api/v1/manager/reports/kpi?${queryParams.toString()}`, requestInit);

		if (!res.ok) {
			if (isDemoShowcaseMode()) {
				return createEmptyAnalyticsState(period);
			}
			throw new Error(`AnalyticsApiError: ${res.status} ${res.statusText}`);
		}

		const json = await res.json();
		const payload = json?.data;
		if (!payload || !payload.kpis || payload.isEmpty) {
			// [ANL-01] При живом ответе API без данных возвращаем честный пустой стейт без синтетики
			return createEmptyAnalyticsState(period);
		}

		const kpis = payload.kpis;
		const totalRevenueKop = Number(kpis.totalRevenueKopecks ?? 0);
		const completedVisits = Number(kpis.totalCompletedVisits ?? 0);
		const totalVisits = Number(kpis.totalAppointments ?? completedVisits);
		const noShows = Number(kpis.noShowVisitsCount ?? 0);
		const avgCheckKop = completedVisits > 0 ? Math.round(totalRevenueKop / completedVisits) : Number(kpis.averageCheckKopecks ?? 0);

		const pb = kpis.paymentBreakdown;
		const cashKop = pb ? (pb.cashKopecks ?? rublesToKopecks(Number(pb.cashRub || 0))) : 0;
		const cardKop = pb ? (pb.cardDmsKopecks ?? rublesToKopecks(Number(pb.cardDmsRub || 0))) : 0;
		const sbpKop = pb ? (pb.sbpKopecks ?? rublesToKopecks(Number(pb.sbpRub || 0))) : 0;
		const depositKop = pb ? (pb.depositKopecks ?? rublesToKopecks(Number(pb.depositRub || 0))) : 0;
		const sumKop = pb?.totalKopecks ?? (cashKop + cardKop + sbpKop + depositKop);

		const methods: PaymentMethodItem[] = [
			{
				id: "card",
				label: "Банковские карты",
				amountKopecks: cardKop,
				percent: calcSharePercent(cardKop, sumKop),
				formatted: formatKopecksCompactSpacedRu(cardKop),
			},
			{
				id: "sbp",
				label: "СБП QR-код",
				amountKopecks: sbpKop,
				percent: calcSharePercent(sbpKop, sumKop),
				formatted: formatKopecksCompactSpacedRu(sbpKop),
			},
			{
				id: "cash",
				label: "Наличные (касса)",
				amountKopecks: cashKop,
				percent: calcSharePercent(cashKop, sumKop),
				formatted: formatKopecksCompactSpacedRu(cashKop),
			},
			{
				id: "deposit",
				label: "Аванс / Депозит",
				amountKopecks: depositKop,
				percent: calcSharePercent(depositKop, sumKop),
				formatted: formatKopecksCompactSpacedRu(depositKop),
			},
		];

		const occPercent = Number(kpis.chairOccupancyRatePercent ?? 0);
		const periodLabel = ANALYTICS_PERIOD_OPTIONS.find((p) => p.key === period)?.label ?? "Текущий период";

		const rawDocs = Array.isArray(payload.topDoctors)
			? payload.topDoctors.filter(isPlainRecord)
			: [];
		const doctors: DoctorPerformanceSSOT[] = rawDocs.map((d, idx: number) => {
			const revKop = readNumProp(d, "revenueKopecks");
			const billedKop = readNumProp(d, "billedKopecks");
			const docKop =
				revKop !== undefined
					? Math.round(revKop)
					: billedKop !== undefined
						? Math.round(billedKop)
						: rublesToKopecks(readNumProp(d, "billedRub") ?? readNumProp(d, "revenueRub") ?? 0);
			const visits = readNumProp(d, "visits") ?? readNumProp(d, "visitsCount") ?? 0;
			const rawAvgKop = readNumProp(d, "averageCheckKopecks");
			const avgKop =
				visits > 0
					? rawAvgKop !== undefined
						? Math.round(rawAvgKop)
						: Math.round(docKop / visits)
					: 0;
			// [ANL-01] Ликвидация симуляции visits * 0.9: расчет строго по реальным часам в кресле из PostgreSQL 18
			const rawChairHours = readNumProp(d, "chairHours");
			const rawWorkedHours = readNumProp(d, "workedHours");
			const rawOccupiedMinutes = readNumProp(d, "occupiedMinutes");
			const chairHours =
				rawChairHours !== undefined
					? Number(rawChairHours.toFixed(1))
					: rawWorkedHours !== undefined
						? Number(rawWorkedHours.toFixed(1))
						: rawOccupiedMinutes !== undefined
							? Number((rawOccupiedMinutes / 60).toFixed(1))
							: 0;

			return {
				id: readStrProp(d, "id") || readStrProp(d, "doctorUserId") || `doc-${idx + 1}`,
				name: readStrProp(d, "name") || readStrProp(d, "fullName") || `Врач ${idx + 1}`,
				specialty: readStrProp(d, "specialty") || "Стоматолог",
				revenueKopecks: docKop,
				revenueFormatted: formatKopecksCompactSpacedRu(docKop),
				visitsCount: visits,
				chairHours,
				averageCheckKopecks: avgKop,
				averageCheckFormatted: formatKopecksCompactSpacedRu(avgKop),
				rebookingPercent: readNumProp(d, "rebookingPercent") ?? 0,
			};
		});

		const rawProcs = Array.isArray(payload.topProcedures)
			? payload.topProcedures.filter(isPlainRecord)
			: [];
		const totalProcCount = rawProcs.reduce((acc: number, p) => acc + (readNumProp(p, "count") ?? 0), 0);
		const groupedProcs = new Map<string, { count: number; revenueKopecks: number }>();
		for (const p of rawProcs) {
			const cat = normalizeServiceCategoryRu(readStrProp(p, "title") || readStrProp(p, "category") || "Процедура");
			const rawRevKop = readNumProp(p, "revenueKopecks");
			const revKop =
				rawRevKop !== undefined
					? Math.round(rawRevKop)
					: rublesToKopecks(readNumProp(p, "revenueRub") ?? 0);
			const count = readNumProp(p, "count") ?? 0;
			const prev = groupedProcs.get(cat);
			if (prev) {
				prev.count += count;
				prev.revenueKopecks += revKop;
			} else {
				groupedProcs.set(cat, { count, revenueKopecks: revKop });
			}
		}
		const serviceStructure: ServiceCategoryDistribution[] = Array.from(groupedProcs.entries()).map(
			([category, agg]) => ({
				category,
				count: agg.count,
				revenueKopecks: agg.revenueKopecks,
				sharePercent: calcSharePercent(agg.count, totalProcCount),
				formattedRevenue: formatKopecksCompactSpacedRu(agg.revenueKopecks),
			}),
		);

		const repeatPct =
			typeof kpis.repeatPatientsPercent === "number"
				? Math.round(Number(kpis.repeatPatientsPercent))
				: Number(kpis.totalPatientsCount ?? 0) > 0 && typeof kpis.repeatPatientsCount === "number"
					? calcSharePercent(Number(kpis.repeatPatientsCount), Number(kpis.totalPatientsCount))
					: typeof kpis.primaryPatientsPercent === "number" && Number(kpis.totalPatientsCount ?? 0) > 0
						? Math.max(0, Math.min(100, Math.round(100 - Number(kpis.primaryPatientsPercent))))
						: 0;
		const isEmpty = Boolean(payload.isEmpty) || (totalRevenueKop === 0 && totalVisits === 0);

		const kpiRecallCohorts: unknown = isPlainRecord(kpis) ? kpis.recallCohorts : undefined;

		return {
			period,
			periodLabel,
			revenueKopecks: totalRevenueKop,
			revenueFormatted: formatKopecksCompactSpacedRu(totalRevenueKop),
			averageCheckKopecks: avgCheckKop,
			averageCheckFormatted: formatKopecksCompactSpacedRu(avgCheckKop),
			chairOccupancyPercent: occPercent,
			chairOccupancyStatus: getOccupancyStatus(occPercent),
			occupiedMinutes: Number(kpis.totalOccupiedMinutes ?? 0),
			availableMinutes: Number(kpis.totalAvailableMinutes ?? 0),
			totalChairsCount: Math.max(1, Number(kpis.totalChairsCount ?? 1)),
			rebookingRatePercent: repeatPct,
			rebookingStatus: getRebookingStatus(repeatPct),
			totalVisitsCount: totalVisits,
			completedVisitsCount: completedVisits,
			noShowVisitsCount: noShows,
			activeDoctorsCount: Math.max(0, Number(kpis.activeDoctorsCount ?? doctors.length)),
			paymentBreakdown: {
				cashKopecks: cashKop,
				cardDmsKopecks: cardKop,
				sbpKopecks: sbpKop,
				depositKopecks: depositKop,
				totalKopecks: sumKop,
				methods,
			},
			serviceStructure,
			doctors,
			recallCohorts:
				Array.isArray(payload.recallCohorts) && payload.recallCohorts.length > 0
					? payload.recallCohorts
					: Array.isArray(kpiRecallCohorts)
						? kpiRecallCohorts
						: [],
			cohortLtv: Array.isArray(payload.cohortLtv) ? payload.cohortLtv : Array.isArray(payload.cohortLtvJson) ? payload.cohortLtvJson : [],
			noShowHeatmap: payload.noShowHeatmap && typeof payload.noShowHeatmap === "object" ? payload.noShowHeatmap : undefined,
			isLiveApi: true,
			updatedAtIso: payload.updatedAtIso || new Date().toISOString(),
			isEmpty,
		};
	} catch (err) {
		if (isDemoShowcaseMode()) {
			return createEmptyAnalyticsState(period);
		}
		throw err;
	}
}

/**
 * Экспорт финансового отчета в формате CSV с UTF-8 BOM для безупречного открытия в Excel.
 */
export function exportAnalyticsToCsv(data: ClinicAnalyticsSSOT, clinicName?: string): void {
	if (typeof window === "undefined" && typeof globalThis.document === "undefined") return;

	const resolvedClinicName = (clinicName || "").trim() || "DENTE CRM";
	// Разделитель «;» — как в остальных CSV-экспортах (analyticsCsvUtils, doctorPayrollExportUtils,
	// leadsFunnelExport): в RU-Excel со стандартным списком-разделителем «;» файл с запятой
	// открывается одним столбцом. SSOT escapeCsvCell умеет оба разделителя.
	const row = (cells: readonly (string | number | undefined | null)[]): string =>
		cells.map((c) => escapeCsvCell(c, { delimiter: ";" })).join(";");

	const lines: string[] = [
		row([`${resolvedClinicName} — Управленческая аналитика и финансовый отчет`]),
		row(["Период:", data.periodLabel]),
		row([
			"Дата выгрузки:",
			`${new Date().toLocaleDateString("ru-RU")} ${new Date().toLocaleTimeString("ru-RU")}`,
		]),
		row(["Выручка кассы (₽):", kopecksToRubles(data.revenueKopecks)]),
		row(["Средний чек (₽):", kopecksToRubles(data.averageCheckKopecks)]),
		row(["Загрузка кресел (%):", data.chairOccupancyPercent]),
		row(["Повторная явка пациентов (%):", data.rebookingRatePercent]),
		row(["Всего визитов:", data.totalVisitsCount]),
		row(["Завершенных приёмов:", data.completedVisitsCount]),
		row(["Неявок (No-Show):", data.noShowVisitsCount]),
		"",
		row(["Структура оплат (касса)"]),
		row(["Способ оплаты", "Сумма (₽)", "Доля (%)"]),
		...data.paymentBreakdown.methods.map((m) =>
			row([m.label, kopecksToRubles(m.amountKopecks), m.percent]),
		),
		"",
		row(["Рейтинг врачей клиники"]),
		row([
			"Врач",
			"Специальность",
			"Выручка (₽)",
			"Приёмов",
			"Часов в кресле",
			"Средний чек (₽)",
			"Повторная запись (%)",
		]),
		...data.doctors.map((d) =>
			row([
				d.name,
				d.specialty,
				kopecksToRubles(d.revenueKopecks),
				d.visitsCount,
				d.chairHours,
				kopecksToRubles(d.averageCheckKopecks),
				d.rebookingPercent,
			]),
		),
	];

	const csvContent = `\uFEFF${lines.join("\r\n")}`;
	const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.setAttribute("href", url);
	// Локальная дата (не UTC): должна совпадать с «Дата выгрузки» внутри файла
	// (toLocaleDateString("ru-RU")) — toISOString().slice(0, 10) даёт UTC-дату,
	// которая между 00:00 и 03:00 МСК отличается от локальной.
	const now = new Date();
	const localDateIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
	link.setAttribute("download", `Dente_Analytics_${data.period}_${localDateIso}.csv`);
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
	URL.revokeObjectURL(url);
}
