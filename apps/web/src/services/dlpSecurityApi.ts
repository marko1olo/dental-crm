/**
 * dlpSecurityApi.ts — Единый типизированный HTTP-клиент защиты базы пациентов от выгрузки (SEC-6 DLP SSOT).
 *
 * Покрывает 6 маршрутов владельца клиники:
 * - GET   /api/security/dlp/policy
 * - PUT   /api/security/dlp/policy
 * - GET   /api/security/dlp/incidents
 * - PATCH /api/security/dlp/incidents/:incidentId
 * - POST  /api/security/dlp/export-approvals
 * - POST  /api/security/dlp/export-approvals/challenge
 */

import {
	createExportApprovalResponseSchema,
	dlpIncidentSchema,
	dlpPolicyResponseSchema,
	type CreateExportApprovalRequest,
	type CreateExportApprovalResponse,
	type DlpClinicPolicyUpdate,
	type DlpExportScope,
	type DlpIncident,
	type DlpIncidentPatch,
	type DlpIncidentStatus,
	type DlpPolicyResponse,
} from "@dental/shared";
import { z } from "zod";
import { HttpResponseError } from "../lib/apiResponseHandler";
import {
	buildCleanReadHeaders,
	buildClinicalMutationHeaders,
	buildOptionalQuerySuffix,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ClinicalRequestOptions,
	type ReadApiRequestOptions,
} from "./emrApi";

const dlpIncidentsListResponseSchema = z
	.object({
		ok: z.literal(true).optional(),
		incidents: z.array(dlpIncidentSchema),
	})
	.passthrough();

const dlpIncidentPatchResponseSchema = z
	.object({
		ok: z.literal(true).optional(),
		incident: dlpIncidentSchema,
	})
	.passthrough();

export const dlpExportChallengeResponseSchema = z
	.object({
		ok: z.literal(true),
		expiresInSeconds: z.number().int().positive(),
	})
	.passthrough();

export type DlpExportChallengeResponse = z.infer<
	typeof dlpExportChallengeResponseSchema
>;

export async function fetchDlpPolicyApi(
	options?: ReadApiRequestOptions,
): Promise<DlpPolicyResponse> {
	const res = await fetch("/api/security/dlp/policy", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		dlpPolicyResponseSchema,
		"dlpSecurityApi",
		"правил защиты базы пациентов",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"правил защиты базы пациентов",
				"Настройки защиты базы не найдены.",
			),
	);
}

export async function updateDlpPolicyApi(
	patch: DlpClinicPolicyUpdate,
	options?: ClinicalRequestOptions,
): Promise<DlpPolicyResponse> {
	const res = await fetch("/api/security/dlp/policy", {
		method: "PUT",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(patch),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		dlpPolicyResponseSchema,
		"dlpSecurityApi",
		"сохранения правил защиты базы",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"сохранения правил защиты базы",
				"Не удалось сохранить правила защиты базы.",
			),
	);
}

export async function fetchDlpIncidentsApi(
	params?: {
		readonly status?: DlpIncidentStatus | undefined;
		readonly limit?: number | undefined;
	},
	options?: ReadApiRequestOptions,
): Promise<DlpIncident[]> {
	const searchParams = new URLSearchParams();
	if (params?.status) searchParams.set("status", params.status);
	if (params?.limit !== undefined) searchParams.set("limit", String(params.limit));
	const suffix = buildOptionalQuerySuffix(searchParams);
	const res = await fetch(`/api/security/dlp/incidents${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	const parsed = await readAndValidateJsonResponse(
		res,
		dlpIncidentsListResponseSchema,
		"dlpSecurityApi",
		"журнала инцидентов безопасности",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"журнала инцидентов безопасности",
				"Инциденты безопасности не найдены.",
			),
	);
	return parsed.incidents;
}

export async function resolveDlpIncidentApi(
	incidentId: string,
	patch: DlpIncidentPatch,
	options?: ClinicalRequestOptions,
): Promise<DlpIncident> {
	const trimmed = incidentId.trim();
	if (!trimmed) {
		throw new HttpResponseError("Укажите инцидент безопасности.", 400);
	}
	const res = await fetch(
		`/api/security/dlp/incidents/${encodeURIComponent(trimmed)}`,
		{
			method: "PATCH",
			headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
			body: JSON.stringify(patch),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	const parsed = await readAndValidateJsonResponse(
		res,
		dlpIncidentPatchResponseSchema,
		"dlpSecurityApi",
		"обновления статуса инцидента безопасности",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"обновления статуса инцидента безопасности",
				"Инцидент безопасности не найден.",
			),
	);
	return parsed.incident;
}

export async function requestDlpExportApprovalChallengeApi(
	exportScope: DlpExportScope,
	options?: ClinicalRequestOptions,
): Promise<DlpExportChallengeResponse> {
	const res = await fetch("/api/security/dlp/export-approvals/challenge", {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify({ exportScope }),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		dlpExportChallengeResponseSchema,
		"dlpSecurityApi",
		"запроса кода подтверждения выгрузки",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"запроса кода подтверждения выгрузки",
				"Не удалось отправить код подтверждения выгрузки.",
			),
	);
}

export async function issueDlpExportApprovalApi(
	payload: CreateExportApprovalRequest,
	options?: ClinicalRequestOptions,
): Promise<CreateExportApprovalResponse> {
	const res = await fetch("/api/security/dlp/export-approvals", {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, options?.idempotencyKey),
		body: JSON.stringify(payload),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	return readAndValidateJsonResponse(
		res,
		createExportApprovalResponseSchema,
		"dlpSecurityApi",
		"выдачи разрешения на выгрузку базы",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"выдачи разрешения на выгрузку базы",
				"Не удалось подтвердить разрешение на выгрузку.",
			),
	);
}
