/**
 * visitApi.ts — Канонический HTTP-клиент клинического визита (согласия, ДМС, контроль качества, пародонт, вложения, хирургия, одонтограмма) (W12A SSOT).
 */

import { HttpResponseError, isPlainRecord, unwrapApiEnvelope } from "../lib/apiResponseHandler";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import {
	buildClinicalMutationHeaders,
	buildClinicalReadHeaders,
	type ClinicalRequestOptions,
	ensureClinicalResponseOk,
	headersInitToRecord,
	readClinicalJsonStrict,
} from "./emrApi";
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
	const res = await fetch(
		resolveApiUrl(`/api/patients/${encodeURIComponent(patientId)}/consents`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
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
	const res = await fetch(
		resolveApiUrl(`/api/imaging/studies?patientId=${encodeURIComponent(patientId)}`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить снимки с сервера", "visitApi");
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
	const res = await fetch(
		resolveApiUrl(`/api/patients/${encodeURIComponent(patientId)}/tooth-states/batch`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	await ensureClinicalResponseOk(res, "Не удалось сохранить состояние зубной формулы");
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
	const res = await fetch(
		resolveApiUrl(`/api/patients/${encodeURIComponent(patientId)}/tooth-states/${toothNumber}/endo`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	await ensureClinicalResponseOk(res, "Не удалось сохранить протокол каналов на сервере");
}
