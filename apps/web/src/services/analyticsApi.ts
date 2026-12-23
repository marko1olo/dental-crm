/**
 * analyticsApi.ts — Единый канонический HTTP-клиент аналитики и управленческих отчётов (SSOT).
 *
 * Инварианты (Мандаты 8be, 8bf, 8bi, 8bm):
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Каждая мутация (`POST` / `PATCH`) отправляет RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Каждый `fetch(...)` использует явный литерал маршрута для статической верификации топологии (`check:route-callers`).
 * - Строгий разбор ответа (`res.ok` + `unwrapApiEnvelope` + Zod `safeParse`), ноль немых `.catch` и ноль слепых `as T`.
 * - Даты периодов строятся строго в таймзоне клиники (`clinicTimezone`).
 */

import type { z } from "zod";
import {
	boundedReportsAllTimeRange,
	yesterdayRange,
} from "../components/analytics/periodMapping";
import {
	rebookingApiPayloadSchema,
	type RebookingSummary,
	type RebookingStaffStats,
	type RebookingAuditEvent,
} from "../components/analytics/rebookingTypesAndUtils";
import {
	HttpResponseError,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	buildCleanReadHeaders,
	buildCleanReadHttpError,
	buildClinicalMutationHeaders,
	buildOptionalQuerySuffix,
	buildStandardReadErrorMessage,
	type ClinicalRequestOptions,
	type ReadApiRequestOptions,
} from "./emrApi";
import { clientLogger } from "./logging/clientLogger";
import {
	aiDiagnosticsAnalyticsSchema,
	analyticsDashboardReportSchema,
	appointmentFunnelReportSchema,
	cashflowForecastResponseSchema,
	chairLoadReportSchema,
	chairUtilizationAnalyticsSchema,
	cohortsLtvResponseSchema,
	doctorPerformanceReportSchema,
	financialSummaryReportSchema,
	fraudAuditAlertsListResponseSchema,
	fraudAuditResolveResponseSchema,
	fraudAuditScanResponseSchema,
	patientFlowReportSchema,
	recordRebookingConversionResponseSchema,
	reminderEffectReportSchema,
	revenueTimelineReportSchema,
	scheduleLoadReportSchema,
	unitEconomicsResponseSchema,
	warehouseRecomputeResponseSchema,
	type AiDiagnosticsAnalytics,
	type AnalyticsDashboardReport,
	type AppointmentFunnelReport,
	type CashflowForecastResponse,
	type ChairLoadReport,
	type ChairUtilizationAnalytics,
	type CohortsLtvResponse,
	type DoctorPerformanceReport,
	type FinancialSummaryReport,
	type FraudAuditAlert,
	type FraudAuditScanResponse,
	type PatientFlowReport,
	type RecordRebookingConversionResponse,
	type ReminderEffectReport,
	type RevenueTimelineReport,
	type ScheduleLoadReport,
	type UnitEconomicsResponse,
	type WarehouseRecomputeResponse,
} from "./analyticsApiSchemas";

export * from "./analyticsApiSchemas";

export interface ReportPeriodParams {
	readonly period?: string | undefined;
	readonly from?: string | undefined;
	readonly to?: string | undefined;
	readonly granularity?: "day" | "week" | "month" | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export interface AnalyticsRangeParams {
	readonly range?: string | undefined;
	readonly branchId?: string | undefined;
}

export interface CashflowForecastParams {
	readonly horizonDays?: 30 | 60 | undefined;
	readonly clinicId?: string | undefined;
}

export interface CohortsLtvParams {
	readonly fromYm?: string | undefined;
	readonly toYm?: string | undefined;
	readonly clinicId?: string | undefined;
}

export interface UnitEconomicsParams {
	readonly groupBy?: "doctor" | "chair" | "category" | "service" | undefined;
	readonly dateFrom?: string | undefined;
	readonly dateTo?: string | undefined;
	readonly clinicId?: string | undefined;
	readonly doctorUserId?: string | undefined;
	readonly chairId?: string | undefined;
	readonly limit?: number | undefined;
}

export interface FraudAuditAlertsQueryParams {
	readonly status?: "open" | "acknowledged" | "resolved" | "false_positive" | undefined;
	readonly severity?: "medium" | "high" | "critical" | undefined;
	readonly ruleCode?: string | undefined;
	readonly clinicId?: string | undefined;
	readonly limit?: number | undefined;
}

export interface RunFraudAuditScanInput {
	readonly clinicId?: string | undefined;
	readonly lookbackDays?: number | undefined;
}

export interface ResolveFraudAuditAlertInput {
	readonly status: "acknowledged" | "resolved" | "false_positive";
	readonly resolutionNote: string;
}

export interface RecordRebookingConversionInput {
	readonly patientName: string;
	readonly rebookedBy: string;
	readonly timeDeltaMinutes?: number | undefined;
	readonly creditedRole?: "doctor" | "administrator" | undefined;
	readonly appointmentDate?: string | undefined;
	readonly isSoloDoctor?: boolean | undefined;
}

export interface RecomputeWarehouseInput {
	readonly fromDate?: string | undefined;
	readonly toDate?: string | undefined;
	readonly clinicId?: string | undefined;
}

export interface RebookingConversionQueryParams {
	readonly range?: string | undefined;
	readonly isSoloDoctor?: boolean | undefined;
}

export interface RebookingConversionApiResult {
	readonly summary?: RebookingSummary | undefined;
	readonly byStaff?: readonly RebookingStaffStats[] | undefined;
	readonly events?: readonly RebookingAuditEvent[] | undefined;
}

/**
 * Преобразует период интерфейса в корректные query-параметры серверных отчётов,
 * вычисляя границу «Всё время» строго в таймзоне клиники (`clinicTimezone`).
 */
export function buildReportPeriodSearchParams(
	params?: ReportPeriodParams,
): URLSearchParams {
	const search = new URLSearchParams();
	if (params?.from) {
		search.set("from", params.from);
	}
	if (params?.to) {
		search.set("to", params.to);
	}
	if (!params?.from && !params?.to && params?.period) {
		if (params.period === "custom" || params.period === "all") {
			const range = boundedReportsAllTimeRange(params.clinicTimezone);
			search.set("from", range.from);
			search.set("to", range.to);
		} else if (params.period === "yesterday") {
			const range = yesterdayRange(params.clinicTimezone);
			search.set("from", range.from);
			search.set("to", range.to);
		} else {
			search.set("period", params.period);
		}
	}
	if (params?.granularity) {
		search.set("granularity", params.granularity);
	}
	return search;
}

function parseRawOrUnwrapped<T>(
	raw: unknown,
	schema: z.ZodType<T, z.ZodTypeDef, unknown>,
	preferRaw = false,
): { readonly ok: true; readonly data: T } | { readonly ok: false } {
	const unwrapped = unwrapApiEnvelope(raw);
	const first = preferRaw ? raw : unwrapped;
	const firstParsed = schema.safeParse(first);
	if (firstParsed.success) {
		return { ok: true, data: firstParsed.data };
	}
	const second = preferRaw ? unwrapped : raw;
	if (second !== first) {
		const secondParsed = schema.safeParse(second);
		if (secondParsed.success) {
			return { ok: true, data: secondParsed.data };
		}
	}
	return { ok: false };
}

async function parseAnalyticsResponse<T>(
	res: Response,
	schema: z.ZodType<T, z.ZodTypeDef, unknown>,
	entityGenitiveRu: string,
	notFoundMessage: string,
	options?: { readonly preferRaw?: boolean | undefined },
): Promise<T> {
	if (!res.ok) {
		throw await buildCleanReadHttpError(res, (status) =>
			buildStandardReadErrorMessage(status, entityGenitiveRu, notFoundMessage),
		);
	}

	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn(
			`[analyticsApi] Сервер вернул некорректный JSON при загрузке ${entityGenitiveRu}`,
			err,
			{ module: "analyticsApi" },
		);
		throw new HttpResponseError(
			`Не удалось прочитать ${entityGenitiveRu}: сервер вернул повреждённый ответ.`,
			res.status,
		);
	}

	const parsed = parseRawOrUnwrapped(raw, schema, options?.preferRaw === true);
	if (parsed.ok) {
		return parsed.data;
	}

	clientLogger.warn(
		`[analyticsApi] Ответ при загрузке ${entityGenitiveRu} не прошёл проверку структуры`,
		{ status: res.status },
		{ module: "analyticsApi" },
	);
	throw new HttpResponseError(
		`Не удалось прочитать ${entityGenitiveRu}: неожиданный формат ответа сервера.`,
		res.status,
	);
}

// --- ОТЧЁТЫ РУКОВОДИТЕЛЯ (/api/reports/*) ---

export async function fetchFinancialSummaryReportApi(
	params?: ReportPeriodParams,
	options?: ReadApiRequestOptions,
): Promise<FinancialSummaryReport> {
	const suffix = buildOptionalQuerySuffix(buildReportPeriodSearchParams(params));
	const res = await fetch(`/api/reports/financial-summary${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		financialSummaryReportSchema,
		"финансовой сводки",
		"Финансовая сводка за выбранный период не найдена.",
	);
}

export async function fetchRevenueTimelineReportApi(
	params?: ReportPeriodParams,
	options?: ReadApiRequestOptions,
): Promise<RevenueTimelineReport> {
	const suffix = buildOptionalQuerySuffix(buildReportPeriodSearchParams(params));
	const res = await fetch(`/api/reports/revenue${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		revenueTimelineReportSchema,
		"динамики выручки",
		"Данные по выручке за выбранный период не найдены.",
	);
}

export async function fetchDoctorPerformanceReportApi(
	params?: ReportPeriodParams,
	options?: ReadApiRequestOptions,
): Promise<DoctorPerformanceReport> {
	const suffix = buildOptionalQuerySuffix(buildReportPeriodSearchParams(params));
	const res = await fetch(`/api/reports/doctors${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		doctorPerformanceReportSchema,
		"отчёта по выработке врачей",
		"Данные по врачам за выбранный период не найдены.",
	);
}

export async function fetchChairLoadReportApi(
	params?: ReportPeriodParams & {
		readonly minutesPerDay?: number | undefined;
		readonly workingDaysPerWeek?: number | undefined;
	},
	options?: ReadApiRequestOptions,
): Promise<ChairLoadReport> {
	const search = buildReportPeriodSearchParams(params);
	if (params?.minutesPerDay !== undefined) {
		search.set("minutesPerDay", String(params.minutesPerDay));
	}
	if (params?.workingDaysPerWeek !== undefined) {
		search.set("workingDaysPerWeek", String(params.workingDaysPerWeek));
	}
	const suffix = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/reports/chairs${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		chairLoadReportSchema,
		"отчёта по загрузке кресел",
		"Данные по загрузке кресел не найдены.",
	);
}

export async function fetchAppointmentFunnelReportApi(
	params?: ReportPeriodParams,
	options?: ReadApiRequestOptions,
): Promise<AppointmentFunnelReport> {
	const suffix = buildOptionalQuerySuffix(buildReportPeriodSearchParams(params));
	const res = await fetch(`/api/reports/appointments${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		appointmentFunnelReportSchema,
		"воронки записей",
		"Данные по записям за выбранный период не найдены.",
	);
}

export async function fetchPatientFlowReportApi(
	params?: ReportPeriodParams,
	options?: ReadApiRequestOptions,
): Promise<PatientFlowReport> {
	const suffix = buildOptionalQuerySuffix(buildReportPeriodSearchParams(params));
	const res = await fetch(`/api/reports/patient-flow${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		patientFlowReportSchema,
		"отчёта по потоку пациентов",
		"Данные по потоку пациентов не найдены.",
	);
}

export async function fetchScheduleLoadReportApi(
	params?: ReportPeriodParams,
	options?: ReadApiRequestOptions,
): Promise<ScheduleLoadReport> {
	const suffix = buildOptionalQuerySuffix(buildReportPeriodSearchParams(params));
	const res = await fetch(`/api/reports/schedule-load${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		scheduleLoadReportSchema,
		"загрузки расписания по часам",
		"Данные по загрузке расписания не найдены.",
	);
}

export async function fetchReminderEffectReportApi(
	params?: ReportPeriodParams,
	options?: ReadApiRequestOptions,
): Promise<ReminderEffectReport> {
	const suffix = buildOptionalQuerySuffix(buildReportPeriodSearchParams(params));
	const res = await fetch(`/api/reports/reminder-effect${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		reminderEffectReportSchema,
		"эффекта напоминаний",
		"Данные по эффекту напоминаний не найдены.",
	);
}

// --- АНАЛИТИКА КЛИНИКИ (/api/analytics/*) ---

export async function fetchAnalyticsDashboardApi(
	params?: AnalyticsRangeParams,
	options?: ReadApiRequestOptions,
): Promise<AnalyticsDashboardReport> {
	const search = new URLSearchParams();
	if (params?.range) search.set("range", params.range);
	if (params?.branchId && params.branchId !== "all") {
		search.set("branchId", params.branchId);
	}
	const suffix = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/analytics/dashboard${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		analyticsDashboardReportSchema,
		"сводной панели аналитики",
		"Данные панели аналитики не найдены.",
	);
}

export async function fetchCashflowForecastApi(
	params?: CashflowForecastParams,
	options?: ReadApiRequestOptions,
): Promise<CashflowForecastResponse> {
	const search = new URLSearchParams();
	if (params?.horizonDays !== undefined) {
		search.set("horizonDays", String(params.horizonDays));
	}
	if (params?.clinicId) search.set("clinicId", params.clinicId);
	const suffix = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/analytics/cashflow/forecast${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		cashflowForecastResponseSchema,
		"прогноза денежного потока",
		"Прогноз денежного потока недоступен.",
	);
}

export async function fetchCohortsLtvApi(
	params?: CohortsLtvParams,
	options?: ReadApiRequestOptions,
): Promise<CohortsLtvResponse> {
	const search = new URLSearchParams();
	if (params?.fromYm) search.set("fromYm", params.fromYm);
	if (params?.toYm) search.set("toYm", params.toYm);
	if (params?.clinicId) search.set("clinicId", params.clinicId);
	const suffix = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/analytics/cohorts/ltv${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		cohortsLtvResponseSchema,
		"когортного отчёта по ценности пациента",
		"Когортные данные за выбранный период не найдены.",
	);
}

export async function fetchUnitEconomicsApi(
	params?: UnitEconomicsParams,
	options?: ReadApiRequestOptions,
): Promise<UnitEconomicsResponse> {
	const search = new URLSearchParams();
	if (params?.groupBy) search.set("groupBy", params.groupBy);
	if (params?.dateFrom) search.set("dateFrom", params.dateFrom);
	if (params?.dateTo) search.set("dateTo", params.dateTo);
	if (params?.clinicId) search.set("clinicId", params.clinicId);
	if (params?.doctorUserId) search.set("doctorUserId", params.doctorUserId);
	if (params?.chairId) search.set("chairId", params.chairId);
	if (params?.limit !== undefined) search.set("limit", String(params.limit));
	const suffix = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/analytics/unit-economics${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		unitEconomicsResponseSchema,
		"юнит-экономики визитов",
		"Данные по юнит-экономике визитов не найдены.",
	);
}

export async function fetchChairUtilizationAnalyticsApi(
	params?: { readonly range?: string | undefined },
	options?: ReadApiRequestOptions,
): Promise<ChairUtilizationAnalytics> {
	const search = new URLSearchParams();
	if (params?.range) search.set("range", params.range);
	const suffix = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/analytics/utilization${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		chairUtilizationAnalyticsSchema,
		"экономики загрузки кресел",
		"Данные по экономике кресел не найдены.",
	);
}

export async function fetchAiDiagnosticsAnalyticsApi(
	params?: { readonly range?: string | undefined },
	options?: ReadApiRequestOptions,
): Promise<AiDiagnosticsAnalytics> {
	const search = new URLSearchParams();
	if (params?.range) search.set("range", params.range);
	const suffix = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/analytics/ai-diagnostics${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		aiDiagnosticsAnalyticsSchema,
		"статистики анализа снимков",
		"Данные по анализу снимков не найдены.",
	);
}

export async function fetchFraudAuditAlertsApi(
	params?: FraudAuditAlertsQueryParams,
	options?: ReadApiRequestOptions,
): Promise<FraudAuditAlert[]> {
	const search = new URLSearchParams();
	if (params?.status) search.set("status", params.status);
	if (params?.severity) search.set("severity", params.severity);
	if (params?.ruleCode) search.set("ruleCode", params.ruleCode);
	if (params?.clinicId) search.set("clinicId", params.clinicId);
	if (params?.limit !== undefined) search.set("limit", String(params.limit));
	const suffix = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/analytics/fraud-audit/alerts${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await parseAnalyticsResponse(
		res,
		fraudAuditAlertsListResponseSchema,
		"сигналов контроля расхождений",
		"Сигналы контроля расхождений не найдены.",
	);
	return parsed.alerts;
}

export async function runFraudAuditScanApi(
	input: RunFraudAuditScanInput = {},
	options?: ClinicalRequestOptions,
): Promise<FraudAuditScanResponse> {
	const res = await fetch("/api/analytics/fraud-audit/scan", {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		fraudAuditScanResponseSchema,
		"проверки финансовых аномалий",
		"Не удалось запустить проверку аномалий.",
	);
}

export async function resolveFraudAuditAlertApi(
	alertId: string,
	input: ResolveFraudAuditAlertInput,
	options?: ClinicalRequestOptions,
): Promise<FraudAuditAlert> {
	const trimmedId = alertId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите сигнал для разбора.", 400);
	}
	const trimmedNote = input.resolutionNote.trim();
	if (trimmedNote.length < 2) {
		throw new HttpResponseError(
			"Добавьте короткий комментарий к разбору сигнала (от 2 символов).",
			400,
		);
	}
	const res = await fetch(
		`/api/analytics/fraud-audit/alerts/${encodeURIComponent(trimmedId)}/resolve`,
		{
			method: "PATCH",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify({
				status: input.status,
				resolutionNote: trimmedNote,
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await parseAnalyticsResponse(
		res,
		fraudAuditResolveResponseSchema,
		"обновления статуса сигнала",
		"Сигнал проверки не найден.",
	);
	return parsed.alert;
}

export async function fetchRebookingConversionApi(
	params?: RebookingConversionQueryParams,
	options?: ReadApiRequestOptions,
): Promise<RebookingConversionApiResult> {
	const search = new URLSearchParams();
	if (params?.range) search.set("range", params.range);
	if (params?.isSoloDoctor) search.set("isSoloDoctor", "true");
	const suffix = buildOptionalQuerySuffix(search);
	const res = await fetch(`/api/analytics/rebooking-conversion${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		rebookingApiPayloadSchema,
		"конверсии повторной записи",
		"Данные по повторным записям не найдены.",
	);
}

export async function recordRebookingConversionApi(
	input: RecordRebookingConversionInput,
	options?: ClinicalRequestOptions,
): Promise<RecordRebookingConversionResponse> {
	const res = await fetch("/api/analytics/rebooking-conversion", {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		recordRebookingConversionResponseSchema,
		"фиксации повторной записи",
		"Не удалось сохранить запись о повторном визите.",
		{ preferRaw: true },
	);
}

export async function recomputeAnalyticsWarehouseApi(
	input: RecomputeWarehouseInput = {},
	options?: ClinicalRequestOptions,
): Promise<WarehouseRecomputeResponse> {
	const res = await fetch("/api/analytics/warehouse/recompute", {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(input),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseAnalyticsResponse(
		res,
		warehouseRecomputeResponseSchema,
		"пересчёта витрины аналитики",
		"Не удалось пересчитать витрину аналитики.",
	);
}
