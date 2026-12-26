import { assertSafeOutboundWebhookUrl } from "../../openPlatform/ssrfGuard.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { outboundCircuitBreakerRegistry } from "../../../lib/outboundCircuitBreaker.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import {
	DEFAULT_PATIENT_BOT_COMMANDS,
	type SetupWebhookParams,
	type SetupWebhookResult,
	type TelegramBotCommandItem,
	type TelegramBotMeResult,
	type TelegramWebhookInfoResult,
} from "./types.js";

const logger = createApiLogger("telegramWebhookLifecycle");
// Telegram Bot API setWebhook secret_token contract: https://core.telegram.org/bots/api#setwebhook
export const TELEGRAM_WEBHOOK_SECRET_TOKEN_RE = /^[A-Za-z0-9_-]{1,256}$/;

async function readTelegramErrorDescription(response: Response): Promise<string | undefined> {
	try {
		const raw: unknown = await response.json();
		if (isPlainRecord(raw) && typeof raw.description === "string") {
			return raw.description;
		}
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), status: response.status }, "Failed to parse Telegram error JSON");
	}
	return undefined;
}

/**
 * Управление жизненным циклом Webhook и конфигурацией команд Telegram Bot API (Layer 1).
 * Все запросы выполняются с защитой по таймауту через AbortController.
 */
export class TelegramWebhookLifecycle {
	/**
	 * Валидация токена бота через Telegram Bot API (getMe).
	 */
	static async verifyBotToken(
		botToken: string,
		timeoutMs = 7000,
	): Promise<TelegramBotMeResult> {
		const trimmed = botToken.trim();
		if (!trimmed || !trimmed.includes(":")) {
			return { ok: false, error: "Некорректный формат токена бота." };
		}

		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const response = await outboundCircuitBreakerRegistry.fetchWithCircuit("telegram", 
				`https://api.telegram.org/bot${encodeURIComponent(trimmed)}/getMe`,
				{
					method: "GET",
					signal: controller.signal,
				},
			);

			if (!response.ok) {
				const description = await readTelegramErrorDescription(response);
				return {
					ok: false,
					error: description || `Telegram Bot API вернул статус ${response.status}.`,
				};
			}

			const rawData: unknown = await response.json();
			const data = isPlainRecord(rawData) ? rawData : {};
			const resultRec = isPlainRecord(data.result) ? data.result : null;
			const description = typeof data.description === "string" ? data.description : undefined;

			if (data.ok !== true || !resultRec || typeof resultRec.id !== "number" || typeof resultRec.username !== "string" || typeof resultRec.first_name !== "string") {
				return {
					ok: false,
					error: description || "Telegram Bot API отклонил токен.",
				};
			}

			const res: TelegramBotMeResult = {
				ok: true,
				id: resultRec.id,
				username: resultRec.username,
				firstName: resultRec.first_name,
			};
			if (typeof resultRec.can_join_groups === "boolean") res.canJoinGroups = resultRec.can_join_groups;
			if (typeof resultRec.can_read_all_group_messages === "boolean") res.canReadAllGroupMessages = resultRec.can_read_all_group_messages;
			if (typeof resultRec.supports_inline_queries === "boolean") res.supportsInlineQueries = resultRec.supports_inline_queries;
			return res;
		} catch (err: unknown) {
			logger.warn({ err: safeLogError(err) }, "Telegram verifyBotToken request failed");
			const message =
				err instanceof Error ? err.message : "Ошибка сети при проверке токена.";
			return { ok: false, error: message };
		} finally {
			clearTimeout(timeout);
		}
	}

	/**
	 * Регистрация Webhook в Telegram Bot API (setWebhook).
	 */
	static async setupWebhook(
		params: SetupWebhookParams,
	): Promise<SetupWebhookResult> {
		const trimmedToken = params.botToken.trim();
		const trimmedUrl = params.webhookUrl.trim();
		if (!trimmedToken || !trimmedUrl) {
			return { ok: false, description: "Не задан ключ подключения бота или адрес вебхука." };
		}
		try {
			await assertSafeOutboundWebhookUrl(trimmedUrl, {
				requireHttps: true,
			});
		} catch (ssrfErr: unknown) {
			logger.warn({ err: safeLogError(ssrfErr) }, "Blocked unsafe Telegram webhook URL");
			return {
				ok: false,
				description:
					ssrfErr instanceof Error
						? ssrfErr.message
						: "URL вебхука заблокирован политикой безопасности (требуется публичный HTTPS).",
			};
		}

		const controller = new AbortController();
		const timeout = setTimeout(
			() => controller.abort(),
			params.timeoutMs || 8000,
		);
		try {
			const bodyPayload: Record<string, unknown> = {
				url: trimmedUrl,
				max_connections: params.maxConnections || 40,
				allowed_updates: ["message", "callback_query"],
				drop_pending_updates: false,
			};

			if (params.secretToken !== undefined && params.secretToken !== null && params.secretToken !== "") {
				if (!TELEGRAM_WEBHOOK_SECRET_TOKEN_RE.test(params.secretToken)) {
					return {
						ok: false,
						description: "Некорректный secret_token вебхука Telegram: допустимы 1–256 символов A-Z, a-z, 0-9, _ и -.",
					};
				}
				bodyPayload.secret_token = params.secretToken;
			}

			const response = await outboundCircuitBreakerRegistry.fetchWithCircuit("telegram", 
				`https://api.telegram.org/bot${encodeURIComponent(trimmedToken)}/setWebhook`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(bodyPayload),
					signal: controller.signal,
				},
			);

			if (!response.ok) {
				const description = await readTelegramErrorDescription(response);
				return {
					ok: false,
					description: description || `HTTP ${response.status}`,
				};
			}

			const rawData: unknown = await response.json();
			const data = isPlainRecord(rawData) ? rawData : {};
			const res: { ok: boolean; description?: string } = {
				ok: Boolean(data.ok),
			};
			if (typeof data.description === "string") {
				res.description = data.description;
			}
			return res;
		} catch (err: unknown) {
			logger.warn({ err: safeLogError(err) }, "Telegram setupWebhook request failed");
			const description =
				err instanceof Error ? err.message : "Ошибка вызова setWebhook";
			return { ok: false, description };
		} finally {
			clearTimeout(timeout);
		}
	}

	/**
	 * Получение текущего состояния Webhook (getWebhookInfo).
	 */
	static async getWebhookInfo(
		botToken: string,
		timeoutMs = 7000,
	): Promise<TelegramWebhookInfoResult> {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const response = await outboundCircuitBreakerRegistry.fetchWithCircuit("telegram", 
				`https://api.telegram.org/bot${encodeURIComponent(botToken.trim())}/getWebhookInfo`,
				{
					method: "GET",
					signal: controller.signal,
				},
			);

			if (!response.ok) {
				return {
					ok: false,
					error: `HTTP ${response.status}`,
				};
			}

			const rawData: unknown = await response.json();
			const data = isPlainRecord(rawData) ? rawData : {};
			const resultRec = isPlainRecord(data.result) ? data.result : null;
			const description = typeof data.description === "string" ? data.description : undefined;

			if (
				data.ok !== true ||
				!resultRec ||
				typeof resultRec.url !== "string" ||
				typeof resultRec.has_custom_certificate !== "boolean" ||
				typeof resultRec.pending_update_count !== "number"
			) {
				return {
					ok: false,
					error: description || "Не удалось получить статус вебхука.",
				};
			}

			const res: TelegramWebhookInfoResult = {
				ok: true,
				url: resultRec.url,
				hasCustomCertificate: resultRec.has_custom_certificate,
				pendingUpdateCount: resultRec.pending_update_count,
			};
			if (typeof resultRec.last_error_date === "number") res.lastErrorDate = resultRec.last_error_date;
			if (typeof resultRec.last_error_message === "string") res.lastErrorMessage = resultRec.last_error_message;
			if (typeof resultRec.max_connections === "number") res.maxConnections = resultRec.max_connections;
			return res;
		} catch (err: unknown) {
			logger.warn({ err: safeLogError(err) }, "Telegram getWebhookInfo request failed");
			return {
				ok: false,
				error:
					err instanceof Error ? err.message : "Сбой при получении getWebhookInfo",
			};
		} finally {
			clearTimeout(timeout);
		}
	}

	/**
	 * Удаление Webhook в Telegram Bot API (deleteWebhook).
	 */
	static async deleteWebhook(params: {
		botToken: string;
		dropPendingUpdates?: boolean;
		timeoutMs?: number;
	}): Promise<{ ok: boolean; description?: string }> {
		const trimmedToken = params.botToken.trim();
		if (!trimmedToken) {
			return { ok: false, description: "Не задан ключ подключения бота." };
		}

		const controller = new AbortController();
		const timeout = setTimeout(
			() => controller.abort(),
			params.timeoutMs || 8000,
		);
		try {
			const bodyPayload: Record<string, unknown> = {
				drop_pending_updates: params.dropPendingUpdates ?? false,
			};

			const response = await outboundCircuitBreakerRegistry.fetchWithCircuit("telegram", 
				`https://api.telegram.org/bot${encodeURIComponent(trimmedToken)}/deleteWebhook`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(bodyPayload),
					signal: controller.signal,
				},
			);

			if (!response.ok) {
				const description = await readTelegramErrorDescription(response);
				return {
					ok: false,
					description: description || `HTTP ${response.status}`,
				};
			}

			const rawData: unknown = await response.json();
			const data = isPlainRecord(rawData) ? rawData : {};
			return typeof data.description === "string"
				? { ok: Boolean(data.ok), description: data.description }
				: { ok: Boolean(data.ok) };
		} catch (err: unknown) {
			logger.warn({ err: safeLogError(err) }, "Telegram deleteWebhook request failed");
			const description =
				err instanceof Error ? err.message : "Ошибка вызова deleteWebhook";
			return { ok: false, description };
		} finally {
			clearTimeout(timeout);
		}
	}

	/**
	 * Настройка стандартного меню команд в интерфейсе Telegram (setMyCommands).
	 */
	static async setBotCommands(
		botToken: string,
		commands: TelegramBotCommandItem[] = DEFAULT_PATIENT_BOT_COMMANDS,
		timeoutMs = 7000,
	): Promise<boolean> {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const response = await outboundCircuitBreakerRegistry.fetchWithCircuit("telegram", 
				`https://api.telegram.org/bot${encodeURIComponent(botToken.trim())}/setMyCommands`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ commands }),
					signal: controller.signal,
				},
			);

			if (!response.ok) {
				return false;
			}

			const rawData: unknown = await response.json();
			return isPlainRecord(rawData) && Boolean(rawData.ok);
		} catch (err: unknown) {
			logger.warn({ err: safeLogError(err) }, "Telegram setMyCommands request failed");
			return false;
		} finally {
			clearTimeout(timeout);
		}
	}

	/**
	 * Настройка описания бота в Telegram (setMyDescription).
	 */
	static async setBotDescription(
		botToken: string,
		description: string,
		timeoutMs = 7000,
	): Promise<boolean> {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const response = await outboundCircuitBreakerRegistry.fetchWithCircuit("telegram", 
				`https://api.telegram.org/bot${encodeURIComponent(botToken.trim())}/setMyDescription`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ description: description.slice(0, 512) }),
					signal: controller.signal,
				},
			);

			if (!response.ok) {
				return false;
			}

			const rawData: unknown = await response.json();
			return isPlainRecord(rawData) && Boolean(rawData.ok);
		} catch (err: unknown) {
			logger.warn({ err: safeLogError(err) }, "Telegram setMyDescription request failed");
			return false;
		} finally {
			clearTimeout(timeout);
		}
	}

	/**
	 * Настройка краткого описания бота в Telegram (setMyShortDescription).
	 */
	static async setBotShortDescription(
		botToken: string,
		shortDescription: string,
		timeoutMs = 7000,
	): Promise<boolean> {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const response = await outboundCircuitBreakerRegistry.fetchWithCircuit("telegram", 
				`https://api.telegram.org/bot${encodeURIComponent(botToken.trim())}/setMyShortDescription`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ short_description: shortDescription.slice(0, 120) }),
					signal: controller.signal,
				},
			);

			if (!response.ok) {
				return false;
			}

			const rawData: unknown = await response.json();
			return isPlainRecord(rawData) && Boolean(rawData.ok);
		} catch (err: unknown) {
			logger.warn({ err: safeLogError(err) }, "Telegram setMyShortDescription request failed");
			return false;
		} finally {
			clearTimeout(timeout);
		}
	}
}
