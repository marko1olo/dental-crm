/**
 * emergencyApi.ts — Канонический HTTP-клиент модуля неотложной помощи (W12A SSOT).
 *
 * Отправляет списание укладки «Антишок» напрямую в POST /api/inventory/quick-writeoff-emergency-antishock,
 * соблюдая строгий Zod-контракт бэкенда (visitId/patientName/doctorName/notes) и UUIDv7 Idempotency-Key в заголовке.
 */

import { generateUuidV7 } from "@dental/shared";
import { resolveApiUrl } from "../lib/resolveApiUrl";
import {
	buildClinicalMutationHeaders,
	ensureClinicalResponseOk,
	type ClinicalRequestOptions,
} from "./emrApi";

export interface WriteoffEmergencyAntishockKitParams {
	readonly scenarioId: string;
	readonly notes: string;
	readonly visitId?: string | null | undefined;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
}

export async function writeoffEmergencyAntishockKitApi(
	params: WriteoffEmergencyAntishockKitParams,
	options?: ClinicalRequestOptions,
): Promise<void> {
	const idempotencyKey = options?.idempotencyKey?.trim() || generateUuidV7();
	const trimmedNotes = params.notes.trim();
	const trimmedScenario = params.scenarioId.trim();
	const effectiveNotes =
		trimmedNotes ||
		(trimmedScenario
			? `Экстренное списание укладки «Антишок» (${trimmedScenario})`
			: "Экстренное списание укладки «Антишок» у кресла");
	const res = await fetch(resolveApiUrl("/api/inventory/quick-writeoff-emergency-antishock"), {
		method: "POST",
		headers: buildClinicalMutationHeaders(options?.headers, idempotencyKey),
		body: JSON.stringify({
			...(params.visitId !== undefined ? { visitId: params.visitId || null } : {}),
			...(params.patientName !== undefined ? { patientName: params.patientName } : {}),
			...(params.doctorName !== undefined ? { doctorName: params.doctorName } : {}),
			notes: effectiveNotes,
		}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
	await ensureClinicalResponseOk(res, "Не удалось зафиксировать списание укладки «Антишок»");
}
