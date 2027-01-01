import { generateUuidV7 } from "@dental/shared";
import type { PatientRecallRecord } from "./recallRecordTypes";
import { clientLogger } from "../../services/logging/clientLogger";
import { HttpResponseError, isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { actionFailureToast } from "../../lib/panelStateText";
import type { RecallInviteRequest, RecallInviteResponse } from "@dental/shared/recalls";
import {
	checkNotificationSpamCollision,
} from "../leads/leadsFunnelEngine";
import type { RecallSafetyCheckOptions } from "./recallSafetyCheck";

export * from "./recallStatusUpdateApi";
export * from "./recallMessageContentBuilder";

export interface RecallInviteDispatchParams extends RecallInviteRequest {
	readonly warrantyCycleId?: string | undefined;
	readonly noticeStage?: "notice_1_t14d" | "notice_2_t7d" | undefined;
}

function buildRecallInviteHeaders(extra?: Record<string, string>): Record<string, string> {
	const merged: Record<string, string> = {};
	if (extra) {
		for (const [key, value] of Object.entries(extra)) {
			const lower = key.toLowerCase();
			if (lower === "idempotency-key" || lower === "content-type" || lower === "accept") {
				continue;
			}
			merged[key] = value;
		}
	}
	merged["Idempotency-Key"] = generateUuidV7();
	merged["content-type"] = "application/json";
	merged.Accept = "application/json";
	return merged;
}

export async function sendRecallCandidateInvite(
	params: RecallInviteDispatchParams,
	headers?: Record<string, string>,
	safetyOptions?: RecallSafetyCheckOptions,
	signal?: AbortSignal | undefined,
): Promise<RecallInviteResponse> {
	if (safetyOptions) {
		const safety = checkNotificationSpamCollision({
			patientId: params.patientId,
			notificationType: "recall",
			consentMarketing: safetyOptions.consentMarketing ?? false,
			hasServiceAppointmentToday: safetyOptions.hasServiceAppointmentToday,
			lastMarketingSentAt: safetyOptions.lastContactedAt,
			messagesSentTodayCount: safetyOptions.messagesSentTodayCount,
			targetDate: safetyOptions.targetDate,
		});
		if (!safety.allowed) {
			return {
				ok: false,
				duplicate: safety.suppressionType === "same_day_collision",
				message: safety.reason || "Отправка сообщения отложена защитой от спам-коллизий.",
			};
		}
	}

	const response = await fetch("/api/recalls/invite", {
		method: "POST",
		headers: buildRecallInviteHeaders(headers),
		body: JSON.stringify({
			patientId: params.patientId,
			channel: params.channel,
			body: params.body,
			...(params.warrantyCycleId !== undefined ? { warrantyCycleId: params.warrantyCycleId } : {}),
			...(params.noticeStage !== undefined ? { noticeStage: params.noticeStage } : {}),
		}),
		...(signal ? { signal } : {}),
	});

	let raw: unknown = {};
	let jsonParseFailed = false;
	try {
		raw = await response.json();
	} catch (parseErr) {
		jsonParseFailed = true;
		clientLogger.warn("[recallMessagingApi] Failed to parse response JSON:", parseErr);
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
			actionFailureToast("Не удалось отправить приглашение", response.status),
			response.status,
			{ code: "NO_SERVER_MESSAGE" },
		);
	}
	if (jsonParseFailed) {
		throw new HttpResponseError(
			"Не удалось прочитать ответ сервера — проверьте, ушло ли приглашение, перед повторной отправкой.",
			response.status,
			{ code: "NO_SERVER_MESSAGE" },
		);
	}

	const outboxId = typeof payload?.outboxId === "string" ? payload.outboxId : undefined;
	const duplicate = typeof payload?.duplicate === "boolean" ? payload.duplicate : undefined;
	const ok = Boolean(payload?.ok);
	return {
		ok,
		outboxId,
		duplicate,
		message: trimmedMessage || (duplicate
			? "Этого пациента уже приглашали в этом месяце — повторное сообщение не отправлено."
			: ok
				? "Приглашение поставлено в очередь."
				: "Не удалось подтвердить отправку приглашения — проверьте журнал сообщений."),
	};
}
