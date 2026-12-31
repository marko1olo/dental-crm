/**
 * patientsApi.ts — Единый типизированный HTTP-транспорт картотеки пациентов DENTE CRM (H-9 / W10 SSOT).
 *
 * Инварианты:
 * - Авторизация строго через `denteClinicalReadHeaders` / `denteClinicalMutationHeaders` (`staffToken || clinicToken`),
 *   0 вызовов `denteAdminSecretRequestHeaders` и 0 заголовков `x-dente-admin-secret`.
 * - Каждая мутация (`POST` / `PUT` / `PATCH` / `DELETE`) несёт RFC 9562 UUIDv7 `Idempotency-Key`.
 * - Честный разбор ответа: строгая проверка `res.ok`, `unwrapApiEnvelope`, валидаторы/type-guards
 *   и `readApiErrorMessage` — никаких тихих `.catch(() => null/[])` и ложных успехов при 4xx/5xx.
 */

import {
	generateUuidV7,
	imagingStudySchema,
	patientFieldRequirementsSchema,
	patientSchema,
	revealPhoneResponseSchema,
	type ImagingStudy,
	type Patient,
	type PatientFieldRequirements,
	type RevealPhoneRequest,
	type RevealPhoneResponse,
} from "@dental/shared";
import { z } from "zod";
import {
	buildExportHttpError,
	formatScopedOperationError,
	HttpResponseError,
	isPlainRecord,
	parseContentDispositionFilename,
	readApiErrorMessage,
	readApiErrorPayload,
	readJsonPayloadStrict,
	unwrapApiEnvelope,
	type ExportStreamResult,
} from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	stripForbiddenAdminSecret,
} from "../lib/denteRequestHeaders";
import { clientLogger } from "./logging/clientLogger";
import {
	fetchLabOrdersRequest,
	patchLabOrderStatusRequest,
} from "./labOrdersApi";
import {
	buildCleanReadHeaders,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "./emrApi";

export interface PatientsRequestOptions {
	readonly headers?: HeadersInit | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly apiUrlPrefix?: string | undefined;
}

export class PatientConflictError extends HttpResponseError {
	public readonly duplicateData: unknown;

	constructor(message: string, status: number, duplicateData: unknown) {
		super(message, status, { code: "PATIENT_CONFLICT" });
		this.name = "PatientConflictError";
		this.duplicateData = duplicateData;
	}
}

export class PatientNoShowInsufficientHistoryError extends HttpResponseError {
	public readonly consideredAppointments: number;

	constructor(message: string, consideredAppointments: number) {
		super(message, 422, { code: "INSUFFICIENT_HISTORY" });
		this.name = "PatientNoShowInsufficientHistoryError";
		this.consideredAppointments = consideredAppointments;
	}
}

export function buildPatientsReadHeaders(
	extra?: HeadersInit | undefined,
): Record<string, string> {
	return denteClinicalReadHeaders({
		Accept: "application/json",
		...stripForbiddenAdminSecret(extra),
	});
}

export function buildPatientsMutationHeaders(
	extra?: HeadersInit | undefined,
	idempotencyKey?: string | undefined,
	options?: { readonly omitJsonContentType?: boolean | undefined },
): Record<string, string> {
	const cleaned = stripForbiddenAdminSecret(extra);
	const merged: Record<string, string> = {
		Accept: "application/json",
		...(options?.omitJsonContentType ? {} : { "Content-Type": "application/json" }),
		...cleaned,
	};
	const resolvedIdempotency =
		idempotencyKey?.trim() ||
		cleaned["Idempotency-Key"]?.trim() ||
		generateUuidV7();
	merged["Idempotency-Key"] = resolvedIdempotency;
	return denteClinicalMutationHeaders(merged);
}

// ============================================================================
// 1. PATIENTS SEARCH, CREATE & PROFILE PERSISTENCE
// ============================================================================

export interface PatientSearchCandidate {
	readonly id: string;
	readonly fullName: string;
	readonly phone?: string | null | undefined;
	readonly birthDate?: string | null | undefined;
}

export async function searchPatientsList(
	search: string,
	limit = 10,
	options?: PatientsRequestOptions,
): Promise<PatientSearchCandidate[]> {
	const qs = new URLSearchParams({
		...(search.trim() ? { search: search.trim() } : {}),
		limit: String(limit),
	});
	const fetcher = options?.fetchImpl ?? fetch;
	const prefix = options?.apiUrlPrefix ? options.apiUrlPrefix.replace(/\/+$/, "") : "";
	const res = await fetcher(`${prefix}/api/patients?${qs.toString()}`, {
		method: "GET",
		headers: buildPatientsReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось выполнить поиск пациентов");
	const unwrapped = unwrapApiEnvelope(raw);
	const rows = Array.isArray(unwrapped)
		? unwrapped
		: isPlainRecord(unwrapped) && Array.isArray(unwrapped.patients)
			? unwrapped.patients
			: isPlainRecord(unwrapped) && Array.isArray(unwrapped.items)
				? unwrapped.items
				: [];

	const results: PatientSearchCandidate[] = [];
	for (const row of rows) {
		if (!isPlainRecord(row)) continue;
		if (typeof row.id !== "string" || typeof row.fullName !== "string") continue;
		results.push({
			id: row.id,
			fullName: row.fullName,
			...(typeof row.phone === "string" || row.phone === null ? { phone: row.phone } : {}),
			...(typeof row.birthDate === "string" || row.birthDate === null ? { birthDate: row.birthDate } : {}),
		});
	}
	return results;
}

export async function createPatientRecord(
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<Record<string, unknown>> {
	const fetcher = options?.fetchImpl ?? fetch;
	const prefix = options?.apiUrlPrefix ? options.apiUrlPrefix.replace(/\/+$/, "") : "";
	const res = await fetcher(`${prefix}/api/patients`, {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const errorBody = await readApiErrorPayload(res);
		let errorMsg = `Ошибка создания пациента (${res.status})`;
		if (isPlainRecord(errorBody)) {
			const rawMsg = Reflect.get(errorBody, "message");
			if (typeof rawMsg === "string" && rawMsg.trim()) {
				errorMsg = rawMsg;
			}
		}
		throw new PatientConflictError(errorMsg, res.status, errorBody);
	}
	const raw = await readJsonPayloadStrict(res, "Ошибка создания пациента");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function updatePatientCoreRecord(
	patientId: string,
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<Patient | null> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}`, {
		method: "PUT",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Ошибка сохранения данных пациента");
	const candidate = unwrapApiEnvelope(raw);
	const parsed = patientSchema.safeParse(candidate);
	if (parsed.success) return parsed.data;
	clientLogger.warn("[patientsApi] Ответ сохранения данных пациента не соответствует схеме", undefined, {
		module: "PatientsApi",
	});
	throw new HttpResponseError(
		"Ошибка сохранения данных пациента: некорректный ответ сервера",
		res.status,
	);
}

export async function updatePatientAdministrativeProfileRawRequest(
	patientId: string,
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<Response> {
	const fetcher = options?.fetchImpl ?? fetch;
	return fetcher(
		`/api/patients/${encodeURIComponent(patientId)}/administrative-profile`,
		{
			method: "PUT",
			headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
}

export async function updatePatientAdministrativeProfileRecord(
	patientId: string,
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<Patient | null> {
	const res = await updatePatientAdministrativeProfileRawRequest(
		patientId,
		payload,
		options,
	);
	const raw = await readJsonPayloadStrict(
		res,
		"Ошибка сохранения административного профиля",
	);
	const candidate = unwrapApiEnvelope(raw);
	const parsed = patientSchema.safeParse(candidate);
	if (parsed.success) return parsed.data;
	clientLogger.warn("[patientsApi] Ответ сохранения административного профиля не соответствует схеме", undefined, {
		module: "PatientsApi",
	});
	throw new HttpResponseError(
		"Ошибка сохранения административного профиля: некорректный ответ сервера",
		res.status,
	);
}

// ============================================================================
// 2. PATIENT FIELD REQUIREMENTS (MARKETING CONFIG)
// ============================================================================

export async function fetchPatientFieldRequirementsApi(
	options?: PatientsRequestOptions,
): Promise<PatientFieldRequirements> {
	const res = await fetch("/api/marketing/patient-field-requirements", {
		method: "GET",
		headers: buildPatientsReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось загрузить настройки полей карты");
	const candidate = unwrapApiEnvelope(raw);
	const parsed = patientFieldRequirementsSchema.safeParse(candidate);
	if (!parsed.success) {
		clientLogger.warn("[patientsApi] Ответ настроек полей карты не соответствует схеме", {
			issues: parsed.error.issues.slice(0, 3),
		}, {
			module: "PatientsApi",
		});
		throw new HttpResponseError(
			"Не удалось загрузить настройки полей карты: некорректный ответ сервера",
			res.status,
		);
	}
	return parsed.data;
}

export async function updatePatientFieldRequirementsApi(
	requirements: PatientFieldRequirements,
	options?: PatientsRequestOptions,
): Promise<PatientFieldRequirements> {
	const res = await fetch("/api/marketing/patient-field-requirements", {
		method: "PUT",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(requirements),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось сохранить настройки полей карты");
	const unwrapped = unwrapApiEnvelope(raw);
	const reqPayload = isPlainRecord(unwrapped)
		? Reflect.get(unwrapped, "requirements") ?? unwrapped
		: unwrapped;
	const parsed = patientFieldRequirementsSchema.safeParse(reqPayload);
	if (!parsed.success) {
		clientLogger.warn("[patientsApi] Ответ сохранения настроек полей карты не соответствует схеме", {
			issues: parsed.error.issues.slice(0, 3),
		}, {
			module: "PatientsApi",
		});
		throw new HttpResponseError(
			"Не удалось сохранить настройки полей карты: некорректный ответ сервера",
			res.status,
		);
	}
	return parsed.data;
}

// ============================================================================
// 3. RECORDS, PHOTOS, ATTACHMENTS, RECLAMATIONS & TOOTH STATES
// ============================================================================

export async function fetchPatientClinicalRecordsApi(
	patientId: string,
	options?: PatientsRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/records`, {
		method: "GET",
		headers: buildPatientsReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось загрузить историю приёмов");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function fetchPatientPhotosApi(
	patientId: string,
	options?: PatientsRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/photos`, {
		method: "GET",
		headers: buildPatientsReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Ошибка загрузки фото");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function fetchPatientAttachmentsRawApi(
	patientId: string,
	options?: PatientsRequestOptions,
): Promise<{ readonly ok: boolean; readonly status: number; readonly rawText: string }> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/attachments`, {
		method: "GET",
		headers: buildPatientsReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const rawText = await res.text();
	return { ok: res.ok, status: res.status, rawText };
}

export async function uploadPatientAttachmentRawApi(
	patientId: string,
	formData: FormData,
	options?: PatientsRequestOptions,
): Promise<{ readonly ok: boolean; readonly status: number; readonly rawText: string }> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/attachments`, {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey, {
			omitJsonContentType: true,
		}),
		body: formData,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const rawText = await res.text();
	return { ok: res.ok, status: res.status, rawText };
}

export async function fetchPatientReclamationsApi(
	patientId: string,
	options?: PatientsRequestOptions,
): Promise<unknown[]> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/reclamations`, {
		method: "GET",
		headers: buildPatientsReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось загрузить рекламации пациента");
	const unwrapped = unwrapApiEnvelope(raw);
	return Array.isArray(unwrapped) ? unwrapped : [];
}

export async function createPatientReclamationApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/reclamations`, {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Ошибка сохранения рекламации");
	return unwrapApiEnvelope(raw);
}

export async function fetchPatientToothStatesRawApi(
	patientId: string,
	options?: PatientsRequestOptions,
): Promise<Record<string, unknown> | null> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/tooth-states`, {
		method: "GET",
		headers: buildPatientsReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		// 404 — honest "no data yet"; any other failure must not masquerade as an empty formula (8bi).
		if (res.status === 404) return null;
		const errorMessage = await readApiErrorMessage(res, "Не удалось загрузить состояния зубов");
		throw new HttpResponseError(errorMessage, res.status);
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
}

// ============================================================================
// 4. ARCHIVE / BLACKLIST & RELATIONSHIPS
// ============================================================================

export async function applyPatientArchiveOrBlacklistApi(
	patientId: string,
	isBlacklisted: boolean,
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<{ readonly ok: boolean; readonly status: number; readonly data: Record<string, unknown> }> {
	const endpoint = isBlacklisted
		? `/api/patients/${encodeURIComponent(patientId)}/archive`
		: `/api/patients/${encodeURIComponent(patientId)}/archive-status`;
	const res = await fetch(endpoint, {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		return { ok: false, status: res.status, data: {} };
	}
	const raw: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(raw);
	const base = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
	return {
		ok: true,
		status: res.status,
		data: {
			...base,
			...(isPlainRecord(raw) && raw.success === true ? { success: true } : {}),
		},
	};
}

export async function fetchPatientRelationshipsRawApi(
	patientId: string,
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/relationships`, {
		method: "GET",
		headers: buildPatientsReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readJsonPayloadStrict(res, "Не удалось загрузить семейные связи");
}

export async function updatePatientRelationshipApi(
	patientId: string,
	relationshipId: string,
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<void> {
	const res = await fetch(
		`/api/patients/${encodeURIComponent(patientId)}/relationships/${encodeURIComponent(relationshipId)}`,
		{
			method: "PATCH",
			headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Ошибка сохранения родственной связи");
		throw new HttpResponseError(msg, res.status);
	}
}

export async function createPatientRelationshipApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<{ readonly conflict: boolean }> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/relationships`, {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (res.status === 409) {
		return { conflict: true };
	}
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Ошибка связывания пациентов");
		throw new HttpResponseError(msg, res.status);
	}
	return { conflict: false };
}

export async function deletePatientRelationshipApi(
	patientId: string,
	relationshipId: string,
	options?: PatientsRequestOptions,
): Promise<{ readonly deletedRelationId: string }> {
	const trimmedPatientId = patientId.trim();
	const trimmedRelationId = relationshipId.trim();
	if (!trimmedPatientId || !trimmedRelationId) {
		throw new HttpResponseError("Укажите пациента и родственную связь для удаления.", 400);
	}
	const res = await fetch(
		`/api/patients/${encodeURIComponent(trimmedPatientId)}/relationships/${encodeURIComponent(trimmedRelationId)}`,
		{
			method: "DELETE",
			headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey, {
				omitJsonContentType: true,
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readJsonPayloadStrict(res, "Не удалось удалить родственную связь");
	const unwrapped = unwrapApiEnvelope(raw);
	const obj = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
	if (!obj || obj.success !== true) {
		throw new HttpResponseError(
			"Не удалось удалить родственную связь: некорректный ответ сервера.",
			res.status,
		);
	}
	const deletedRelationId =
		typeof obj.deletedRelationId === "string" && obj.deletedRelationId.trim()
			? obj.deletedRelationId
			: trimmedRelationId;
	return { deletedRelationId };
}

// ============================================================================
// 5. COMMUNICATIONS (CONSENTS & MESSENGERS)
// ============================================================================

export async function fetchCommunicationConsentsRawApi(
	patientId: string,
	options?: PatientsRequestOptions,
): Promise<{ readonly ok: boolean; readonly status: number; readonly rawText: string }> {
	const res = await fetch(`/api/communications/consents/${encodeURIComponent(patientId)}`, {
		method: "GET",
		headers: buildPatientsReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const rawText = await res.text();
	return { ok: res.ok, status: res.status, rawText };
}

export async function saveCommunicationConsentsRawApi(
	patientId: string,
	entries: readonly Record<string, unknown>[],
	options?: PatientsRequestOptions,
): Promise<{ readonly ok: boolean; readonly status: number; readonly rawText: string }> {
	const res = await fetch(`/api/communications/consents/${encodeURIComponent(patientId)}`, {
		method: "PUT",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ entries }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const rawText = await res.text();
	return { ok: res.ok, status: res.status, rawText };
}

export async function sendPatientMessengerRawApi(
	params: {
		readonly patientId: string;
		readonly channel: "whatsapp" | "max" | "telegram";
		readonly message: string;
	},
	options?: PatientsRequestOptions,
): Promise<{ readonly ok: boolean; readonly status: number; readonly rawText: string }> {
	if (params.channel === "telegram") {
		const { sendInboxMessageRawResponseApi } = await import("./communicationsApi");
		const res = await sendInboxMessageRawResponseApi(
			params.patientId,
			{ message: params.message, channel: "telegram" },
			{
				headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
				...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
				...(options?.signal ? { signal: options.signal } : {}),
			},
		);
		const rawText = await res.text();
		return { ok: res.ok, status: res.status, rawText };
	}

	const endpoint =
		params.channel === "whatsapp" ? "/api/whatsapp/send" : "/api/max/send";
	const res = await fetch(endpoint, {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ patientId: params.patientId, message: params.message }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const rawText = await res.text();
	return { ok: res.ok, status: res.status, rawText };
}

// ============================================================================
// 6. FAMILY WALLET, TAX CERTIFICATES & BILLING/DEPOSIT
// ============================================================================

export async function fetchPatientFamilyGroupRawApi(
	patientId: string,
	options?: PatientsRequestOptions,
): Promise<{ readonly notFound: boolean; readonly payload: unknown }> {
	const res = await fetch(`/api/finance/family/patient/${encodeURIComponent(patientId)}`, {
		method: "GET",
		headers: buildPatientsReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (res.status === 404) {
		return { notFound: true, payload: null };
	}
	const payload = await readJsonPayloadStrict(res, "Не удалось загрузить данные семейного счёта");
	return { notFound: false, payload };
}

export async function fetchFamilyWalletHistoryRawApi(
	familyGroupId: string,
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await fetch(`/api/finance/family/${encodeURIComponent(familyGroupId)}/history`, {
		method: "GET",
		headers: buildPatientsReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readJsonPayloadStrict(res, "Не удалось загрузить историю семейного счёта");
}

export async function createFamilyGroupApi(
	payload: { readonly name: string; readonly headPatientId: string },
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await fetch("/api/finance/family", {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readJsonPayloadStrict(res, "Ошибка создания семьи");
}

const familyGroupRecordSchema = z
	.object({
		id: z.string(),
		name: z.string(),
		headPatientId: z.string().nullable().optional(),
		primaryPatientId: z.string().nullable().optional(),
		balance: z.union([z.string(), z.number()]).optional(),
		balanceKopecks: z.union([z.string(), z.number(), z.bigint()]).optional(),
	})
	.passthrough();

export type FamilyGroupRecord = z.infer<typeof familyGroupRecordSchema>;

const deleteFamilyGroupResponseSchema = z
	.object({ success: z.literal(true) })
	.passthrough();

export interface UpdateFamilyGroupPayload {
	readonly name?: string | undefined;
	readonly headPatientId?: string | null | undefined;
	readonly memberPatientIds?: readonly string[] | undefined;
}

export async function updateFamilyGroup(
	id: string,
	payload: UpdateFamilyGroupPayload,
	options?: PatientsRequestOptions,
): Promise<FamilyGroupRecord> {
	const body: Record<string, unknown> = {};
	if (payload.name !== undefined) body.name = payload.name.trim();
	if (payload.headPatientId !== undefined) body.headPatientId = payload.headPatientId;
	if (payload.memberPatientIds !== undefined) body.memberPatientIds = payload.memberPatientIds;

	const res = await fetch(`/api/finance/family/${encodeURIComponent(id)}`, {
		method: "PUT",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(body),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось обновить семейную группу");
	const candidate = unwrapApiEnvelope(raw);
	const parsed = familyGroupRecordSchema.safeParse(candidate);
	if (parsed.success) return parsed.data;
	if (candidate !== raw) {
		const rawParsed = familyGroupRecordSchema.safeParse(raw);
		if (rawParsed.success) return rawParsed.data;
	}
	clientLogger.warn("[patientsApi] Ответ обновления семейной группы не соответствует схеме", undefined, {
		module: "PatientsApi",
	});
	throw new HttpResponseError(
		"Не удалось обновить семейную группу: некорректный ответ сервера",
		res.status,
	);
}

export async function deleteFamilyGroup(
	id: string,
	options?: PatientsRequestOptions,
): Promise<{ readonly success: true }> {
	const res = await fetch(`/api/finance/family/${encodeURIComponent(id)}`, {
		method: "DELETE",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey, {
			omitJsonContentType: true,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось удалить семейную группу");
	const candidate = unwrapApiEnvelope(raw);
	const parsed = deleteFamilyGroupResponseSchema.safeParse(candidate);
	if (parsed.success) return { success: true };
	if (candidate !== raw) {
		const rawParsed = deleteFamilyGroupResponseSchema.safeParse(raw);
		if (rawParsed.success) return { success: true };
	}
	clientLogger.warn("[patientsApi] Ответ удаления семейной группы не соответствует схеме", undefined, {
		module: "PatientsApi",
	});
	throw new HttpResponseError(
		"Не удалось удалить семейную группу: некорректный ответ сервера",
		res.status,
	);
}

export interface PatientsExportOptions extends PatientsRequestOptions {
	readonly approvalToken?: string | undefined;
}

export async function exportPatientsStream(
	format: "csv" | "json" | "pdf" = "csv",
	options?: PatientsExportOptions,
): Promise<ExportStreamResult> {
	const accept =
		format === "pdf"
			? "application/pdf"
			: format === "csv"
				? "text/csv"
				: "application/json";
	const extraHeaders: Record<string, string> = {
		Accept: accept,
		...stripForbiddenAdminSecret(options?.headers),
	};
	if (options?.approvalToken?.trim()) {
		extraHeaders["X-Dlp-Export-Approval"] = options.approvalToken.trim();
	}
	const query = `?format=${encodeURIComponent(format)}`;
	const res = await fetch(`/api/export/patients${query}`, {
		method: "GET",
		headers: buildPatientsReadHeaders(extraHeaders),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		throw await buildExportHttpError(
			res,
			"списка пациентов",
			"Не удалось выгрузить список пациентов",
		);
	}
	const contentType = res.headers.get("content-type") ?? accept;
	const filename = parseContentDispositionFilename(
		res.headers.get("content-disposition"),
		`patients-export.${format}`,
	);
	const dlpSha256 = res.headers.get("x-dlp-export-sha256") ?? undefined;
	return {
		stream: res.body,
		filename,
		contentType,
		...(dlpSha256 ? { dlpSha256 } : {}),
		response: res,
	};
}

export async function addFamilyMemberApi(
	familyGroupId: string,
	payload: { readonly patientId: string; readonly canSpendFamilyWallet: boolean },
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await fetch(`/api/finance/family/${encodeURIComponent(familyGroupId)}/members`, {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readJsonPayloadStrict(res, "Ошибка добавления члена семьи");
}

export async function removeFamilyMemberApi(
	familyGroupId: string,
	memberPatientId: string,
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await fetch(
		`/api/finance/family/${encodeURIComponent(familyGroupId)}/members/${encodeURIComponent(memberPatientId)}`,
		{
			method: "DELETE",
			headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readJsonPayloadStrict(res, "Ошибка исключения из семьи");
}

export async function updateFamilyPermissionsBatchApi(
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<boolean> {
	const res = await fetch("/api/finance/family/permissions", {
		method: "PATCH",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return res.ok;
}

export async function topupFamilyWalletApi(
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await fetch("/api/finance/family/topup", {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readJsonPayloadStrict(res, "Ошибка пополнения");
}

export async function spendFamilyWalletApi(
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await fetch("/api/finance/family/pay", {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readJsonPayloadStrict(res, "Ошибка списания");
}

export async function fetchFamilyTaxCertificatesApi(
	familyGroupId: string,
	taxYear: number,
	options?: PatientsRequestOptions,
): Promise<unknown[]> {
	const res = await fetch(
		`/api/finance/family/${encodeURIComponent(familyGroupId)}/tax-certificates?taxYear=${taxYear}`,
		{
			method: "GET",
			headers: buildPatientsReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readJsonPayloadStrict(res, "Не удалось загрузить справки");
	const unwrapped = unwrapApiEnvelope(raw);
	if (isPlainRecord(unwrapped) && Array.isArray(unwrapped.certificates)) {
		return unwrapped.certificates;
	}
	return [];
}

export async function fetchPatientBillingPaymentsApi(
	patientId: string,
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await fetch(
		`/api/billing/payments?patientId=${encodeURIComponent(patientId)}`,
		{
			method: "GET",
			headers: buildPatientsReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readJsonPayloadStrict(res, "Ошибка загрузки истории операций аванса");
}

export async function createFinancePaymentApi(
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await fetch("/api/finance/payments", {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readJsonPayloadStrict(res, "Ошибка проведения финансовой операции");
}

export async function createCashboxRefundResponseApi(
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<Response> {
	const fetcher = options?.fetchImpl ?? fetch;
	const prefix = options?.apiUrlPrefix ? options.apiUrlPrefix.replace(/\/+$/, "") : "";
	return fetcher(`${prefix}/api/cashbox/refund`, {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function createCashboxRefundApi(
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await createCashboxRefundResponseApi(payload, options);
	return readJsonPayloadStrict(res, "Ошибка списания аванса");
}

// ============================================================================
// 7. TREATMENT PLANS, INSURANCE, RADIOLOGY, LAB ORDERS & NO-SHOW
// ============================================================================

export async function fetchPatientTreatmentPlansRawApi(
	patientId: string,
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const headers = buildPatientsReadHeaders(options?.headers);
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/treatment-plans`, {
		method: "GET",
		headers,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (res.ok) {
		return readJsonPayloadStrict(res, "Ошибка загрузки планов лечения");
	}
	if (res.status !== 404 && res.status !== 405 && res.status !== 501) {
		const msg = await readApiErrorMessage(res, `Ошибка загрузки планов лечения: HTTP ${res.status}`);
		throw new HttpResponseError(msg, res.status);
	}
	const altRes = await fetch(`/api/treatment-plans/patient/${encodeURIComponent(patientId)}`, {
		method: "GET",
		headers,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!altRes.ok) {
		const msg = await readApiErrorMessage(altRes, `Ошибка загрузки планов лечения: HTTP ${altRes.status}`);
		throw new HttpResponseError(msg, altRes.status);
	}
	return readJsonPayloadStrict(altRes, "Ошибка загрузки планов лечения");
}

export async function fetchInsuranceContractsApi(
	options?: PatientsRequestOptions,
): Promise<Array<{ readonly id: string; readonly companyName: string; readonly insurerKey?: string | undefined }>> {
	const res = await fetch("/api/insurance/contracts", {
		method: "GET",
		headers: buildPatientsReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось загрузить список договоров ДМС");
	const data = unwrapApiEnvelope(raw);
	if (!Array.isArray(data)) return [];
	const list: Array<{ id: string; companyName: string; insurerKey?: string | undefined }> = [];
	for (const item of data) {
		if (isPlainRecord(item) && "id" in item && "companyName" in item) {
			list.push({
				id: String(item.id),
				companyName: String(item.companyName),
				insurerKey: item.insurerKey ? String(item.insurerKey) : undefined,
			});
		}
	}
	return list;
}

export async function fetchPatientImagingStudiesApi(
	patientId: string,
	options?: PatientsRequestOptions,
): Promise<ImagingStudy[]> {
	const { fetchImagingStudiesRawApi } = await import("./imagingApi");
	const { raw } = await fetchImagingStudiesRawApi(
		{ patientId },
		{
			headers: buildPatientsReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const data = unwrapApiEnvelope(raw);
	if (!Array.isArray(data)) return [];
	return data
		.map((item) => imagingStudySchema.safeParse(item))
		.filter((r): r is { success: true; data: ImagingStudy } => r.success)
		.map((r) => r.data);
}

export async function fetchLabOrdersRawApi(
	patientId?: string | undefined,
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await fetchLabOrdersRequest(
		{ patientId },
		{
			headers: buildPatientsReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readJsonPayloadStrict(res, "Не удалось загрузить заказы ЗТЛ");
}

export async function patchLabOrderStatusApi(
	orderId: string,
	payload: Record<string, unknown>,
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await patchLabOrderStatusRequest(orderId, payload, {
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		idempotencyKey: options?.idempotencyKey,
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readJsonPayloadStrict(res, "Ошибка изменения статуса наряда ЗТЛ");
}

export async function deleteLabOrderApi(
	orderId: string,
	options?: PatientsRequestOptions,
): Promise<void> {
	const res = await fetch(`/api/lab/orders/${encodeURIComponent(orderId)}`, {
		method: "DELETE",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `Ошибка удаления (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
}

export async function predictPatientNoShowRiskRawApi(
	patientId: string,
	options?: PatientsRequestOptions,
): Promise<unknown> {
	const res = await fetch("/api/ai/predict-no-show", {
		method: "POST",
		headers: buildPatientsReadHeaders({
			"Content-Type": "application/json",
			...stripForbiddenAdminSecret(options?.headers),
		}),
		body: JSON.stringify({ patientId }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	if (res.status === 422) {
		let considered = 0;
		const payload = await readApiErrorPayload(res);
		const unwrapped = unwrapApiEnvelope(payload);
		if (isPlainRecord(unwrapped) && typeof unwrapped.consideredAppointments === "number") {
			considered = unwrapped.consideredAppointments;
		}
		throw new PatientNoShowInsufficientHistoryError("Недостаточно истории визитов", considered);
	}
	return readJsonPayloadStrict(res, "Не удалось рассчитать статистику визитов");
}

function formatPatientOperationError(
	status: number,
	payload: unknown,
	fallbackMessage: string,
	overrides?: Partial<Record<number, string>>,
): string {
	return formatScopedOperationError(status, payload, fallbackMessage, {
		overrides,
		defaults: {
			unauthorized: "Требуется вход сотрудника клиники.",
			forbidden: "Недостаточно прав для выполнения этого действия.",
			notFound: "Пациент не найден.",
			conflict: "Данные уже изменились. Обновите карточку и повторите попытку.",
			unprocessable: "Проверьте переданные данные и повторите попытку.",
			rateLimited: "Достигнут лимит запросов. Повторите попытку позже.",
		},
	});
}

async function parsePatientTypedResponse<T>(
	res: Response,
	schema: z.ZodType<T>,
	fallbackMessage: string,
	overrides?: Partial<Record<number, string>>,
): Promise<T> {
	if (!res.ok) {
		const errPayload = await readApiErrorPayload(res);
		throw new HttpResponseError(
			formatPatientOperationError(res.status, errPayload, fallbackMessage, overrides),
			res.status,
		);
	}
	let raw: unknown;
	try {
		raw = await res.json();
	} catch (err: unknown) {
		clientLogger.warn("[patientsApi] Повреждённый ответ сервера", err, {
			module: "PatientsApi",
		});
		throw new HttpResponseError(`${fallbackMessage}. Сервер вернул повреждённый ответ.`, res.status);
	}
	const unwrapped = unwrapApiEnvelope(raw);
	const parsed = schema.safeParse(unwrapped);
	if (parsed.success) return parsed.data;
	if (unwrapped !== raw) {
		const rawParsed = schema.safeParse(raw);
		if (rawParsed.success) return rawParsed.data;
	}
	throw new HttpResponseError(`${fallbackMessage}. Неожиданный формат ответа сервера.`, res.status);
}

const unarchivePatientResponseSchema = z
	.object({ success: z.literal(true) })
	.passthrough();

/**
 * Восстанавливает карту пациента из архива (`POST /api/patients/:patientId/unarchive`).
 */
export async function unarchivePatientApi(
	patientId: string,
	options?: PatientsRequestOptions,
): Promise<{ readonly success: true }> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/unarchive`, {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey, {
			omitJsonContentType: true,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await parsePatientTypedResponse(
		res,
		unarchivePatientResponseSchema,
		"Не удалось вернуть карту пациента из архива",
		{
			400: "Проверьте идентификатор пациента.",
			403: "Возвращать карты из архива могут администраторы, врачи или руководство клиники.",
			404: "Пациент не найден.",
		},
	);
	return { success: true };
}

/**
 * Раскрывает телефон пациента или запускает звонок через АТС с журналом доступа (`POST /api/patients/:id/reveal-phone`).
 */
export async function revealPatientPhoneApi(
	patientId: string,
	payload: RevealPhoneRequest,
	options?: PatientsRequestOptions,
): Promise<RevealPhoneResponse> {
	const body: Record<string, unknown> = {
		reason: payload.reason,
		mode: payload.mode,
		...(payload.clinicId !== undefined ? { clinicId: payload.clinicId } : {}),
	};
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/reveal-phone`, {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(body),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parsePatientTypedResponse(
		res,
		revealPhoneResponseSchema,
		"Не удалось показать номер телефона пациента",
		{
			400: "Укажите причину просмотра телефона.",
			403: "Недостаточно прав для просмотра номера телефона.",
			404: "Пациент не найден.",
			429: "Превышен часовой лимит открытия чужих карт. Ваше расписание работает как обычно.",
		},
	);
}

export const familyGroupListItemSchema = z
	.object({
		id: z.string(),
		name: z.string(),
		balance: z.union([z.string(), z.number()]).optional(),
		balanceKopecks: z.union([z.string(), z.number(), z.bigint()]).optional(),
		headPatientId: z.string().nullable().optional(),
		organizationId: z.string().optional(),
		createdAt: z.string().nullable().optional(),
		updatedAt: z.string().nullable().optional(),
		headPatientName: z.string().nullable().optional(),
		headPatientPhone: z.string().nullable().optional(),
	})
	.passthrough();

export type FamilyGroupListItem = z.infer<typeof familyGroupListItemSchema>;

const familyGroupsListSchema = z.array(familyGroupListItemSchema);

/**
 * Загружает список семейных групп клиники с поиском (`GET /api/finance/family`).
 */
export async function fetchFamilyGroupsApi(
	search?: string | undefined,
	options?: PatientsRequestOptions,
): Promise<FamilyGroupListItem[]> {
	const trimmed = search?.trim();
	const qs = trimmed ? `?search=${encodeURIComponent(trimmed)}` : "";
	const res = await fetch(`/api/finance/family${qs}`, {
		method: "GET",
		headers: buildPatientsReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return parsePatientTypedResponse(
		res,
		familyGroupsListSchema,
		"Не удалось загрузить семейные группы",
		{
			400: "Проверьте строку поиска семейных групп.",
			403: "Недостаточно прав для просмотра семейных счетов.",
		},
	);
}

export const patientTaskTicketSchema = z
	.object({
		id: z.string(),
		patientId: z.string(),
		assignedToId: z.string().nullable(),
		title: z.string(),
		description: z.string().nullable(),
		status: z.enum(["pending", "in_progress", "completed", "cancelled"]),
		priority: z.string(),
		createdAt: z.string(),
	})
	.passthrough();

export const patientTaskTicketsListSchema = z.array(patientTaskTicketSchema);

export type PatientTaskTicketDto = z.infer<typeof patientTaskTicketSchema>;

function fallbackPatientTicketsError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"списка задач по карте пациента",
		"Пациент не найден или список задач недоступен.",
	);
}

export async function fetchPatientTicketsApi(
	patientId: string,
	options?: ReadApiRequestOptions,
): Promise<PatientTaskTicketDto[]> {
	const trimmedPatientId = patientId.trim();
	if (!trimmedPatientId) {
		throw new HttpResponseError("Укажите идентификатор пациента.", 400);
	}
	const res = await fetch(
		`/api/patients/${encodeURIComponent(trimmedPatientId)}/tickets`,
		{
			method: "GET",
			headers: buildCleanReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);

	return readAndValidateJsonResponse(
		res,
		patientTaskTicketsListSchema,
		"patientsApi",
		"списка задач по карте пациента",
		fallbackPatientTicketsError,
	);
}

export type PatientTaskTicketPriority = "low" | "normal" | "high" | "urgent";

export interface CreatePatientTicketInput {
	readonly title: string;
	readonly description?: string | null | undefined;
	readonly assignedToId: string;
	readonly priority?: PatientTaskTicketPriority | undefined;
}

export async function createPatientTicketApi(
	patientId: string,
	input: CreatePatientTicketInput,
	options?: PatientsRequestOptions,
): Promise<PatientTaskTicketDto> {
	const trimmedPatientId = patientId.trim();
	const trimmedTitle = input.title.trim();
	const trimmedAssigneeId = input.assignedToId.trim();
	if (!trimmedPatientId) {
		throw new HttpResponseError("Укажите идентификатор пациента.", 400);
	}
	if (!trimmedTitle) {
		throw new HttpResponseError("Напишите, что нужно сделать в поручении.", 400);
	}
	if (!trimmedAssigneeId) {
		throw new HttpResponseError("Выберите ответственного сотрудника.", 400);
	}
	const payload = {
		title: trimmedTitle,
		assignedToId: trimmedAssigneeId,
		...(input.description !== undefined
			? { description: input.description === null ? null : input.description.trim() || null }
			: {}),
		...(input.priority !== undefined ? { priority: input.priority } : {}),
	};
	const res = await fetch(
		`/api/patients/${encodeURIComponent(trimmedPatientId)}/tickets`,
		{
			method: "POST",
			headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		patientTaskTicketSchema,
		"patientsApi",
		"создания поручения по карте пациента",
		(statusCode) =>
			statusCode === 400
				? "Проверьте поля поручения: нужны название задачи и ответственный сотрудник."
				: statusCode === 401
					? "Войдите в систему, чтобы создать поручение."
					: statusCode === 403
						? "Недостаточно прав для создания поручения по карте пациента."
						: statusCode === 404
							? "Пациент не найден в этой клинике."
							: statusCode >= 500
								? "Не удалось создать поручение из-за сбоя сервера. Повторите попытку."
								: "Не удалось создать поручение по карте пациента. Повторите попытку.",
	);
}

export async function updatePatientTicketStatusApi(
	patientId: string,
	ticketId: string,
	status: "completed" | "pending",
	options?: PatientsRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedPatientId = patientId.trim();
	const trimmedTicketId = ticketId.trim();
	if (!trimmedPatientId || !trimmedTicketId) {
		throw new HttpResponseError("Укажите идентификаторы пациента и задачи.", 400);
	}
	const res = await fetch(
		`/api/patients/${encodeURIComponent(trimmedPatientId)}/tickets/${encodeURIComponent(trimmedTicketId)}`,
		{
			method: "PUT",
			headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify({ status }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readJsonPayloadStrict(res, "Не удалось обновить статус задачи по карте пациента");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function deletePatientTicketApi(
	patientId: string,
	ticketId: string,
	options?: PatientsRequestOptions,
): Promise<void> {
	const trimmedPatientId = patientId.trim();
	const trimmedTicketId = ticketId.trim();
	if (!trimmedPatientId || !trimmedTicketId) {
		throw new HttpResponseError("Укажите идентификаторы пациента и задачи.", 400);
	}
	const res = await fetch(
		`/api/patients/${encodeURIComponent(trimmedPatientId)}/tickets/${encodeURIComponent(trimmedTicketId)}`,
		{
			method: "DELETE",
			headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey, {
				omitJsonContentType: true,
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось удалить задачу по карте пациента");
		throw new HttpResponseError(msg, res.status);
	}
}

export async function updatePatientReclamationStatusApi(
	patientId: string,
	reclamationId: string,
	status: "resolved" | "under_review",
	options?: PatientsRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedPatientId = patientId.trim();
	const trimmedReclamationId = reclamationId.trim();
	if (!trimmedPatientId || !trimmedReclamationId) {
		throw new HttpResponseError("Укажите идентификаторы пациента и обращения.", 400);
	}
	const res = await fetch(
		`/api/patients/${encodeURIComponent(trimmedPatientId)}/reclamations/${encodeURIComponent(trimmedReclamationId)}`,
		{
			method: "PUT",
			headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify({ status }),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readJsonPayloadStrict(res, "Не удалось обновить статус обращения пациента");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function deletePatientReclamationApi(
	patientId: string,
	reclamationId: string,
	options?: PatientsRequestOptions,
): Promise<void> {
	const trimmedPatientId = patientId.trim();
	const trimmedReclamationId = reclamationId.trim();
	if (!trimmedPatientId || !trimmedReclamationId) {
		throw new HttpResponseError("Укажите идентификаторы пациента и обращения.", 400);
	}
	const res = await fetch(
		`/api/patients/${encodeURIComponent(trimmedPatientId)}/reclamations/${encodeURIComponent(trimmedReclamationId)}`,
		{
			method: "DELETE",
			headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey, {
				omitJsonContentType: true,
			}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось удалить обращение пациента");
		throw new HttpResponseError(msg, res.status);
	}
}

export async function createPatientConsentShareLinkApi(
	patientId: string,
	payload: {
		readonly kind?: string | undefined;
		readonly title?: string | undefined;
		readonly visitId?: string | undefined;
		readonly channel?: "sms" | "telegram" | "vk" | "max" | "whatsapp" | "qr" | undefined;
		readonly phone?: string | undefined;
	},
	options?: PatientsRequestOptions,
): Promise<Record<string, unknown>> {
	const trimmedPatientId = patientId.trim();
	if (!trimmedPatientId) {
		throw new HttpResponseError("Укажите идентификатор пациента.", 400);
	}
	const res = await fetch(
		`/api/patients/${encodeURIComponent(trimmedPatientId)}/consents/share-link`,
		{
			method: "POST",
			headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readJsonPayloadStrict(res, "Не удалось создать ссылку для подписания согласия");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}

export async function inviteRecallCandidateApi(
	payload: {
		readonly patientId: string;
		readonly channel: string;
		readonly body: string;
		readonly warrantyCycleId?: string | undefined;
		readonly noticeStage?: string | undefined;
	},
	options?: PatientsRequestOptions,
): Promise<Record<string, unknown>> {
	const res = await fetch("/api/patients/recall-candidates/invite", {
		method: "POST",
		headers: buildPatientsMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readJsonPayloadStrict(res, "Не удалось отправить приглашение на профилактический осмотр");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : {};
}
