/**
 * treatmentPlansApi.ts — Канонический HTTP-клиент планов лечения, ПЭП-подписи, смет, гарантий и 3-тарифного синтеза (W12A SSOT).
 */

import { z } from "zod";
import {
	synthesize3TierPlanResponseSchema,
	threeTierSynthesizeRequestSchema,
	type Synthesize3TierPlanResponse,
	type ThreeTierSynthesizeRequest,
} from "@dental/shared";
import {
	HttpResponseError,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import {
	bigintKopecksJsonSchema,
	buildCleanReadHeaders,
	buildClinicalMutationHeaders,
	buildClinicalReadHeaders,
	buildStandardReadErrorMessage,
	type ClinicalRequestOptions,
	ensureClinicalResponseOk,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
	readClinicalJsonStrict,
} from "./emrApi";
import {
	fetchPatientPhotosApi,
	fetchPatientToothStatesRawApi,
	fetchPatientTreatmentPlansRawApi,
} from "./patientsApi";

export async function fetchPlanPatientToothStatesApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	return fetchPatientToothStatesRawApi(patientId, {
		...(options?.headers ? { headers: options.headers } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function fetchPatientTreatmentPlansListApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown[]> {
	const raw = await fetchPatientTreatmentPlansRawApi(patientId, {
		...(options?.headers ? { headers: options.headers } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const unwrapped = unwrapApiEnvelope(raw);
	if (isPlainRecord(unwrapped) && Array.isArray(unwrapped.plans)) {
		return unwrapped.plans;
	}
	if (isPlainRecord(raw) && Array.isArray(raw.plans)) {
		return raw.plans;
	}
	return Array.isArray(unwrapped) ? unwrapped : [];
}

export async function fetchPatientPhotoProtocolForPlanApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	return fetchPatientPhotosApi(patientId, {
		...(options?.headers ? { headers: options.headers } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function listTreatmentPlansApi(
	filters?: {
		readonly patientId?: string | undefined;
		readonly status?: "Draft" | "Active" | "Approved" | "Completed" | "Rejected" | undefined;
		readonly limit?: number | undefined;
		readonly cursor?: string | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<{ readonly plans: unknown[]; readonly totalCount: number }> {
	const params = new URLSearchParams();
	if (filters?.patientId) params.set("patientId", filters.patientId);
	if (filters?.status) params.set("status", filters.status);
	if (filters?.limit !== undefined) params.set("limit", String(filters.limit));
	if (filters?.cursor) params.set("cursor", filters.cursor);
	const qs = params.toString();
	const res = await fetch(resolveApiUrl(qs ? `/api/treatment-plans?${qs}` : "/api/treatment-plans"), {
		method: "GET",
		headers: buildClinicalReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить список планов лечения", "treatmentPlansApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const plans = obj && Array.isArray(obj.plans) ? obj.plans : [];
	const totalCount = obj && typeof obj.totalCount === "number" ? obj.totalCount : plans.length;
	return { plans, totalCount };
}

export async function getTreatmentPlanByIdApi(
	planId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}`), {
		method: "GET",
		headers: buildClinicalReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить план лечения", "treatmentPlansApi");
	return unwrapApiEnvelope(raw);
}

export async function createTreatmentPlanApi(
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<{ planId?: string | undefined; raw: unknown }> {
	const res = await fetch(resolveApiUrl("/api/treatment-plans"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Ошибка создания плана лечения", "treatmentPlansApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const pickId = (obj: unknown): string | undefined => {
		if (!isPlainRecord(obj)) return undefined;
		if (isPlainRecord(obj.treatmentPlan) && typeof obj.treatmentPlan.id === "string") {
			return obj.treatmentPlan.id;
		}
		if (typeof obj.planId === "string") return obj.planId;
		return undefined;
	};
	const planId = pickId(unwrapped) ?? pickId(raw);
	return { ...(planId ? { planId } : {}), raw };
}

export async function updateTreatmentPlanStageApi(
	planId: string,
	stageId: string,
	payload: {
		readonly status?: "planned" | "in_progress" | "completed" | "agreed" | "declined" | undefined;
		readonly completionPercentage?: number | undefined;
		readonly stageName?: string | undefined;
		readonly isCompleted?: boolean | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(
		resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}/stages/${encodeURIComponent(stageId)}`),
		{
			method: "PATCH",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(res, "Ошибка обновления этапа плана лечения", "treatmentPlansApi");
	return unwrapApiEnvelope(raw);
}

export async function updateTreatmentPlanStatusApi(
	planId: string,
	payload: {
		readonly status: "Draft" | "Active" | "Approved" | "Completed" | "Rejected";
		readonly selectedTier?: string | undefined;
		readonly alternativeTier?: string | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(
		resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}/status`),
		{
			method: "PATCH",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(res, "Ошибка обновления статуса плана лечения", "treatmentPlansApi");
	return unwrapApiEnvelope(raw);
}

export async function requestPlanPepSmsCodeApi(
	planId: string,
	payload: { readonly phone: string; readonly signerName: string },
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}/sign-pep`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			action: "request_code",
			method: "sms",
			phone: payload.phone,
			signerName: payload.signerName,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Ошибка отправки проверочного СМС-кода.");
}

export async function confirmPlanPepSignatureApi(
	planId: string,
	payload: {
		readonly method: string;
		readonly code: string;
		readonly phone: string;
		readonly signerName: string;
		readonly signatureBase64: string;
	},
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}/sign-pep`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({
			action: "confirm",
			...payload,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Неверный код подтверждения");
}

export async function saveTreatmentPlanApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<{ planId?: string | undefined; raw: unknown }> {
	const res = await fetch(resolveApiUrl(`/api/patients/${encodeURIComponent(patientId)}/treatment-plans`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Ошибка сохранения плана на сервере", "treatmentPlansApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const pickId = (obj: unknown): string | undefined => {
		if (!isPlainRecord(obj)) return undefined;
		if (typeof obj.planId === "string") return obj.planId;
		if (isPlainRecord(obj.plan) && typeof obj.plan.id === "string") return obj.plan.id;
		if (isPlainRecord(obj.treatmentPlan) && typeof obj.treatmentPlan.id === "string") {
			return obj.treatmentPlan.id;
		}
		return undefined;
	};
	const planId = pickId(unwrapped) ?? pickId(raw);
	return { ...(planId ? { planId } : {}), raw };
}

export async function approveTreatmentPlanApi(
	planId: string,
	selectedTier: string,
	options?: ClinicalRequestOptions,
): Promise<{ invoice?: unknown; raw: unknown }> {
	const res = await fetch(resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}/approve`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ selectedTier }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Ошибка утверждения плана лечения на сервере", "treatmentPlansApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const pickInvoice = (obj: unknown): unknown => {
		if (!isPlainRecord(obj)) return undefined;
		return obj.invoice ?? obj.createdInvoice;
	};
	const invoice = pickInvoice(unwrapped) ?? pickInvoice(raw);
	return { ...(invoice !== undefined ? { invoice } : {}), raw };
}

export async function generateInvoiceFromPlanStageApi(
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(resolveApiUrl("/api/invoices/generate-from-plan"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Не удалось выставить счёт на этап", "treatmentPlansApi");
	return unwrapApiEnvelope(raw);
}

export async function patchTreatmentPlanCuratorApi(
	planId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}`), {
		method: "PATCH",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Ошибка сохранения настроек куратора на сервере");
}

export async function registerWarrantyCertificateRawApi(
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(resolveApiUrl("/api/warranty/certificates"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readClinicalJsonStrict(
		res,
		"Не удалось зарегистрировать гарантийный сертификат на сервере",
		"treatmentPlansApi",
	);
}

export async function registerWarrantyCertificateApi(
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	await registerWarrantyCertificateRawApi(payload, options);
}

export async function synthesizeThreeTierPlanViaApi(
	input: ThreeTierSynthesizeRequest,
	options?: ClinicalRequestOptions,
): Promise<Synthesize3TierPlanResponse> {
	const reqParsed = threeTierSynthesizeRequestSchema.safeParse(input);
	if (!reqParsed.success) {
		throw new HttpResponseError("Проверьте текст описания и параметры пациента перед расчётом.", 400);
	}
	const res = await fetch(resolveApiUrl("/api/ai/treatment-plan/synthesize-3tier"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(reqParsed.data),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const rawPayload = await readClinicalJsonStrict(
		res,
		"Не удалось сформировать три варианта плана лечения.",
		"treatmentPlansApi",
	);
	const unwrapped = unwrapApiEnvelope(rawPayload);
	const parsed = synthesize3TierPlanResponseSchema.safeParse(unwrapped);
	if (!parsed.success) {
		throw new HttpResponseError("Полученные данные вариантов плана не прошли проверку структуры.", 502);
	}
	return parsed.data;
}

export async function createPlanBudgetPublicLinkRawApi(
	planId: string,
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown> | null> {
	const res = await fetch(resolveApiUrl(`/api/treatment-plans/${encodeURIComponent(planId)}/create-budget-link`), {
		method: "POST",
		credentials: options?.credentials ?? "include",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Не удалось создать ссылку на смету", "treatmentPlansApi");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
}

export async function createPlanBudgetPublicLinkApi(
	planId: string,
	options?: ClinicalRequestOptions,
): Promise<string | null> {
	const obj = await createPlanBudgetPublicLinkRawApi(planId, options);
	if (!obj) return null;
	if (typeof obj.shareUrl === "string") return obj.shareUrl;
	if (typeof obj.publicUrl === "string") return obj.publicUrl;
	return null;
}

export async function sendTreatmentPlanTelegramFollowupApi(
	planId: string,
	force = false,
	options?: ClinicalRequestOptions,
): Promise<{ messageId?: string | undefined; message: string }> {
	const res = await fetch(resolveApiUrl(`/api/telegram/treatment-plans/${encodeURIComponent(planId)}/send-followup`), {
		method: "POST",
		credentials: options?.credentials ?? "include",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(force ? { force: true } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(
		res,
		"Не удалось отправить план в Telegram",
		"treatmentPlansApi",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	const messageId = obj && typeof obj.messageId === "string" ? obj.messageId : undefined;
	const message =
		obj && typeof obj.message === "string"
			? obj.message
			: "План лечения отправлен пациенту в Telegram.";
	return { ...(messageId ? { messageId } : {}), message };
}

export { buildClinicalReadHeaders };

export const labOrderItemSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		labOrderId: z.string(),
		toothFdi: z.number().int(),
		restorationType: z.string(),
		material: z.string(),
		shadeSystem: z.string(),
		shadeFinal: z.string(),
		shadeStump: z.string().nullable(),
		shadeGingiva: z.string().nullable(),
		translucencyLevel: z.string().nullable(),
		cementGapMicrons: z.number().int().nullable(),
		extraMarginGapMicrons: z.number().int().nullable(),
		minimalThicknessMm: z.string().nullable(),
		implantSystem: z.string().nullable(),
		implantPlatformDiameterMm: z.string().nullable(),
		tiBaseHeightMm: z.string().nullable(),
		priceKopecks: bigintKopecksJsonSchema,
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.passthrough();

export const labOrderItemsResponseSchema = z
	.object({
		items: z.array(labOrderItemSchema),
	})
	.passthrough();

export const labOrderEventSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		labOrderId: z.string(),
		milestone: z.string(),
		actorType: z.string(),
		actorId: z.string().nullable(),
		actorName: z.string(),
		notes: z.string().nullable(),
		barcodeScanned: z.string().nullable(),
		photoUrls: z.unknown(),
		cadPreviewGlbUrl: z.string().nullable(),
		createdAt: z.string(),
	})
	.passthrough();

export const labOrderEventsResponseSchema = z
	.object({
		events: z.array(labOrderEventSchema),
	})
	.passthrough();

export const labScanDownloadUrlResponseSchema = z
	.object({
		success: z.literal(true),
		isDirectS3: z.boolean(),
		downloadUrl: z.string().min(1),
		storageKey: z.string().min(1),
		expiresAt: z.string(),
		expiresInSeconds: z.number().int().positive(),
		provider: z.enum(["s3_direct", "direct_storage_fallback", "mock_fallback"]),
	})
	.passthrough();

export type LabOrderItem = z.infer<typeof labOrderItemSchema>;
export type LabOrderEvent = z.infer<typeof labOrderEventSchema>;
export type LabScanDownloadUrlResponse = z.infer<
	typeof labScanDownloadUrlResponseSchema
>;

export interface LabScanDownloadUrlParams {
	readonly storageKey: string;
	readonly expiresInSeconds?: number | undefined;
}

function fallbackLabItemsError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"позиций наряда лаборатории",
		"Наряд зуботехнической лаборатории не найден.",
	);
}

function fallbackLabEventsError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"истории этапов наряда лаборатории",
		"Наряд зуботехнической лаборатории не найден.",
	);
}

function fallbackLabScanDownloadError(status: number): string {
	if (status === 403) {
		return "Доступ к файлу скана другого наряда или клиники запрещён.";
	}
	return buildStandardReadErrorMessage(
		status,
		"ссылки на скачивание скана",
		"Заказ-наряд лаборатории или файл скана не найден.",
	);
}

export async function fetchLabOrderItemsApi(
	orderId: string,
	options?: ReadApiRequestOptions,
): Promise<LabOrderItem[]> {
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(orderId)}/items`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	const parsed = await readAndValidateJsonResponse(
		res,
		labOrderItemsResponseSchema,
		"treatmentPlansApi",
		"позиций наряда лаборатории",
		fallbackLabItemsError,
	);
	return parsed.items;
}

export async function fetchLabOrderEventsApi(
	orderId: string,
	options?: ReadApiRequestOptions,
): Promise<LabOrderEvent[]> {
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(orderId)}/events`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	const parsed = await readAndValidateJsonResponse(
		res,
		labOrderEventsResponseSchema,
		"treatmentPlansApi",
		"истории этапов наряда лаборатории",
		fallbackLabEventsError,
	);
	return parsed.events;
}

export async function fetchLabScanDownloadUrlApi(
	orderId: string,
	params: LabScanDownloadUrlParams,
	options?: ReadApiRequestOptions,
): Promise<LabScanDownloadUrlResponse> {
	const storageKey = params.storageKey.trim();
	if (storageKey.length === 0) {
		throw new HttpResponseError(
			"Укажите ключ файла скана перед получением ссылки на скачивание.",
			400,
		);
	}
	const search = new URLSearchParams();
	search.set("storageKey", storageKey);
	if (params.expiresInSeconds !== undefined) {
		if (
			!Number.isInteger(params.expiresInSeconds) ||
			params.expiresInSeconds <= 0
		) {
			throw new HttpResponseError(
				"Срок действия ссылки на скан должен быть положительным целым числом секунд.",
				400,
			);
		}
		search.set("expiresInSeconds", String(params.expiresInSeconds));
	}

	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(orderId)}/scans/download-url?${search.toString()}`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	return readAndValidateJsonResponse(
		res,
		labScanDownloadUrlResponseSchema,
		"treatmentPlansApi",
		"ссылки на скачивание скана",
		fallbackLabScanDownloadError,
	);
}

// ─── Lab order items, events, pipeline stage & warranty passport mutations ──

export interface LabMutationOptions {
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

export interface CreateLabOrderItemPayload {
	readonly toothFdi: number;
	readonly restorationType?: string | undefined;
	readonly material?: string | undefined;
	readonly shadeSystem?: "VITA_CLASSICAL" | "VITA_3D_MASTER" | "BLEACH" | undefined;
	readonly shadeFinal?: string | undefined;
	readonly shadeStump?: string | null | undefined;
	readonly shadeGingiva?: string | null | undefined;
	readonly translucencyLevel?: "HT" | "ST" | "UT" | "MO" | "LT" | undefined;
	readonly cementGapMicrons?: number | undefined;
	readonly extraMarginGapMicrons?: number | undefined;
	readonly minimalThicknessMm?: number | string | undefined;
	readonly implantSystem?: string | null | undefined;
	readonly implantPlatformDiameterMm?: number | string | null | undefined;
	readonly tiBaseHeightMm?: number | string | null | undefined;
	readonly priceKopecks?: number | string | undefined;
	readonly labCostKopecks?: number | string | undefined;
}

export type UpdateLabOrderItemPayload = Partial<CreateLabOrderItemPayload>;

export interface CreateLabOrderEventPayload {
	readonly milestone?: string | undefined;
	readonly actorType?: "clinic_doctor" | "dental_technician" | "courier" | "administrator" | undefined;
	readonly actorId?: string | null | undefined;
	readonly actorName?: string | undefined;
	readonly notes?: string | null | undefined;
	readonly barcodeScanned?: string | null | undefined;
	readonly photoUrls?: readonly string[] | undefined;
	readonly cadPreviewGlbUrl?: string | null | undefined;
}

export interface UpdateLabPipelineStagePayload {
	readonly stage: string;
	readonly notes?: string | null | undefined;
	readonly scheduledDate?: string | null | undefined;
}

const labItemMutationResponseSchema = z
	.object({
		success: z.literal(true),
		item: labOrderItemSchema,
	})
	.passthrough();

const labItemDeleteResponseSchema = z
	.object({
		success: z.literal(true),
		deletedId: z.string(),
	})
	.passthrough();

const labEventMutationResponseSchema = z
	.object({
		success: z.literal(true),
		event: labOrderEventSchema,
	})
	.passthrough();

const labWarrantyPassportIssueResponseSchema = z
	.object({
		success: z.literal(true),
		hasCertificate: z.boolean(),
		certificateNumber: z.string(),
		certificateId: z.string().nullable(),
		passport: z.record(z.string(), z.unknown()),
		integritySha256: z.string(),
	})
	.passthrough();

const labPipelineStageUpdateResponseSchema = z
	.object({
		success: z.literal(true),
		stage: z.string(),
		stageDefinition: z.record(z.string(), z.unknown()),
		order: z.record(z.string(), z.unknown()),
	})
	.passthrough();

export type LabWarrantyPassportIssueResponse = z.infer<
	typeof labWarrantyPassportIssueResponseSchema
>;
export type LabPipelineStageUpdateResponse = z.infer<
	typeof labPipelineStageUpdateResponseSchema
>;

function fallbackLabMutationError(actionLabel: string): (status: number) => string {
	return (status: number) =>
		buildStandardReadErrorMessage(
			status,
			actionLabel,
			"Наряд зуботехнической лаборатории или позиция не найдены.",
		);
}

export async function createLabOrderItemApi(
	orderId: string,
	payload: CreateLabOrderItemPayload,
	options?: LabMutationOptions,
): Promise<LabOrderItem> {
	const trimmedOrderId = orderId.trim();
	if (!trimmedOrderId) {
		throw new HttpResponseError("Укажите идентификатор наряда лаборатории.", 400);
	}
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(trimmedOrderId)}/items`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		labItemMutationResponseSchema,
		"treatmentPlansApi",
		"добавления позиции наряда лаборатории",
		fallbackLabMutationError("добавления позиции наряда лаборатории"),
	);
	return parsed.item;
}

export async function updateLabOrderItemApi(
	orderId: string,
	itemId: string,
	payload: UpdateLabOrderItemPayload,
	options?: LabMutationOptions,
): Promise<LabOrderItem> {
	const trimmedOrderId = orderId.trim();
	const trimmedItemId = itemId.trim();
	if (!trimmedOrderId || !trimmedItemId) {
		throw new HttpResponseError("Укажите идентификаторы наряда и позиции лаборатории.", 400);
	}
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(trimmedOrderId)}/items/${encodeURIComponent(trimmedItemId)}`,
		{
			method: "PUT",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		labItemMutationResponseSchema,
		"treatmentPlansApi",
		"обновления позиции наряда лаборатории",
		fallbackLabMutationError("обновления позиции наряда лаборатории"),
	);
	return parsed.item;
}

export async function deleteLabOrderItemApi(
	orderId: string,
	itemId: string,
	options?: LabMutationOptions,
): Promise<string> {
	const trimmedOrderId = orderId.trim();
	const trimmedItemId = itemId.trim();
	if (!trimmedOrderId || !trimmedItemId) {
		throw new HttpResponseError("Укажите идентификаторы наряда и позиции лаборатории.", 400);
	}
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(trimmedOrderId)}/items/${encodeURIComponent(trimmedItemId)}`,
		{
			method: "DELETE",
			headers: buildClinicalMutationHeaders(
				options?.headers,
				options?.idempotencyKey,
				{ omitJsonContentType: true },
			),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		labItemDeleteResponseSchema,
		"treatmentPlansApi",
		"удаления позиции наряда лаборатории",
		fallbackLabMutationError("удаления позиции наряда лаборатории"),
	);
	return parsed.deletedId;
}

export async function createLabOrderEventApi(
	orderId: string,
	payload: CreateLabOrderEventPayload,
	options?: LabMutationOptions,
): Promise<LabOrderEvent> {
	const trimmedOrderId = orderId.trim();
	if (!trimmedOrderId) {
		throw new HttpResponseError("Укажите идентификатор наряда лаборатории.", 400);
	}
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(trimmedOrderId)}/events`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		labEventMutationResponseSchema,
		"treatmentPlansApi",
		"фиксации этапа наряда лаборатории",
		fallbackLabMutationError("фиксации этапа наряда лаборатории"),
	);
	return parsed.event;
}

export async function issueLabWarrantyPassportApi(
	orderId: string,
	options?: LabMutationOptions,
): Promise<LabWarrantyPassportIssueResponse> {
	const trimmedOrderId = orderId.trim();
	if (!trimmedOrderId) {
		throw new HttpResponseError("Укажите идентификатор наряда лаборатории.", 400);
	}
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(trimmedOrderId)}/warranty-passport`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify({}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		labWarrantyPassportIssueResponseSchema,
		"treatmentPlansApi",
		"оформления гарантийного паспорта изделия",
		fallbackLabMutationError("оформления гарантийного паспорта изделия"),
	);
}

export async function updateLabPipelineStageApi(
	orderId: string,
	payload: UpdateLabPipelineStagePayload,
	options?: LabMutationOptions,
): Promise<LabPipelineStageUpdateResponse> {
	const trimmedOrderId = orderId.trim();
	if (!trimmedOrderId) {
		throw new HttpResponseError("Укажите идентификатор наряда лаборатории.", 400);
	}
	const res = await fetch(
		`/api/lab/orders/${encodeURIComponent(trimmedOrderId)}/pipeline-stage`,
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		labPipelineStageUpdateResponseSchema,
		"treatmentPlansApi",
		"обновления этапа наряда лаборатории",
		fallbackLabMutationError("обновления этапа наряда лаборатории"),
	);
}
