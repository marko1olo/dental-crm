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
import {
	buildCleanReadHeaders,
	buildOptionalQuerySuffix,
	buildStandardReadErrorMessage,
	readAndValidateJsonResponse,
	type ReadApiRequestOptions,
} from "../../../services/emrApi";

export type AiUndoConflictCode =
	| "UndoStateDiverged"
	| "VisitSignedLocked"
	| "InvoicePaymentLocked"
	| "AppointmentHasVisitsLocked";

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
	if (raw === "AppointmentHasVisitsLocked") return "AppointmentHasVisitsLocked";
	return "UndoStateDiverged";
}

function defaultConflictMessageRu(code: AiUndoConflictCode): string {
	if (code === "VisitSignedLocked") {
		return "Приём уже подписан — автоматический откат недоступен.";
	}
	if (code === "InvoicePaymentLocked") {
		return "По счёту есть оплата или возврат — позиция защищена от отката.";
	}
	if (code === "AppointmentHasVisitsLocked") {
		return "К записи уже привязан приём — откат заблокирован.";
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
	signal?: AbortSignal,
): Promise<readonly AmbientEvidenceItemDto[]> {
	const url = resolveApiUrl(
		`/api/agent/ambient-evidence?visitId=${encodeURIComponent(visitId)}`,
		apiBaseUrl,
	);
	const res = await fetch(url, {
		method: "GET",
		credentials: "include",
		headers: denteClinicalReadHeaders(),
		...(signal ? { signal } : {}),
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

export const agentToolsResponseSchema = z
	.object({
		tools: z.array(z.unknown()),
		count: z.number().int().nonnegative(),
		runtimeMode: z.enum([
			"web_browser",
			"desktop_native",
			"android_capacitor",
			"chairside_tablet",
			"mobile_tablet",
		]),
	})
	.passthrough();

export type AgentToolsResponse = z.infer<typeof agentToolsResponseSchema>;

function fallbackAgentToolsError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"списка инструментов ассистента",
		"Список инструментов ассистента не найден.",
	);
}

export async function fetchAgentToolsApi(
	options?: ReadApiRequestOptions,
): Promise<AgentToolsResponse> {
	const res = await fetch("/api/agent/tools", {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	return readAndValidateJsonResponse(
		res,
		agentToolsResponseSchema,
		"v2v5AiBrainApi",
		"списка инструментов ассистента",
		fallbackAgentToolsError,
	);
}

export interface AgentProactivePendingQuery {
	readonly patientId?: string | undefined;
	readonly visitId?: string | undefined;
}

export const agentProactiveAlertActionSchema = z
	.object({
		id: z.string(),
		label: z.string(),
		kind: z.enum(["primary", "secondary", "danger"]),
		prompt: z.string().optional(),
		actionType: z.string().optional(),
		payload: z.record(z.unknown()).optional(),
	})
	.passthrough();

export const agentProactiveAlertSchema = z
	.object({
		id: z.string(),
		urgency: z.enum(["CRITICAL", "URGENT", "NORMAL"]),
		title: z.string(),
		subtitle: z.string().optional(),
		description: z.string(),
		timestamp: z.string(),
		patientId: z.string().nullable().optional(),
		patientName: z.string().nullable().optional(),
		patientPhone: z.string().nullable().optional(),
		category: z.string(),
		actions: z.array(agentProactiveAlertActionSchema),
	})
	.passthrough();

export const agentHitlCardSchema = z
	.object({
		approvalId: z.string(),
		patientId: z.string(),
		patientName: z.string(),
		phone: z.string().nullable().optional(),
		intent: z.string(),
		urgency: z.string(),
		incomingSnippet: z.string(),
		draftReply: z.string(),
		channel: z.string(),
		confidenceScore: z.number(),
		actionPrompt: z.string().optional(),
		category: z.string(),
		metadata: z.record(z.unknown()),
		createdAt: z.string(),
	})
	.passthrough();

export const agentProactivePendingResponseSchema = z
	.object({
		ok: z.literal(true),
		alerts: z.array(agentProactiveAlertSchema),
		hitlCards: z.array(agentHitlCardSchema),
	})
	.passthrough();

export type AgentProactiveAlert = z.infer<typeof agentProactiveAlertSchema>;
export type AgentHitlCard = z.infer<typeof agentHitlCardSchema>;
export type AgentProactivePendingResponse = z.infer<
	typeof agentProactivePendingResponseSchema
>;

function fallbackProactivePendingError(status: number): string {
	return buildStandardReadErrorMessage(
		status,
		"ожидающих подтверждения уведомлений ассистента",
		"Уведомления для подтверждения не найдены.",
	);
}

/**
 * Загружает ожидающие подтверждения уведомления и карточки ассистента (`GET /api/agent/proactive/pending`).
 * Сервер требует личный токен сотрудника (`allowClinicTokenWithoutStaff: false`).
 */
export async function fetchAgentProactivePendingApi(
	query?: AgentProactivePendingQuery,
	options?: ReadApiRequestOptions,
): Promise<AgentProactivePendingResponse> {
	const params = new URLSearchParams();
	if (query?.patientId?.trim()) params.set("patientId", query.patientId.trim());
	if (query?.visitId?.trim()) params.set("visitId", query.visitId.trim());
	const suffix = buildOptionalQuerySuffix(params);

	const res = await fetch(`/api/agent/proactive/pending${suffix}`, {
		method: "GET",
		headers: buildCleanReadHeaders(options?.headers),
		...(options?.signal ? { signal: options.signal } : {}),
	});

	return readAndValidateJsonResponse(
		res,
		agentProactivePendingResponseSchema,
		"v2v5AiBrainApi",
		"ожидающих подтверждения уведомлений ассистента",
		fallbackProactivePendingError,
	);
}
