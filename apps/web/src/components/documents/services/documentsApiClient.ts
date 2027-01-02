/**
 * apps/web/src/components/documents/services/documentsApiClient.ts
 *
 * Единый типизированный API-клиент модуля документов, согласий, налогового вычета и УКЭП (SSOT).
 * Инкапсулирует все HTTP-вызовы (denteClinical*Headers, Idempotency-Key UUIDv7, parseJsonEnvelope,
 * readApiErrorMessage) — ноль прямых fetch() в UI-компонентах и хуках (Мандаты 8be, 8bi, 8bo).
 */

import { generateUuidV7, type Patient } from "@dental/shared";
import {
	isPlainRecord,
	parseJsonEnvelope,
	readApiErrorMessage,
	safeReadJsonRecord,
	toPlainRecordOrNull,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders";

export interface PatientConsentsResponse {
	readonly consents?: ReadonlyArray<{ kind?: string; grantedAt?: string }> | undefined;
}

export interface UkepApiDocumentItem {
	readonly id: string;
	readonly title?: string | null | undefined;
	readonly kind?: string | null | undefined;
	readonly createdAt?: string | null | undefined;
	readonly issuedSnapshotSha256?: string | null | undefined;
	readonly cryptoSignaturePkcs7?: string | null | undefined;
	readonly signatureAttestation?: {
		readonly staffFullName?: string | null | undefined;
	} | null | undefined;
	readonly doctorSignedAt?: string | null | undefined;
	readonly issuedAt?: string | null | undefined;
	readonly doctorCertSubject?: string | null | undefined;
	readonly doctorCertSerial?: string | null | undefined;
}

export interface JsonMutationResult {
	readonly ok: boolean;
	readonly status: number;
	readonly data: Record<string, unknown> | null;
	readonly raw: Record<string, unknown> | null;
	readonly errorMessage: string | null;
}

export interface DocumentSnapshotOutcome {
	readonly status: "saved" | "pending_retry" | "skipped" | null;
	readonly warning: string | null;
}

const DEFAULT_SNAPSHOT_PENDING_RETRY_WARNING =
	"Документ подписан, но архивная копия для печати временно не записалась на диск. Повторите выгрузку позже.";

export function readDocumentSnapshotOutcome(payload: unknown): DocumentSnapshotOutcome {
	const unwrapped = unwrapApiEnvelope(payload);
	const record =
		toPlainRecordOrNull(unwrapped) ??
		toPlainRecordOrNull(payload);
	if (!record) {
		return { status: null, warning: null };
	}
	const rawStatus = record.snapshotStatus;
	const status: DocumentSnapshotOutcome["status"] =
		rawStatus === "saved" || rawStatus === "pending_retry" || rawStatus === "skipped"
			? rawStatus
			: null;
	const rawWarning =
		typeof record.snapshotWarning === "string" && record.snapshotWarning.trim().length > 0
			? record.snapshotWarning.trim()
			: null;
	if (status === "pending_retry") {
		return {
			status,
			warning: rawWarning ?? DEFAULT_SNAPSHOT_PENDING_RETRY_WARNING,
		};
	}
	return { status, warning: rawWarning };
}

function isPatientPayload(value: unknown): value is Patient {
	if (!isPlainRecord(value)) return false;
	return typeof value.id === "string" && typeof value.fullName === "string";
}

function isPatientConsentsResponse(value: unknown): value is PatientConsentsResponse {
	if (!isPlainRecord(value)) return false;
	if ("consents" in value && value.consents !== undefined && !Array.isArray(value.consents)) {
		return false;
	}
	return true;
}

function isTaxPreviewPayload(value: unknown): value is Record<string, unknown> {
	return isPlainRecord(value);
}

function isUkepDocumentsListResponse(
	value: unknown,
): value is { readonly documents?: readonly UkepApiDocumentItem[] | undefined } {
	if (!isPlainRecord(value)) return false;
	if ("documents" in value && value.documents !== undefined && !Array.isArray(value.documents)) {
		return false;
	}
	return true;
}

export async function fetchPatientRecordById(
	patientId: string,
	signal?: AbortSignal,
): Promise<Patient | null> {
	const trimmedId = patientId.trim();
	if (!trimmedId) return null;
	const res = await fetch(`/api/patients/${encodeURIComponent(trimmedId)}`, {
		headers: denteClinicalReadHeaders(),
		...(signal ? { signal } : {}),
	});
	if (res.status === 404) {
		return null;
	}
	const parsed = await parseJsonEnvelope(
		res,
		(val: unknown): val is Patient | { patient: Patient } =>
			isPatientPayload(val) || (isPlainRecord(val) && isPatientPayload(val.patient)),
		"Не удалось загрузить данные пациента",
	);
	if (isPatientPayload(parsed)) return parsed;
	return parsed.patient;
}

export async function fetchPatientConsents(
	patientId: string,
	signal?: AbortSignal,
): Promise<PatientConsentsResponse> {
	const res = await fetch(`/api/patients/${encodeURIComponent(patientId)}/consents`, {
		headers: denteClinicalReadHeaders(),
		...(signal ? { signal } : {}),
	});
	return parseJsonEnvelope(
		res,
		isPatientConsentsResponse,
		"Не удалось загрузить согласия пациента",
	);
}

export function buildPatientConsentsEndpoint(patientId: string): string {
	return `/api/patients/${encodeURIComponent(patientId)}/consents`;
}

export async function createPatientConsentRawResponse(
	patientId: string,
	payload: Record<string, unknown>,
	options?: {
		readonly headers?: Record<string, string> | undefined;
		readonly idempotencyKey?: string | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<Response> {
	return fetch(`/api/patients/${encodeURIComponent(patientId)}/consents`, {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			...(options?.headers ?? {}),
			"Idempotency-Key": options?.idempotencyKey?.trim() || generateUuidV7(),
		}),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function createPatientConsentMutationApi(
	patientId: string,
	payload: Record<string, unknown>,
	idempotencyKey: string = generateUuidV7(),
): Promise<JsonMutationResult> {
	const res = await createPatientConsentRawResponse(patientId, payload, { idempotencyKey });
	const raw = await safeReadJsonRecord(res, "documentsApiClient");
	const unwrapped = raw ? toPlainRecordOrNull(unwrapApiEnvelope(raw)) ?? raw : null;
	if (!res.ok) {
		const msg =
			(typeof raw?.message === "string" && raw.message.trim()) ||
			(typeof unwrapped?.message === "string" && unwrapped.message.trim()) ||
			null;
		return {
			ok: false,
			status: res.status,
			data: unwrapped,
			raw,
			errorMessage: msg,
		};
	}
	return {
		ok: true,
		status: res.status,
		data: unwrapped,
		raw,
		errorMessage: null,
	};
}

export async function fetchTaxDeductionPreview(
	patientId: string,
	taxYear: number,
	signal?: AbortSignal,
): Promise<Record<string, unknown>> {
	const res = await fetch(
		`/api/documents/tax-deduction/preview/${encodeURIComponent(patientId)}?year=${taxYear}`,
		{
			headers: denteClinicalReadHeaders(),
			...(signal ? { signal } : {}),
		},
	);
	return parseJsonEnvelope(
		res,
		isTaxPreviewPayload,
		"Не удалось загрузить платежи для налоговой справки",
	);
}

export async function postDocumentMutation(
	endpoint: string,
	payload: unknown,
	idempotencyKey: string = generateUuidV7(),
): Promise<JsonMutationResult> {
	const res = await fetch(endpoint, {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": idempotencyKey,
		}),
		body: JSON.stringify(payload),
	});
	const raw = await safeReadJsonRecord(res, "documentsApiClient");
	const unwrapped = raw ? toPlainRecordOrNull(unwrapApiEnvelope(raw)) ?? raw : null;
	if (!res.ok) {
		const msg =
			(typeof raw?.message === "string" && raw.message.trim()) ||
			(typeof unwrapped?.message === "string" && unwrapped.message.trim()) ||
			null;
		return {
			ok: false,
			status: res.status,
			data: unwrapped,
			raw,
			errorMessage: msg,
		};
	}
	return {
		ok: true,
		status: res.status,
		data: unwrapped,
		raw,
		errorMessage: null,
	};
}

export async function fetchUkepDocumentsList(
	patientId?: string | null,
	signal?: AbortSignal,
): Promise<readonly UkepApiDocumentItem[]> {
	const queryParam = patientId ? `?patientId=${encodeURIComponent(patientId)}` : "";
	const res = await fetch(`/api/documents${queryParam}`, {
		headers: denteClinicalReadHeaders(),
		...(signal ? { signal } : {}),
	});
	const parsed = await parseJsonEnvelope(
		res,
		isUkepDocumentsListResponse,
		"Не удалось загрузить документы для подписания",
	);
	return parsed.documents ?? [];
}

export async function postUkepDocumentSignature(
	documentId: string,
	payload: Record<string, unknown>,
	idempotencyKey: string = generateUuidV7(),
): Promise<Response> {
	return fetch(`/api/documents/${encodeURIComponent(documentId)}/sign-ukep`, {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": idempotencyKey,
		}),
		body: JSON.stringify(payload),
	});
}

export async function postPepDocumentSignature(
	documentId: string,
	payload: Record<string, unknown>,
	idempotencyKey: string = generateUuidV7(),
): Promise<Record<string, unknown>> {
	const res = await fetch(`/api/documents/${encodeURIComponent(documentId)}/signature`, {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": idempotencyKey,
		}),
		body: JSON.stringify(payload),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось сохранить электронную подпись в системе");
		throw new Error(msg);
	}
	return (await safeReadJsonRecord(res, "documentsApiClient")) ?? {};
}

export async function fetchIssuedDocumentPdfResponse(
	documentId: string,
): Promise<Response> {
	return fetch(`/api/documents/${encodeURIComponent(documentId)}/pdf`, {
		headers: denteClinicalReadHeaders(),
	});
}
