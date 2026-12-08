/**
 * staffCockpit/pushDispatcher.ts
 *
 * Layer 2: Диспетчеризация пуш-сообщений врачам и персоналу в Telegram
 * с проверкой активной связки чата и отправкой через транспорт.
 */

import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { resolveTelegramRuntimeContextWithDb } from "../../../routes/telegram/telegramRuntimeResolver.js";
import { findActiveDenteTelegramChatLinkBySubject } from "../../../telegram/chatLinks.js";
import { sendTelegramTextMessage } from "../../../telegramTransport.js";
import { decryptTelegramChatId } from "../../../utils/telegramChatRef.js";
import { buildDoctorEventPush } from "./digestBuilders.js";
import type { DoctorEventPushParams } from "./types.js";

const logger = createApiLogger("telegramPushDispatcher");

/**
 * Отправка реалтайм-пуша врачу в Telegram с проверкой активной связки.
 */
export async function dispatchDoctorPush(params: {
	organizationId: string;
	doctorUserId: string;
	push: DoctorEventPushParams;
	botToken?: string;
}): Promise<{
	delivered: boolean;
	chatId?: string | undefined;
	safeMessage: string;
	reason?: string | undefined;
	error?: string | undefined;
}> {
	const built = buildDoctorEventPush(params.push);

	try {
		const chatLink = await findActiveDenteTelegramChatLinkBySubject(
			{ organizationId: params.organizationId },
			"staff",
			params.doctorUserId,
		);

		if (!chatLink || !chatLink.chatTransportRef) {
			return {
				delivered: false,
				safeMessage: built.safeText,
				reason: "staff_telegram_not_linked",
				error: "staff_telegram_not_linked",
			};
		}

		const decryptedChatId = decryptTelegramChatId(chatLink.chatTransportRef);
		if (!decryptedChatId) {
			return {
				delivered: false,
				safeMessage: built.safeText,
				reason: "chat_id_decryption_failed",
				error: "chat_id_decryption_failed",
			};
		}

		let resolvedBotToken = params.botToken?.trim() || "";
		if (!resolvedBotToken) {
			const runtimeRes = await resolveTelegramRuntimeContextWithDb(params.organizationId);
			if (
				runtimeRes.ok &&
				runtimeRes.context.settings.mode !== "disabled" &&
				runtimeRes.context.botToken
			) {
				resolvedBotToken = runtimeRes.context.botToken;
			}
		}

		if (!resolvedBotToken) {
			return {
				delivered: false,
				safeMessage: built.safeText,
				reason: "bot_token_missing",
				error: "bot_token_missing",
			};
		}

		const result = await sendTelegramTextMessage({
			botToken: resolvedBotToken,
			chatId: decryptedChatId,
			text: built.safeText,
			replyMarkup: built.replyMarkup,
			timeoutMs: 5000,
		});

		const errDetail = result.ok ? undefined : result.details || result.errorClass || "send_failed";
		return {
			delivered: result.ok,
			safeMessage: built.safeText,
			...(errDetail ? { reason: errDetail, error: errDetail } : {}),
		};
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId: params.organizationId, doctorUserId: params.doctorUserId },
			"Failed to dispatch doctor Telegram push",
		);
		const msg = err instanceof Error ? err.message : "dispatch_error";
		return {
			delivered: false,
			safeMessage: built.safeText,
			reason: msg,
			error: msg,
		};
	}
}
