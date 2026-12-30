import { clientLogger } from "../../services/logging/clientLogger";
import { HttpResponseError, isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { actionFailureToast } from "../../lib/panelStateText";

export interface RecallStatusUpdateRequest {
	readonly patientId: string;
	readonly status: string;
	readonly channel?: string | undefined;
	readonly note?: string | undefined;
}

export interface RecallStatusUpdateResponse {
	readonly ok: boolean;
	readonly patientId: string;
	readonly status: string;
	readonly updatedAt: string;
	readonly message?: string | undefined;
}

export async function sendRecallCandidateStatusUpdate(
	params: RecallStatusUpdateRequest,
	headers?: Record<string, string>,
	signal?: AbortSignal | undefined,
): Promise<RecallStatusUpdateResponse> {
	const response = await fetch(
		`/api/recalls/${encodeURIComponent(params.patientId)}/status`,
		{
			method: "PATCH",
			headers: {
				"Idempotency-Key": crypto.randomUUID(),
				...(headers ?? {}),
				"content-type": "application/json",
				Accept: "application/json",
			},
			body: JSON.stringify({ status: params.status, channel: params.channel, note: params.note }),
			...(signal ? { signal } : {}),
		},
	);
	let raw: unknown = {};
	let jsonParseFailed = false;
	try {
		raw = await response.json();
	} catch (parseErr) {
		jsonParseFailed = true;
		clientLogger.warn("[recallStatusUpdateApi] Failed to parse response JSON:", parseErr);
	}
	const unwrapped = unwrapApiEnvelope(raw);
	const payload = isPlainRecord(unwrapped) ? unwrapped : null;
	const trimmedMessage =
		typeof payload?.message === "string" && payload.message.trim().length > 0
			? payload.message.trim()
			: undefined;
	if (!response.ok) {
		if (trimmedMessage !== undefined) {
			throw new HttpResponseError(trimmedMessage, response.status);
		}
		throw new HttpResponseError(
			actionFailureToast("Статус приглашения не обновлён", response.status),
			response.status,
			{ code: "NO_SERVER_MESSAGE" },
		);
	}
	if (jsonParseFailed) {
		throw new HttpResponseError(
			"Не удалось прочитать ответ сервера — обновите список и проверьте статус приглашения.",
			response.status,
			{ code: "NO_SERVER_MESSAGE" },
		);
	}
	return {
		ok: Boolean(payload?.ok),
		patientId: typeof payload?.patientId === "string" ? payload.patientId : params.patientId,
		status: typeof payload?.status === "string" ? payload.status : params.status,
		updatedAt: typeof payload?.updatedAt === "string" ? payload.updatedAt : new Date().toISOString(),
		message: trimmedMessage,
	};
}
