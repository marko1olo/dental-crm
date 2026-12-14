/**
 * odontogramApiClient.ts — Единый типизированный HTTP-клиент одонтограммы,
 * хроники истории зуба и сквозных клинико-финансовых связей (H-49 SSOT).
 *
 * Инварианты:
 * - Заголовки `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`).
 * - Все мутации несут RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Все ответы проходят через `unwrapApiEnvelope` + Zod `safeParse` без немых `.catch(() => null)`.
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import {
	HttpResponseError,
	parseJsonResponse,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import { resolveApiUrl } from "../lib/resolveApiUrl";

export const toothTimelineLinksSchema = z.object({
	visitId: z.string().nullable().optional(),
	planId: z.string().nullable().optional(),
	invoiceId: z.string().nullable().optional(),
	labOrderId: z.string().nullable().optional(),
	studyId: z.string().nullable().optional(),
	certificateId: z.string().nullable().optional(),
});

export type ToothTimelineLinks = z.infer<typeof toothTimelineLinksSchema>;

export const toothTimelineEventDtoSchema = z.object({
	type: z.string(),
	date: z.string(),
	description: z.string(),
	authorId: z.string(),
	visitId: z.string().nullable().optional(),
	isVoided: z.boolean().optional(),
	studyId: z.string().nullable().optional(),
	previewUrl: z.string().nullable().optional(),
	scanType: z.string().nullable().optional(),
	amountKopecks: z.number().nullable().optional(),
	statusLabel: z.string().nullable().optional(),
	links: toothTimelineLinksSchema.optional(),
});

export type ToothTimelineEventDto = z.infer<typeof toothTimelineEventDtoSchema>;

export const toothConnectionDiarySchema = z.object({
	diaryId: z.string(),
	visitId: z.string(),
	dateIso: z.string(),
	diagnosisIcd10: z.string().nullable(),
	treatmentDescription: z.string().nullable(),
	doctorName: z.string(),
	isVoided: z.boolean(),
});

export type ToothConnectionDiary = z.infer<typeof toothConnectionDiarySchema>;

export const toothConnectionPlanItemSchema = z.object({
	planId: z.string(),
	itemId: z.string(),
	planName: z.string(),
	serviceTitle: z.string(),
	phase: z.number(),
	quantity: z.number(),
	priceKopecks: z.number(),
	status: z.string(),
	statusRu: z.string(),
	createdAtIso: z.string(),
});

export type ToothConnectionPlanItem = z.infer<typeof toothConnectionPlanItemSchema>;

export const toothConnectionInvoiceItemSchema = z.object({
	name: z.string(),
	quantity: z.number(),
	totalKopecks: z.number(),
});

export const toothConnectionInvoiceSchema = z.object({
	invoiceId: z.string(),
	invoiceNumber: z.string(),
	status: z.string(),
	paymentStatus: z.enum(["paid", "partial", "debt", "refunded"]),
	paymentStatusRu: z.enum(["Оплачен", "Частично", "Долг", "Возврат"]),
	totalKopecks: z.number(),
	totalKopecksStr: z.string(),
	toothItemsTotalKopecks: z.number(),
	paidKopecks: z.number(),
	paidKopecksStr: z.string(),
	debtKopecks: z.number(),
	debtKopecksStr: z.string(),
	refundedKopecks: z.number(),
	visitId: z.string().nullable(),
	planId: z.string().nullable(),
	issuedAtIso: z.string().nullable(),
	paidAtIso: z.string().nullable(),
	createdAtIso: z.string(),
	items: z.array(toothConnectionInvoiceItemSchema),
});

export type ToothConnectionInvoice = z.infer<typeof toothConnectionInvoiceSchema>;

export const toothConnectionLabOrderSchema = z.object({
	labOrderId: z.string(),
	orderNumber: z.string(),
	workType: z.string(),
	material: z.string(),
	colorVita: z.string().nullable(),
	status: z.string(),
	statusRu: z.string(),
	laboratoryName: z.string().nullable(),
	dueDateIso: z.string().nullable(),
	createdAtIso: z.string(),
	priceKopecks: z.number(),
	isWarranty: z.boolean(),
});

export type ToothConnectionLabOrder = z.infer<typeof toothConnectionLabOrderSchema>;

export const toothConnectionScanSchema = z.object({
	studyId: z.string(),
	source: z.enum(["imaging_study", "xray_scan"]),
	title: z.string(),
	modality: z.string(),
	modalityRu: z.string(),
	previewUrl: z.string(),
	capturedAtIso: z.string(),
	visitId: z.string().nullable(),
	aiSummary: z.string().nullable(),
});

export type ToothConnectionScan = z.infer<typeof toothConnectionScanSchema>;

export const toothWarrantyCertificateSummarySchema = z.object({
	certificateId: z.string(),
	certificateNumber: z.string(),
	source: z.enum(["certificate", "implant_passport"]),
	status: z.string(),
	statusRu: z.string(),
	warrantyMonths: z.number(),
	serviceLifeMonths: z.number(),
	issuedAtIso: z.string(),
	expiresAtIso: z.string(),
	nextRecallDateIso: z.string().nullable(),
	isPrognosticNoWarranty: z.boolean(),
});

export const toothConnectionWarrantySchema = z.object({
	isExternalWork: z.boolean(),
	hasActiveWarranty: z.boolean(),
	status: z.enum([
		"active",
		"conditional",
		"expired",
		"voided",
		"prognostic_none",
		"external_no_warranty",
		"none",
	]),
	statusRu: z.string(),
	certificateNumber: z.string().nullable(),
	expiresAtIso: z.string().nullable(),
	warrantyMonths: z.number().nullable(),
	certificates: z.array(toothWarrantyCertificateSummarySchema),
});

export type ToothConnectionWarranty = z.infer<typeof toothConnectionWarrantySchema>;

export const toothConnectionPeriodontalSchema = z.object({
	snapshotId: z.string(),
	dateIso: z.string(),
	description: z.string(),
	authorId: z.string(),
});

export type ToothConnectionPeriodontal = z.infer<typeof toothConnectionPeriodontalSchema>;

export const toothConnectionsResponseSchema = z.object({
	success: z.boolean(),
	patientId: z.string(),
	toothNumber: z.number(),
	toothState: z.object({
		state: z.string(),
		stateRu: z.string(),
		surfaces: z.array(z.string()),
		isExternalWork: z.boolean(),
		updatedAtIso: z.string().nullable(),
	}),
	summary: z.object({
		eventsCount: z.number(),
		visitsCount: z.number(),
		plansCount: z.number(),
		invoicesCount: z.number(),
		totalInvoicedKopecks: z.number(),
		totalPaidKopecks: z.number(),
		totalDebtKopecks: z.number(),
		labOrdersCount: z.number(),
		scansCount: z.number(),
		hasActiveWarranty: z.boolean(),
		isExternalWork: z.boolean(),
	}),
	events: z.array(toothTimelineEventDtoSchema),
	pagination: z.object({
		total: z.number(),
		limit: z.number(),
		offset: z.number(),
		hasMore: z.boolean(),
	}),
	connections: z.object({
		diaries: z.array(toothConnectionDiarySchema),
		plans: z.array(toothConnectionPlanItemSchema),
		invoices: z.array(toothConnectionInvoiceSchema),
		labOrders: z.array(toothConnectionLabOrderSchema),
		scans: z.array(toothConnectionScanSchema),
		warranty: toothConnectionWarrantySchema,
		periodontal: z.array(toothConnectionPeriodontalSchema),
	}),
	links: z.object({
		latestVisitId: z.string().nullable(),
		latestPlanId: z.string().nullable(),
		latestInvoiceId: z.string().nullable(),
		latestLabOrderId: z.string().nullable(),
		latestStudyId: z.string().nullable(),
		latestCertificateId: z.string().nullable(),
	}),
});

export type ToothConnectionsResponse = z.infer<typeof toothConnectionsResponseSchema>;

export const toothHistoryPagedResponseSchema = z.object({
	success: z.boolean().optional(),
	events: z.array(toothTimelineEventDtoSchema),
	total: z.number().optional(),
	limit: z.number().optional(),
	offset: z.number().optional(),
	hasMore: z.boolean().optional(),
});

export type ToothHistoryPagedResponse = z.infer<typeof toothHistoryPagedResponseSchema>;

export const toothStateMutationResponseSchema = z.object({
	success: z.boolean(),
	states: z.array(z.record(z.string(), z.unknown())).optional(),
	status: z.string().optional(),
});

export type ToothStateMutationResponse = z.infer<typeof toothStateMutationResponseSchema>;

export interface OdontogramReadOptions {
	readonly limit?: number | undefined;
	readonly offset?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface OdontogramMutationOptions {
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

function buildPaginationSearch(limit?: number, offset?: number): string {
	const params = new URLSearchParams();
	if (typeof limit === "number" && Number.isFinite(limit)) {
		params.set("limit", String(Math.trunc(limit)));
	}
	if (typeof offset === "number" && Number.isFinite(offset)) {
		params.set("offset", String(Math.trunc(offset)));
	}
	const qs = params.toString();
	return qs ? `?${qs}` : "";
}

/**
 * Загружает сквозные связи и хронику конкретного зуба (Дневник / План / Счета / ЗТЛ / Снимки / Гарантия / Пародонт).
 */
export async function fetchToothConnectionsApi(
	patientId: string,
	toothNumber: number,
	options?: OdontogramReadOptions,
): Promise<ToothConnectionsResponse> {
	const qs = buildPaginationSearch(options?.limit, options?.offset);
	const url = resolveApiUrl(
		`/api/odontogram/tooth-connections/${encodeURIComponent(patientId)}/${encodeURIComponent(String(toothNumber))}${qs}`,
	);
	const res = await fetch(url, {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		credentials: "same-origin",
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonResponse(
		res,
		toothConnectionsResponseSchema,
		"Не удалось загрузить связи и историю зуба",
	);
}

/**
 * Загружает хронологическую ленту зуба с пагинацией.
 */
export async function fetchToothHistoryTimelineApi(
	patientId: string,
	toothNumber: number,
	options?: OdontogramReadOptions,
): Promise<ToothHistoryPagedResponse> {
	const qs = buildPaginationSearch(options?.limit, options?.offset);
	const url = resolveApiUrl(
		`/api/odontogram/tooth-history/${encodeURIComponent(patientId)}/${encodeURIComponent(String(toothNumber))}${qs}`,
	);
	const res = await fetch(url, {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		credentials: "same-origin",
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parseJsonResponse(
		res,
		toothHistoryPagedResponseSchema,
		"Не удалось загрузить историю зуба",
	);
}

/**
 * Сохраняет статус зуба в PG18 с обязательным UUIDv7 Idempotency-Key.
 */
export async function saveToothStateApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: OdontogramMutationOptions,
): Promise<ToothStateMutationResponse> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const url = resolveApiUrl(
		`/api/patients/${encodeURIComponent(patientId)}/odontogram/status`,
	);
	const res = await fetch(url, {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": idempotencyKey,
		}),
		credentials: "same-origin",
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const message = await readApiErrorMessage(res, "Не удалось сохранить статус зуба");
		throw new HttpResponseError(message, res.status);
	}
	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		throw new HttpResponseError(
			`Некорректный JSON-ответ сервера при сохранении статуса зуба: ${err instanceof Error ? err.message : String(err)}`,
			res.status,
		);
	}
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = toothStateMutationResponseSchema.safeParse(unwrapped);
	if (parsed.success) {
		return parsed.data;
	}
	const rawParsed = toothStateMutationResponseSchema.safeParse(raw);
	if (rawParsed.success) {
		return rawParsed.data;
	}
	throw new HttpResponseError("Ответ сервера не соответствует контракту одонтограммы", res.status);
}

export const opgStudySummarySchema = z.object({
	id: z.string(),
	title: z.string().nullable().optional(),
	modality: z.string().nullable().optional(),
	kind: z.string().nullable().optional(),
	capturedAt: z.string().nullable().optional(),
	createdAt: z.string().nullable().optional(),
	aiSummary: z.string().nullable().optional(),
	storagePath: z.string().nullable().optional(),
}).passthrough();

export type OpgStudySummary = z.infer<typeof opgStudySummarySchema>;

export const opgToothUpdateSchema = z.object({
	code: z.union([z.number(), z.string()]),
	clinicalState: z.string(),
	confidence: z.number().optional(),
	reason: z.string().optional(),
	artifactSuspected: z.array(z.string()).optional(),
}).passthrough();

export type OpgToothUpdateDto = z.infer<typeof opgToothUpdateSchema>;

export const opgAnalyzeResultSchema = z.object({
	summary: z.string().optional(),
	toothUpdates: z.array(opgToothUpdateSchema).optional(),
}).passthrough();

/**
 * Загружает доступные ОПТГ/КЛКТ снимки пациента для черновика формулы (Smart OPG).
 */
export async function fetchPatientOpgStudiesApi(
	patientId: string,
	options?: OdontogramReadOptions,
): Promise<OpgStudySummary[]> {
	const url = resolveApiUrl(
		`/api/imaging/studies?patientId=${encodeURIComponent(patientId)}`,
	);
	const res = await fetch(url, {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
		credentials: "same-origin",
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const listSchema = z.array(opgStudySummarySchema);
	return parseJsonResponse(
		res,
		listSchema,
		"Не удалось загрузить снимки пациента",
	);
}

/**
 * Запускает анализ существующего ОПТГ/КЛКТ исследования для черновика зубной формулы.
 */
export async function analyzeOpgStudyDraftApi(
	studyId: string,
	options?: OdontogramMutationOptions,
): Promise<{ readonly summary: string; readonly toothUpdates: readonly OpgToothUpdateDto[] }> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const url = resolveApiUrl(
		`/api/imaging/studies/${encodeURIComponent(studyId)}/analyze`,
	);
	const res = await fetch(url, {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Idempotency-Key": idempotencyKey,
		}),
		credentials: "same-origin",
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const wrapperSchema = z.object({
		ok: z.boolean().optional(),
		analysisResult: opgAnalyzeResultSchema.optional(),
	}).passthrough();
	const parsed = await parseJsonResponse(
		res,
		wrapperSchema,
		"Не удалось выполнить разбор снимка",
	);
	const result = parsed.analysisResult;
	return {
		summary: result?.summary ?? "",
		toothUpdates: result?.toothUpdates ?? [],
	};
}

/**
 * Анализирует загруженное локально изображение ОПТГ для черновика зубной формулы.
 */
export async function analyzeOpgImageDraftApi(
	imageBase64: string,
	options?: OdontogramMutationOptions,
): Promise<{ readonly summary: string; readonly toothStates: Record<string, string> }> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const url = resolveApiUrl("/api/imaging/ai-analysis");
	const res = await fetch(url, {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Content-Type": "application/json",
			"Idempotency-Key": idempotencyKey,
		}),
		credentials: "same-origin",
		body: JSON.stringify({ imageBase64 }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const schema = z.object({
		report: z.string().optional(),
		toothStates: z.record(z.string(), z.string()).optional(),
	}).passthrough();
	const parsed = await parseJsonResponse(
		res,
		schema,
		"Не удалось разобрать загруженный снимок",
	);
	return {
		summary: parsed.report ?? "",
		toothStates: parsed.toothStates ?? {},
	};
}
