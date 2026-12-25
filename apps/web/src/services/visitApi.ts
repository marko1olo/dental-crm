/**
 * visitApi.ts — Канонический HTTP-клиент клинического визита (согласия, ДМС, контроль качества, пародонт, вложения, хирургия, одонтограмма) (W12A SSOT).
 */

import {
	applyPlanItemsToVisitResponseSchema,
	type ApplyPlanItemsToVisitInput,
	type ApplyPlanItemsToVisitResponse,
} from "@dental/shared";
import { saveToothStatesBatchCanonicalApi } from "./odontogramApiClient";
import { fetchImagingStudiesRawApi } from "./imagingApi";
import { z } from "zod";
import {
	HttpResponseError,
	isPlainRecord,
	readApiErrorPayload,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler";
import { denteAdminSecretHeaderName } from "../lib/denteRequestHeaders";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import {
	buildClinicalMutationHeaders,
	buildClinicalReadHeaders,
	type ClinicalRequestOptions,
	ensureClinicalResponseOk,
	headersInitToRecord,
	readClinicalJsonStrict,
} from "./emrApi";
import { clientLogger } from "./logging/clientLogger";
import { createScheduleAppointment } from "./scheduleApi";

export async function fetchActiveDmsGuaranteeLettersApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown[]> {
	const res = await fetch(
		resolveApiUrl(`/api/insurance/guarantee-letters?patientId=${encodeURIComponent(patientId)}&status=active`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить гарантийные письма ДМС", "visitApi");
	const unwrapped = unwrapApiEnvelope(raw);
	return Array.isArray(unwrapped) ? unwrapped : Array.isArray(raw) ? raw : [];
}

export async function fetchPatientDocumentsApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown[]> {
	const res = await fetch(
		resolveApiUrl(`/api/documents?patientId=${encodeURIComponent(patientId)}`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить реестр документов пациента", "visitApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (obj && Array.isArray(obj.documents)) return obj.documents;
	return Array.isArray(unwrapped) ? unwrapped : [];
}

export async function createPatientConsentApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const { createPatientConsentRawResponse } = await import(
		"../components/documents/services/documentsApiClient"
	);
	const res = await createPatientConsentRawResponse(patientId, payload, {
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Ошибка синхронизации согласия с сервером");
}

export async function bindImagingStudyToVisitApi(
	studyId: string,
	payload: { readonly visitId: string; readonly toothCode?: string | undefined },
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(
		resolveApiUrl(`/api/imaging/studies/${encodeURIComponent(studyId)}/bind-visit`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	await ensureClinicalResponseOk(res, "Не удалось привязать снимок к визиту");
}

export async function fetchVisitImagingStudiesApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown[]> {
	const { raw } = await fetchImagingStudiesRawApi(
		{ patientId },
		{
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const unwrapped = unwrapApiEnvelope(raw);
	return Array.isArray(unwrapped) ? unwrapped : Array.isArray(raw) ? raw : [];
}

export async function fetchPatientPeriodontogramApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown> | null> {
	const res = await fetch(
		resolveApiUrl(`/api/periodontogram/${encodeURIComponent(patientId)}`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (res.status === 404) {
		return null;
	}
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить пародонтограмму пациента", "visitApi");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
}

export async function fetchClinicalAiImagingReportsApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown[]> {
	const headers = buildClinicalReadHeaders(options?.headers);
	const primaryRes = await fetch(resolveApiUrl(`/api/clinical-ai/reports/${encodeURIComponent(patientId)}`), {
		method: "GET",
		headers,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	let raw: unknown;
	if (primaryRes.ok) {
		raw = await readClinicalJsonStrict(primaryRes, "Ошибка загрузки ИИ-отчётов", "visitApi");
	} else {
		const legacyRes = await fetch(
			resolveApiUrl(`/api/integrations/diagnocat/reports/${encodeURIComponent(patientId)}`),
			{
				method: "GET",
				headers,
				...(options?.signal ? { signal: options.signal } : {}),
			},
		);
		raw = await readClinicalJsonStrict(legacyRes, `Ошибка загрузки отчётов (${legacyRes.status})`, "visitApi");
	}
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!obj || !Array.isArray(obj.reports) || ("success" in obj && !obj.success)) {
		throw new HttpResponseError("Ответ сервера не содержит списка отчётов", 502);
	}
	return obj.reports;
}

export async function fetchVisitsQualityControlApi(
	options?: ClinicalRequestOptions,
): Promise<unknown[]> {
	const res = await fetch(resolveApiUrl("/api/visits/quality-control"), {
		method: "GET",
		headers: buildClinicalReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить приемы для проверки", "visitApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (obj && Array.isArray(obj.visits)) return obj.visits;
	return Array.isArray(unwrapped) ? unwrapped : [];
}

export async function updateVisitQualityControlApi(
	visitId: string,
	payload: {
		readonly status: "approved" | "needs_correction";
		readonly cmoRemarks: string;
		readonly defectTags?: readonly string[] | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(resolveApiUrl(`/api/visits/${encodeURIComponent(visitId)}/quality-control`), {
		method: "PUT",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Не удалось обновить статус контроля качества");
}

export async function saveToothStatesBatchForVisitApi(
	patientId: string,
	payload: {
		readonly toothNumbers: readonly number[];
		readonly state: string;
		readonly surfaces?: readonly string[] | undefined;
		readonly resorptionStage?: string | number | undefined;
		readonly mobility?: number | undefined;
		readonly mobilityDegree?: number | undefined;
	},
	options?: ClinicalRequestOptions,
): Promise<void> {
	await saveToothStatesBatchCanonicalApi(
		patientId,
		{
			toothNumbers: payload.toothNumbers,
			state: payload.state,
			...(payload.surfaces !== undefined ? { surfaces: payload.surfaces } : {}),
			...(payload.resorptionStage !== undefined
				? { resorptionStage: Number(payload.resorptionStage) }
				: {}),
			...(payload.mobility !== undefined ? { mobility: payload.mobility } : {}),
			...(payload.mobilityDegree !== undefined
				? { mobilityDegree: payload.mobilityDegree }
				: {}),
		},
		{
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
}

export async function fetchNextFreeAppointmentSlotsApi(
	params: URLSearchParams,
	options?: ClinicalRequestOptions,
): Promise<unknown[]> {
	const res = await fetch(resolveApiUrl(`/api/appointments/next-free-slots?${params.toString()}`), {
		method: "GET",
		headers: buildClinicalReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(
		res,
		`Не удалось загрузить свободные окна врача (${res.status})`,
		"visitApi",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	if (Array.isArray(unwrapped)) return unwrapped;
	const obj = isPlainRecord(raw) ? raw : null;
	if (obj && Array.isArray(obj.data)) return obj.data;
	if (obj && Array.isArray(obj.slots)) return obj.slots;
	return [];
}

export async function createVisitAppointmentApi(
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	return createScheduleAppointment(payload, {
		...(options?.headers ? { headers: headersInitToRecord(options.headers) } : {}),
		...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function fetchPatientRecentVisitSummariesApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown[]> {
	const res = await fetch(
		resolveApiUrl(`/api/patients/${encodeURIComponent(patientId)}/visits/recent-summary`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(
		res,
		`Ошибка загрузки прошлых визитов (${res.status})`,
		"visitApi",
	);
	const unwrapped = unwrapApiEnvelope(raw);
	if (Array.isArray(unwrapped)) return unwrapped;
	const obj = isPlainRecord(raw) ? raw : null;
	if (obj && Array.isArray(obj.data)) return obj.data;
	if (obj && Array.isArray(obj.visits)) return obj.visits;
	return [];
}

export async function fetchVisitAttachmentsApi(
	visitId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown[]> {
	const cleanVisitId = visitId.startsWith("visit-") ? visitId.slice(6) : visitId;
	const res = await fetch(
		resolveApiUrl(`/api/files/visits/${encodeURIComponent(cleanVisitId)}/attachments`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить вложения визита", "visitApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!obj || !Array.isArray(obj.files)) {
		throw new HttpResponseError("Некорректный формат списка вложений визита", 502);
	}
	return obj.files;
}

export async function uploadVisitAttachmentApi(
	visitId: string,
	formData: FormData,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(
		resolveApiUrl(`/api/files/visits/${encodeURIComponent(visitId)}/attachments`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey, {
				omitJsonContentType: true,
			}),
			body: formData,
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(res, "Снимок не загружен", "visitApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	return obj && "file" in obj ? obj.file : unwrapped;
}

export async function registerImplantInstallationApi(
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(resolveApiUrl("/api/clinical/implants/installations"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Сервер не подтвердил регистрацию имплантата");
}

export async function fetchPatientToothStatesForVisitApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown[]> {
	const res = await fetch(
		resolveApiUrl(`/api/patients/${encodeURIComponent(patientId)}/tooth-states`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить зубную формулу пациента", "visitApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (obj && obj.success && Array.isArray(obj.states)) {
		return obj.states;
	}
	if (obj && Array.isArray(obj.states)) {
		return obj.states;
	}
	return [];
}

export async function saveToothEndoProtocolApi(
	patientId: string,
	toothNumber: number,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const { saveToothEndoProtocolApi: saveToothEndoSsot } = await import("./endoApi");
	await saveToothEndoSsot(patientId, toothNumber, payload, options);
}

function stripVisitAdminSecret(extra: HeadersInit | undefined): Record<string, string> {
	const raw = headersInitToRecord(extra);
	const cleaned: Record<string, string> = {};
	for (const [key, value] of Object.entries(raw)) {
		if (key.toLowerCase() === denteAdminSecretHeaderName) continue;
		cleaned[key] = value;
	}
	return cleaned;
}

function formatVisitStatusError(
	status: number,
	payload: unknown,
	fallbackMessage: string,
	overrides?: Partial<Record<number, string>>,
): string {
	const record = isPlainRecord(payload) ? payload : null;
	const serverMsg =
		typeof record?.message === "string" && record.message.trim().length > 0
			? record.message.trim()
			: null;
	if (serverMsg && !/\b(?:HTTP\s*\d{3}|SQL|UUID|JSON|ECONNREFUSED|InternalServerError)\b/i.test(serverMsg)) {
		return serverMsg;
	}
	const overrideMsg = overrides?.[status];
	if (overrideMsg) return overrideMsg;
	if (status === 401) return "Сессия завершена. Войдите в систему снова.";
	if (status === 403) return "Недостаточно прав для выполнения этого действия.";
	if (status === 404) return "Запись не найдена.";
	if (status === 409) return "Данные уже изменились. Обновите экран и повторите попытку.";
	if (status === 422) return "Проверьте заполненные поля и повторите попытку.";
	if (status >= 500) return `${fallbackMessage}. Данные не изменились — повторите попытку позже.`;
	return fallbackMessage;
}

async function readVisitTypedJson<T>(
	res: Response,
	schema: z.ZodType<T>,
	fallbackMessage: string,
	overrides?: Partial<Record<number, string>>,
): Promise<T> {
	if (!res.ok) {
		const errPayload = await readApiErrorPayload(res);
		throw new HttpResponseError(
			formatVisitStatusError(res.status, errPayload, fallbackMessage, overrides),
			res.status,
		);
	}
	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn("[visitApi] Повреждённый ответ сервера", err, { module: "visitApi" });
		throw new HttpResponseError(`${fallbackMessage}. Сервер вернул повреждённый ответ.`, res.status);
	}
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = schema.safeParse(unwrapped);
	if (parsed.success) return parsed.data;
	if (unwrapped !== raw) {
		const rawParsed = schema.safeParse(raw);
		if (rawParsed.success) return rawParsed.data;
	}
	clientLogger.warn("[visitApi] Ответ сервера не соответствует контракту", parsed.error, {
		module: "visitApi",
		status: res.status,
	});
	throw new HttpResponseError(`${fallbackMessage}. Неожиданный формат ответа сервера.`, res.status);
}

export const appointmentVisitSummarySchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		patientId: z.string(),
		appointmentId: z.string(),
		status: z.string(),
		createdAt: z.string(),
		updatedAt: z.string(),
	})
	.passthrough();

export type AppointmentVisitSummary = z.infer<typeof appointmentVisitSummarySchema>;

const appointmentVisitResponseSchema = z
	.object({
		success: z.boolean().optional(),
		visit: appointmentVisitSummarySchema.nullable(),
	})
	.passthrough();

/**
 * Загружает открытый визит, связанный с записью расписания (`GET /api/appointments/:appointmentId/visit`).
 */
export async function fetchVisitByAppointmentApi(
	appointmentId: string,
	options?: ClinicalRequestOptions,
): Promise<AppointmentVisitSummary | null> {
	const res = await fetch(
		resolveApiUrl(`/api/appointments/${encodeURIComponent(appointmentId)}/visit`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(stripVisitAdminSecret(options?.headers)),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readVisitTypedJson(
		res,
		appointmentVisitResponseSchema,
		"Не удалось загрузить приём по записи",
		{
			400: "Проверьте идентификатор записи на приём.",
			403: "Недостаточно прав для просмотра приёма.",
			404: "Запись на приём не найдена.",
		},
	);
	return parsed.visit;
}

export const visitConsumableTransactionSchema = z
	.object({
		id: z.string(),
		organizationId: z.string(),
		itemId: z.string().nullable().optional(),
		inventoryItemId: z.string().nullable().optional(),
		batchId: z.string().nullable().optional(),
		warehouseId: z.string().nullable().optional(),
		visitId: z.string().nullable().optional(),
		transactionType: z.string(),
		qty: z.union([z.string(), z.number()]).nullable().optional(),
		quantityChanged: z.union([z.string(), z.number()]).nullable().optional(),
		unitCostKopecks: z.union([z.string(), z.number(), z.bigint()]).optional(),
		isOverdraft: z.boolean().nullable().optional(),
		userId: z.string().nullable().optional(),
		notes: z.string().nullable().optional(),
		metadata: z.record(z.string(), z.unknown()).nullable().optional(),
		createdAt: z.string(),
	})
	.passthrough();

export type VisitConsumableTransaction = z.infer<typeof visitConsumableTransactionSchema>;

export const visitConsumablesListResponseSchema = z
	.object({
		visitId: z.string(),
		consumables: z.array(visitConsumableTransactionSchema),
		count: z.number().int().nonnegative(),
	})
	.passthrough();

export type VisitConsumablesListResponse = z.infer<typeof visitConsumablesListResponseSchema>;

/**
 * Загружает список списанных расходников по приёму (`GET /api/visits/:visitId/consumables`).
 */
export async function fetchVisitConsumablesApi(
	visitId: string,
	options?: ClinicalRequestOptions,
): Promise<VisitConsumablesListResponse> {
	const res = await fetch(
		resolveApiUrl(`/api/visits/${encodeURIComponent(visitId)}/consumables`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(stripVisitAdminSecret(options?.headers)),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readVisitTypedJson(
		res,
		visitConsumablesListResponseSchema,
		"Не удалось загрузить расходные материалы приёма",
		{
			400: "Проверьте идентификатор приёма.",
			403: "Недостаточно прав для просмотра расходников приёма.",
			404: "Приём не найден.",
		},
	);
}

export interface DeductVisitConsumableItemInput {
	readonly inventoryItemId?: string | undefined;
	readonly id?: string | undefined;
	readonly name?: string | undefined;
	readonly quantity?: number | undefined;
	readonly notes?: string | undefined;
	readonly reason?: string | undefined;
	readonly unitCostRub?: number | undefined;
	readonly unitCostKopecks?: number | undefined;
}

export interface DeductVisitConsumablesPayload {
	readonly items?: readonly DeductVisitConsumableItemInput[] | undefined;
	readonly bundleType?: "standard_kit" | "therapy" | "surgery" | "orthopedic" | "hygiene" | undefined;
	readonly standardKit?: boolean | undefined;
	readonly carpulesCount?: number | undefined;
	readonly drugName?: string | undefined;
	readonly notes?: string | undefined;
	readonly allowOverdraft?: boolean | undefined;
	readonly protocolId?: string | undefined;
}

export const visitConsumablesDeductionResponseSchema = z
	.object({
		success: z.boolean(),
		visitId: z.string().optional(),
		alreadyProcessed: z.boolean().optional(),
		isOverdraft: z.boolean().optional(),
		hasOverdraft: z.boolean().optional(),
		count: z.number().int().nonnegative().optional(),
		items: z.array(z.unknown()).optional(),
		deductions: z.array(z.unknown()).optional(),
		deductedItems: z.array(z.unknown()).optional(),
		warnings: z.array(z.unknown()).optional(),
		warning: z.string().optional(),
		message: z.string().optional(),
	})
	.passthrough();

export type VisitConsumablesDeductionResponse = z.infer<
	typeof visitConsumablesDeductionResponseSchema
>;

/**
 * Списывает расходные материалы по приёму с мягким овердрафтом (`POST /api/visits/:visitId/consumables`).
 */
export async function deductVisitConsumablesApi(
	visitId: string,
	payload: DeductVisitConsumablesPayload,
	options?: ClinicalRequestOptions,
): Promise<VisitConsumablesDeductionResponse> {
	const res = await fetch(
		resolveApiUrl(`/api/visits/${encodeURIComponent(visitId)}/consumables`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(
				stripVisitAdminSecret(options?.headers),
				options?.idempotencyKey,
			),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readVisitTypedJson(
		res,
		visitConsumablesDeductionResponseSchema,
		"Не удалось списать расходные материалы",
		{
			400: "Проверьте список материалов и количество для списания.",
			403: "Недостаточно прав для списания материалов.",
			404: "Приём не найден.",
			409: "Списание по этому запросу уже выполнено.",
			422: "Проверьте параметры списания материалов.",
		},
	);
}

/**
 * Переносит выбранные позиции плана лечения в наряд приёма (`POST /api/visits/:visitId/apply-plan-items`).
 */
export async function applyPlanItemsToVisitApi(
	visitId: string,
	payload: Omit<ApplyPlanItemsToVisitInput, "idempotencyKey">,
	options?: ClinicalRequestOptions,
): Promise<ApplyPlanItemsToVisitResponse> {
	const res = await fetch(
		resolveApiUrl(`/api/visits/${encodeURIComponent(visitId)}/apply-plan-items`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(
				stripVisitAdminSecret(options?.headers),
				options?.idempotencyKey,
			),
			body: JSON.stringify({
				planId: payload.planId,
				itemIds: payload.itemIds,
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readVisitTypedJson(
		res,
		applyPlanItemsToVisitResponseSchema,
		"Не удалось перенести услуги из плана в приём",
		{
			400: "Проверьте выбранный план и позиции для переноса.",
			403: "Недостаточно прав для изменения наряда приёма.",
			404: "Приём, план лечения или выбранные позиции не найдены.",
			409: "Нельзя добавить позиции в аннулированный приём.",
			422: "Протокол приёма подписан или план лечения отклонён.",
		},
	);
}

const completeWorkOrderResponseSchema = z.record(z.string(), z.unknown());

/**
 * Завершает наряд приёма и списывает расходники со склада (`POST /api/visits/:visitId/complete-work-order`).
 */
export async function completeVisitWorkOrderApi(
	visitId: string,
	payload?: { readonly status?: "signed" | "draft" | "voided" | "completed" | "in_progress" | undefined },
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedVisitId = visitId.trim();
	if (!trimmedVisitId) {
		throw new HttpResponseError("Укажите идентификатор приёма.", 400);
	}
	const res = await fetch(
		resolveApiUrl(`/api/visits/${encodeURIComponent(trimmedVisitId)}/complete-work-order`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(
				stripVisitAdminSecret(options?.headers),
				options?.idempotencyKey,
			),
			body: JSON.stringify(payload ?? {}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readVisitTypedJson(
		res,
		completeWorkOrderResponseSchema,
		"Не удалось завершить наряд приёма",
		{
			400: "Проверьте параметры завершения наряда приёма.",
			403: "Недостаточно прав для завершения приёма.",
			404: "Приём не найден.",
			409: "Приём уже закрыт или конфликтует с другим изменением.",
			422: "Не удалось завершить приём: проверьте заполнение протокола.",
		},
	);
}

const visitPhotoProtocolMutationResponseSchema = z
	.object({
		success: z.literal(true),
		protocol: z.record(z.string(), z.unknown()).nullable(),
	})
	.passthrough();

/**
 * Сохраняет фотопротокол конкретного приёма (`POST /api/visits/:visitId/photo-protocol`).
 */
export async function saveVisitPhotoProtocolApi(
	visitId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown> | null> {
	const trimmedVisitId = visitId.trim();
	if (!trimmedVisitId) {
		throw new HttpResponseError("Укажите идентификатор приёма.", 400);
	}
	const res = await fetch(
		resolveApiUrl(`/api/visits/${encodeURIComponent(trimmedVisitId)}/photo-protocol`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(
				stripVisitAdminSecret(options?.headers),
				options?.idempotencyKey,
			),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readVisitTypedJson(
		res,
		visitPhotoProtocolMutationResponseSchema,
		"Не удалось сохранить фотопротокол приёма",
		{
			400: "Проверьте загруженные фотографии и параметры протокола.",
			403: "Недостаточно прав для сохранения фотопротокола.",
			404: "Приём не найден.",
		},
	);
	return parsed.protocol;
}

const visitPerioResponseSchema = z
	.object({
		ok: z.boolean().optional(),
		success: z.boolean().optional(),
		visitId: z.string(),
		patientId: z.string(),
		data: z.unknown(),
	})
	.passthrough();

export type VisitPerioResponse = z.infer<typeof visitPerioResponseSchema>;

export async function fetchVisitPerioApi(
	visitId: string,
	options?: ClinicalRequestOptions,
): Promise<VisitPerioResponse> {
	const trimmedVisitId = visitId.trim();
	if (!trimmedVisitId) {
		throw new HttpResponseError("Укажите идентификатор приёма.", 400);
	}
	const res = await fetch(
		resolveApiUrl(`/api/visits/${encodeURIComponent(trimmedVisitId)}/perio`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(stripVisitAdminSecret(options?.headers)),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readVisitTypedJson(
		res,
		visitPerioResponseSchema,
		"Не удалось загрузить пародонтограмму приёма",
		{
			400: "Проверьте идентификатор приёма.",
			403: "Недостаточно прав для просмотра пародонтограммы.",
			404: "Приём не найден.",
		},
	);
}

export async function saveVisitPerioApi(
	visitId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<VisitPerioResponse> {
	const trimmedVisitId = visitId.trim();
	if (!trimmedVisitId) {
		throw new HttpResponseError("Укажите идентификатор приёма.", 400);
	}
	const res = await fetch(
		resolveApiUrl(`/api/visits/${encodeURIComponent(trimmedVisitId)}/perio`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(
				stripVisitAdminSecret(options?.headers),
				options?.idempotencyKey,
			),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readVisitTypedJson(
		res,
		visitPerioResponseSchema,
		"Не удалось сохранить пародонтограмму приёма",
		{
			400: "Проверьте заполненные измерения пародонтограммы.",
			403: "Недостаточно прав для изменения пародонтограммы.",
			404: "Приём не найден.",
			422: "Протокол приёма подписан и защищён от изменений.",
		},
	);
}

export interface VisitDraftAutosaveRequestOptions extends ClinicalRequestOptions {
	readonly keepalive?: boolean | undefined;
}

/**
 * Канонический PUT /api/visits/:visitId/draft/autosave (SSOT для пайплайна, автосейва, unload keepalive и ортодонтии).
 */
export async function autosaveVisitDraftRawApi(
	visitId: string,
	body: string | Record<string, unknown>,
	options?: VisitDraftAutosaveRequestOptions,
): Promise<Response> {
	const serializedBody = typeof body === "string" ? body : JSON.stringify(body);
	return fetch(resolveApiUrl(`/api/visits/${encodeURIComponent(visitId)}/draft/autosave`), {
		method: "PUT",
		headers: buildClinicalMutationHeaders(
			stripVisitAdminSecret(options?.headers),
			options?.idempotencyKey,
		),
		body: serializedBody,
		...(options?.keepalive ? { keepalive: true } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}
