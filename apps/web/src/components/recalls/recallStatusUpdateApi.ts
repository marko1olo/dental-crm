import { clientLogger } from "../../services/logging/clientLogger";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";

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
		},
	);
	let raw: unknown = {};
	try {
		raw = await response.json();
	} catch (parseErr) {
		clientLogger.warn("[recallStatusUpdateApi] Failed to parse response JSON:", parseErr);
	}
	const unwrapped = unwrapApiEnvelope(raw);
	const payload = isPlainRecord(unwrapped) ? unwrapped : null;
	const payloadMessage = typeof payload?.message === "string" ? payload.message : undefined;
	if (!response.ok) {
		throw new Error(payloadMessage || `Сервер ответил ошибкой ${response.status}`);
	}
	return {
		ok: Boolean(payload?.ok),
		patientId: typeof payload?.patientId === "string" ? payload.patientId : params.patientId,
		status: typeof payload?.status === "string" ? payload.status : params.status,
		updatedAt: typeof payload?.updatedAt === "string" ? payload.updatedAt : new Date().toISOString(),
		message: payloadMessage,
	};
}
