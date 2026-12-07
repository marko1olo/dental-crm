/**
 * v2v5AiBrainApi.ts — Типизированный API-клиент для контура V2–V5 Clinical AI Brain:
 * - Server Undo Ledger (GET/POST /api/agent/undo/:undoBatchId и /items/:ledgerItemId)
 * - Ambient Linked Evidence (GET/POST /api/agent/ambient-evidence)
 * - Doctor Clinical Style Profile (GET/PUT /api/agent/style-profile, POST /recompute)
 * - Radiology HITL Feedback (POST /api/imaging/ai-feedback)
 *
 * Инварианты: 0 any/as T, unwrapApiEnvelope + Zod safeParse, staffToken || clinicToken, Idempotency-Key UUIDv7.
 */

import { z } from "zod";
import {
	aiUndoLedgerItemSummarySchema,
	aiUndoResponseSchema,
	ambientEvidenceItemDtoSchema,
	doctorClinicalStyleProfileSchema,
	generateUuidV7,
	radiologyFeedbackCalibrationSchema,
	type AiUndoLedgerItemSummary,
	type AiUndoMode,
	type AiUndoResponse,
	type AmbientEvidenceCreateBatchRequest,
	type AmbientEvidenceItemDto,
	type DoctorClinicalStyleProfileDto,
	type RadiologyAiFeedbackCreateRequest,
	type RadiologyFeedbackCalibrationResponse,
	type UpdateDoctorClinicalStyleProfileRequest,
} from "@dental/shared";
import {
	HttpResponseError,
	isPlainRecord,
	parseJsonEnvelope,
	readApiErrorPayload,
} from "../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders";
import { resolveApiUrl } from "../../../lib/resolveApiUrl";

export type AiUndoConflictCode =
	| "UndoStateDiverged"
	| "VisitSignedLocked"
	| "InvoicePaymentLocked";

export class AiUndoConflictError extends HttpResponseError {
	public readonly code: AiUndoConflictCode;

	constructor(code: AiUndoConflictCode, message: string) {
		super(message, 409);
		this.name = "AiUndoConflictError";
		this.code = code;
	}
}

const undoBatchListResponseSchema = z.object({
	undoBatchId: z.string(),
	items: z.array(aiUndoLedgerItemSummarySchema),
});

const ambientEvidenceListResponseSchema = z.object({
	visitId: z.string(),
	items: z.array(ambientEvidenceItemDtoSchema),
});

function toConflictCode(raw: unknown): AiUndoConflictCode {
	if (raw === "VisitSignedLocked") return "VisitSignedLocked";
	if (raw === "InvoicePaymentLocked") return "InvoicePaymentLocked";
	return "UndoStateDiverged";
}

function defaultConflictMessageRu(code: AiUndoConflictCode): string {
	if (code === "VisitSignedLocked") {
		return "Приём уже подписан — автоматический откат недоступен.";
	}
	if (code === "InvoicePaymentLocked") {
		return "Счёт уже оплачен — позиция защищена от отката.";
	}
	return "Запись была изменена вручную после действия ассистента — ваш вариант сохранён.";
}

async function parseUndoMutationResponse(
	res: Response,
	fallbackMessage: string,
): Promise<AiUndoResponse> {
	if (res.status === 409) {
		const payload = await readApiErrorPayload(res);
		const rawCode = isPlainRecord(payload) ? payload.error : undefined;
		const code = toConflictCode(rawCode);
		const msg =
			isPlainRecord(payload) && typeof payload.message === "string" && payload.message.trim()
				? payload.message.trim()
				: defaultConflictMessageRu(code);
		throw new AiUndoConflictError(code, msg);
	}
	return parseJsonEnvelope(res, aiUndoResponseSchema, fallbackMessage);
}

export async function fetchUndoBatchItems(
	undoBatchId: string,
	apiBaseUrl?: string | null,
): Promise<{ readonly undoBatchId: string; readonly items: readonly AiUndoLedgerItemSummary[] }> {
	const url = resolveApiUrl(`/api/agent/undo/${encodeURIComponent(undoBatchId)}`, apiBaseUrl);
	const res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers: denteClinicalReadHeaders(),
	});
	return parseJsonEnvelope(
		res,
		undoBatchListResponseSchema,
		"Не удалось загрузить список действий ассистента",
	);
}

export async function executeUndoBatch(
	undoBatchId: string,
	options: {
		readonly mode?: AiUndoMode | undefined;
		readonly reason?: string | undefined;
		readonly apiBaseUrl?: string | null | undefined;
	} = {},
): Promise<AiUndoResponse> {
	const url = resolveApiUrl(`/api/agent/undo/${encodeURIComponent(undoBatchId)}`, options.apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({
			mode: options.mode ?? "batch_safe",
			...(options.reason ? { reason: options.reason } : {}),
		}),
	});
	return parseUndoMutationResponse(res, "Не удалось отменить пакет действий");
}

export async function executeUndoLedgerItem(
	undoBatchId: string,
	ledgerItemId: string,
	options: {
		readonly mode?: AiUndoMode | undefined;
		readonly reason?: string | undefined;
		readonly apiBaseUrl?: string | null | undefined;
	} = {},
): Promise<AiUndoResponse> {
	const url = resolveApiUrl(
		`/api/agent/undo/${encodeURIComponent(undoBatchId)}/items/${encodeURIComponent(ledgerItemId)}`,
		options.apiBaseUrl,
	);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({
			mode: options.mode ?? "batch_strict",
			...(options.reason ? { reason: options.reason } : {}),
		}),
	});
	return parseUndoMutationResponse(res, "Не удалось отменить выбранный шаг");
}

export async function fetchVisitAmbientEvidence(
	visitId: string,
	apiBaseUrl?: string | null,
): Promise<readonly AmbientEvidenceItemDto[]> {
	const url = resolveApiUrl(
		`/api/agent/ambient-evidence?visitId=${encodeURIComponent(visitId)}`,
		apiBaseUrl,
	);
	const res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers: denteClinicalReadHeaders(),
	});
	const parsed = await parseJsonEnvelope(
		res,
		ambientEvidenceListResponseSchema,
		"Не удалось загрузить источники диктовки",
	);
	return parsed.items;
}

export async function submitVisitAmbientEvidenceBatch(
	input: AmbientEvidenceCreateBatchRequest,
	apiBaseUrl?: string | null,
): Promise<readonly AmbientEvidenceItemDto[]> {
	const url = resolveApiUrl("/api/agent/ambient-evidence", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	const parsed = await parseJsonEnvelope(
		res,
		ambientEvidenceListResponseSchema,
		"Не удалось сохранить ссылки на цитаты диктовки",
	);
	return parsed.items;
}

export async function fetchDoctorClinicalStyleProfile(
	apiBaseUrl?: string | null,
): Promise<DoctorClinicalStyleProfileDto> {
	const url = resolveApiUrl("/api/agent/style-profile", apiBaseUrl);
	const res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers: denteClinicalReadHeaders(),
	});
	return parseJsonEnvelope(
		res,
		doctorClinicalStyleProfileSchema,
		"Не удалось загрузить профиль клинического стиля врача",
	);
}

export async function updateDoctorClinicalStyleProfile(
	patch: UpdateDoctorClinicalStyleProfileRequest,
	apiBaseUrl?: string | null,
): Promise<DoctorClinicalStyleProfileDto> {
	const url = resolveApiUrl("/api/agent/style-profile", apiBaseUrl);
	const res = await fetch(url, {
		method: "PUT",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(patch),
	});
	return parseJsonEnvelope(
		res,
		doctorClinicalStyleProfileSchema,
		"Не удалось сохранить профиль клинического стиля",
	);
}

export async function recomputeDoctorClinicalStyleProfile(
	apiBaseUrl?: string | null,
): Promise<DoctorClinicalStyleProfileDto> {
	const url = resolveApiUrl("/api/agent/style-profile/recompute", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({}),
	});
	return parseJsonEnvelope(
		res,
		doctorClinicalStyleProfileSchema,
		"Не удалось обновить стиль из истории приёмов",
	);
}

export async function submitRadiologyAiFeedback(
	input: RadiologyAiFeedbackCreateRequest,
	apiBaseUrl?: string | null,
): Promise<RadiologyFeedbackCalibrationResponse> {
	const url = resolveApiUrl("/api/imaging/ai-feedback", apiBaseUrl);
	const res = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(input),
	});
	return parseJsonEnvelope(
		res,
		radiologyFeedbackCalibrationSchema,
		"Не удалось сохранить отметку по снимку",
	);
}
