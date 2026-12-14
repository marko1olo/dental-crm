/**
 * orthodonticsApi.ts — Канонический HTTP-клиент ортодонтической студии, ТРГ и домашнего фотоконтроля (W12A SSOT).
 */

import { generateUuidV7 } from "@dental/shared";
import { HttpResponseError, isPlainRecord, readApiErrorMessage, unwrapApiEnvelope } from "../lib/apiResponseHandler";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import {
	buildClinicalMutationHeaders,
	buildClinicalReadHeaders,
	type ClinicalRequestOptions,
	ensureClinicalResponseOk,
	readClinicalJsonStrict,
} from "./emrApi";

export interface PortalOrthoCheckinInput {
	readonly clinicSlug?: string | null | undefined;
	readonly portalToken: string;
	readonly payload: Record<string, unknown>;
	readonly idempotencyKey?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}

export async function submitPortalOrthoCheckinApi(input: PortalOrthoCheckinInput): Promise<void> {
	const path = input.clinicSlug
		? `/api/portal/${encodeURIComponent(input.clinicSlug)}/ortho/checkins`
		: "/api/portal/ortho/checkins";
	const res = await fetch(resolveApiUrl(path), {
		method: "POST",
		headers: {
			Accept: "application/json",
			"Content-Type": "application/json",
			Authorization: `Bearer ${input.portalToken}`,
			"Idempotency-Key": input.idempotencyKey?.trim() || generateUuidV7(),
		},
		body: JSON.stringify(input.payload),
		...(input.signal ? { signal: input.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Не удалось отправить фотоотчёт врачу");
}

export async function requestCephCriticAdvisoryApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/ceph-critic`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readClinicalJsonStrict(res, "Не удалось выполнить проверку разметки ТРГ", "orthodonticsApi");
}

export async function saveCephAnalysisV2Api(
	patientId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<{ analysisId?: string | undefined; raw: unknown }> {
	const res = await fetch(resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/ceph-analyses`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const raw = await readClinicalJsonStrict(res, "Не удалось сохранить расчёт ТРГ", "orthodonticsApi");
	const unwrapped = unwrapApiEnvelope(raw);
	const analysisId =
		isPlainRecord(unwrapped) && isPlainRecord(unwrapped.analysis) && typeof unwrapped.analysis.id === "string"
			? unwrapped.analysis.id
			: undefined;
	return { ...(analysisId ? { analysisId } : {}), raw };
}

export async function exportOrthoTimelapseApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/timelapse/export`), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Не удалось сформировать таймлапс");
}

export async function fetchOrthoRemoteInboxApi(
	status = "pending_review",
	options?: ClinicalRequestOptions,
): Promise<unknown[]> {
	const res = await fetch(
		resolveApiUrl(`/api/orthodontics/remote-inbox?status=${encodeURIComponent(status)}`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить входящие фотоотчёты", "orthodonticsApi");
	const unwrapped = unwrapApiEnvelope(raw);
	return Array.isArray(unwrapped) ? unwrapped : [];
}

export async function submitOrthoRemoteVerdictApi(
	checkinId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(
		resolveApiUrl(`/api/orthodontics/remote-inbox/${encodeURIComponent(checkinId)}/verdict`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	await ensureClinicalResponseOk(res, "Не удалось сохранить решение по фотоотчёту");
}

export async function saveCephAnalysisStudyApi(
	patientId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<unknown> {
	const res = await fetch(
		resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/ceph-analysis`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readClinicalJsonStrict(res, "Не удалось сохранить цефалометрический анализ", "orthodonticsApi");
}

export async function fetchPatientCephAnalysisStudyApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<unknown | null> {
	const res = await fetch(
		resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/ceph-analysis`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (res.status === 404) {
		return null;
	}
	return readClinicalJsonStrict(res, "Не удалось загрузить цефалометрический анализ", "orthodonticsApi");
}

export async function postOrthodonticsActionApi(
	patientId: string,
	actionPath: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const normalizedAction = actionPath.replace(/^\/+/, "");
	const res = await fetch(
		resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/${normalizedAction}`),
		{
			method: "POST",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(payload),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, `Ошибка сервера (${res.status})`);
		throw new HttpResponseError(msg, res.status);
	}
}

export async function autosaveVisitDraftFromOrthoApi(
	visitId: string,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const res = await fetch(resolveApiUrl(`/api/visits/${encodeURIComponent(visitId)}/draft/autosave`), {
		method: "PUT",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Не удалось сохранить черновик ортодонтического визита");
}

export async function fetchPatientOrthoProgressApi(
	patientId: string,
	options?: ClinicalRequestOptions,
): Promise<Record<string, unknown> | null> {
	const res = await fetch(
		resolveApiUrl(`/api/orthodontics/${encodeURIComponent(patientId)}/progress`),
		{
			method: "GET",
			headers: buildClinicalReadHeaders(options?.headers),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	if (res.status === 404) {
		return null;
	}
	const raw = await readClinicalJsonStrict(res, "Не удалось загрузить ортодонтический прогресс", "orthodonticsApi");
	const unwrapped = unwrapApiEnvelope(raw);
	return isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
}
