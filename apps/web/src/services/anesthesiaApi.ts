/**
 * anesthesiaApi.ts — Канонический HTTP-клиент модуля анестезиологии и быстрого списания карпул (W12A SSOT).
 */

import { generateUuidV7 } from "@dental/shared";
import { z } from "zod";
import { HttpResponseError } from "../lib/apiResponseHandler";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import {
	buildClinicalMutationHeaders,
	buildStandardReadErrorMessage,
	ensureClinicalResponseOk,
	readAndValidateJsonResponse,
	type ClinicalRequestOptions,
} from "./emrApi";

export interface QuickWriteoffCarpulesInput {
	readonly visitId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly count: number;
	readonly drugId?: string | undefined;
	readonly needleName?: string | undefined;
	readonly needlesCount?: number | undefined;
}

export interface QuickWriteoffAntishockInput {
	readonly visitId?: string | null | undefined;
	readonly scenarioId?: string | undefined;
	readonly notes?: string | undefined;
}

export async function quickWriteoffCarpulesApi(
	params: QuickWriteoffCarpulesInput,
	options?: ClinicalRequestOptions,
): Promise<void> {
	if (params.count <= 0) return;
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch(resolveApiUrl("/api/inventory/quick-writeoff-carpules"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, idempotencyKey),
		body: JSON.stringify({
			visitId: params.visitId || null,
			patientId: params.patientId || null,
			carpulesCount: params.count,
			drugName: params.drugId || "Артикаин 1:200к",
			...(params.needleName !== undefined ? { needleName: params.needleName } : {}),
			needlesCount: params.needlesCount ?? (params.count > 0 ? 1 : 0),
			notes: `Списание ${params.count} карпул (${params.drugId || "Артикаин"}) у кресла`,
			idempotencyKey,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Не удалось списать карпулы анестетика");
}

export async function quickWriteoffEmergencyAntishockApi(
	params?: QuickWriteoffAntishockInput,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch(resolveApiUrl("/api/inventory/quick-writeoff-emergency-antishock"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, idempotencyKey),
		body: JSON.stringify({
			...(params?.visitId !== undefined ? { visitId: params.visitId || null } : {}),
			scenarioId: params?.scenarioId || "anaphylactic_shock",
			notes: params?.notes || "Экстренное списание укладки «Антишок» у кресла",
			idempotencyKey,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Не удалось зафиксировать списание укладки «Антишок»");
}

export async function createAnesthesiaLogApi(
	patientId: string | null | undefined,
	payload: Record<string, unknown>,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const endpoint = patientId
		? `/api/anesthesia/patients/${encodeURIComponent(patientId)}/logs`
		: "/api/anesthesia/logs";
	const res = await fetch(resolveApiUrl(endpoint), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, idempotencyKey),
		credentials: options?.credentials ?? "include",
		body: JSON.stringify({
			...payload,
			idempotencyKey,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Не удалось сохранить запись об анестезии");
}

const deleteAnesthesiaLogResponseSchema = z
	.object({
		success: z.literal(true),
		deletedId: z.string(),
		storno: z
			.object({
				carpulesReturned: z.number(),
			})
			.passthrough()
			.optional(),
	})
	.passthrough();

export type DeleteAnesthesiaLogResult = z.infer<typeof deleteAnesthesiaLogResponseSchema>;

export async function deleteAnesthesiaLogApi(
	logId: string,
	options?: ClinicalRequestOptions,
): Promise<DeleteAnesthesiaLogResult> {
	const trimmedId = logId.trim();
	if (!trimmedId) {
		throw new HttpResponseError("Укажите идентификатор записи анестезии.", 400);
	}
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const res = await fetch(
		resolveApiUrl(`/api/anesthesia/logs/${encodeURIComponent(trimmedId)}`),
		{
			method: "DELETE",
			headers: buildClinicalMutationHeaders(options?.headers, idempotencyKey),
			...(options?.credentials ? { credentials: options.credentials } : {}),
			...(options?.signal ? { signal: options.signal } : {}),
		},
	);
	return readAndValidateJsonResponse(
		res,
		deleteAnesthesiaLogResponseSchema,
		"anesthesiaApi",
		"удаления записи анестезии",
		(status) =>
			buildStandardReadErrorMessage(
				status,
				"удаления записи анестезии",
				"Запись анестезии не найдена.",
			),
	);
}
