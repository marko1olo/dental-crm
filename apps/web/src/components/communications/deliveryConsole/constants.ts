/**
 * constants.ts — Layer 0: Константы, метки и чистые утилиты форматирования
 */

import { formatBotChannelLabel, minutesToClockTime, parseTimeToMinutes } from "@dental/shared";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import { clientLogger } from "../../../services/logging/clientLogger";

export const channelLabels: Record<string, string> = {
	sms: formatBotChannelLabel("sms"),
	email: "Почта",
	whatsapp: formatBotChannelLabel("whatsapp"),
	telegram: formatBotChannelLabel("telegram"),
	vk: formatBotChannelLabel("vk"),
	max: formatBotChannelLabel("max"),
	phone: "Звонок",
	in_person: "В кабинете",
};

export const intentLabels: Record<string, string> = {
	appointment_confirmation: "Подтверждение приёма",
	payment_reminder: "Напоминание об оплате",
	post_visit_instruction: "Памятка после приёма",
	recall: "Повторный визит",
	document_ready: "Документ готов",
	imaging_review: "Снимок",
	general: "Произвольное",
};

/**
 * Подписи статусов очереди. `suppressed` намеренно отделён от `failed`: это не
 * «шлюз отклонил», а «отправлять было нечем или некому», и действие
 * администратора здесь другое.
 */
export const statusLabels: Record<string, string> = {
	queued: "В очереди",
	sending: "Отправляется",
	sent: "Отправлено",
	delivered: "Доставлено",
	failed: "Сбой отправки",
	cancelled: "Отменено",
	suppressed: "Не отправлено",
};

/** Вид состояния. Цвет дублируется значком: он читается и без цветовосприятия. */
export const statusTone: Record<string, "ok" | "warn" | "bad" | "info" | "muted"> = {
	queued: "info",
	sending: "info",
	sent: "info",
	delivered: "ok",
	failed: "bad",
	cancelled: "muted",
	suppressed: "warn",
};

export const minutesToTime = minutesToClockTime;
export const timeToMinutes = parseTimeToMinutes;

export async function readJson<T>(response: Response): Promise<T> {
	let payload: unknown = null;
	let jsonParseFailed = false;
	try {
		payload = await response.json();
	} catch (err: unknown) {
		jsonParseFailed = true;
		clientLogger.warn("[communications] JSON parse failed", { status: response.status, error: String(err) });
	}
	if (!response.ok) {
		const serverMessage =
			payload &&
			typeof payload === "object" &&
			"message" in payload &&
			typeof payload.message === "string" &&
			payload.message.trim().length > 0
				? payload.message.trim()
				: null;
		if (serverMessage) {
			throw new HttpResponseError(serverMessage, response.status);
		}
		throw new HttpResponseError(
			actionFailureToast("Не удалось выполнить запрос", response.status),
			response.status,
			{ code: "NO_SERVER_MESSAGE" },
		);
	}
	if (jsonParseFailed) {
		throw new HttpResponseError(
			"Не удалось прочитать ответ сервера — повторите попытку.",
			response.status,
			{ code: "NO_SERVER_MESSAGE" },
		);
	}
	return payload as T;
}
