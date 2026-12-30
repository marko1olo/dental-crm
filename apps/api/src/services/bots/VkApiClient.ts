import crypto from "node:crypto";
import { createApiLogger } from "../../observability/logger.js";
import { combineAbortSignals } from "../../lib/outboundCircuitBreaker.js";
import { isPlainRecord, parseResponseJsonSafe } from "../../lib/safeHttpJson.js";

const logger = createApiLogger("vkApiClient");

export interface VkGroupProfile {
	id: number;
	name: string;
	screen_name: string;
	photo_200?: string;
	is_closed?: number;
	type?: string;
}

export interface VkUserProfile {
	id: number;
	first_name: string;
	last_name: string;
	screen_name?: string;
	photo_100?: string;
	photo_200?: string;
}

export interface VkApiResponse<T> {
	response?: T;
	error?: {
		error_code: number;
		error_msg: string;
		request_params?: Array<{ key: string; value: string }>;
	};
}

export class VkApiError extends Error {
	public errorCode?: number | undefined;

	constructor(message: string, errorCode?: number | undefined) {
		super(message);
		this.name = "VkApiError";
		this.errorCode = errorCode;
	}
}

/**
 * VkApiClient — Интеграционный клиент API ВКонтакте (v5.199).
 *
 * Обеспечивает:
 * 1. Валидацию токена сообщества (POST groups.getById).
 * 2. Валидацию токена личной страницы доктора / администратора (POST users.get).
 * 3. Отправку сообщений от имени сообщества (POST messages.send, application/x-www-form-urlencoded).
 * 4. Генерацию Callback API секретов и URL подтверждения.
 */
export class VkApiClient {
	private static readonly API_VERSION = "5.199";
	private static readonly API_BASE = "https://api.vk.com/method";
	private static readonly REQUEST_TIMEOUT_MS = 8000;

	/**
	 * Проверка доступа к сообществу ВКонтакте и получение информации о группе.
	 */
	static async getGroupById(groupId: string, token: string): Promise<VkGroupProfile> {
		const cleanGroupId = groupId.trim().replace(/^club|^public/, "");
		const cleanToken = token.trim();

		if (!cleanGroupId) {
			throw new VkApiError("Не указан ID или короткое имя сообщества ВКонтакте.");
		}
		if (!cleanToken) {
			throw new VkApiError("Не указан ключ доступа (Access Token) сообщества.");
		}

		const params = new URLSearchParams({
			group_id: cleanGroupId,
			access_token: cleanToken,
			v: this.API_VERSION,
		});

		const { signal, cleanup } = combineAbortSignals(this.REQUEST_TIMEOUT_MS);
		try {
			const response = await fetch(`${this.API_BASE}/groups.getById`, {
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
				},
				body: params.toString(),
				redirect: "error",
				signal,
			});

			if (!response.ok) {
				throw new VkApiError(`Ошибка HTTP сервера ВКонтакте: ${response.status} ${response.statusText}`);
			}

			const { data: rawJson, parseFailed } = await parseResponseJsonSafe(response, {
				logger,
				provider: "vk",
				operation: "groups.getById",
			});
			if (parseFailed || !isPlainRecord(rawJson)) {
				throw new VkApiError("Сервер ВКонтакте вернул некорректный JSON-ответ.");
			}

			if (isPlainRecord(rawJson.error)) {
				const errCode = typeof rawJson.error.error_code === "number" ? rawJson.error.error_code : 0;
				const errText = typeof rawJson.error.error_msg === "string" ? rawJson.error.error_msg : "Unknown error";
				const errMsg = this.translateVkError(errCode, errText);
				throw new VkApiError(errMsg, errCode);
			}

			const groupsRaw = Array.isArray(rawJson.response)
				? rawJson.response
				: isPlainRecord(rawJson.response) && Array.isArray(rawJson.response.groups)
					? rawJson.response.groups
					: undefined;

			const firstGroup = groupsRaw?.[0];
			if (!isPlainRecord(firstGroup) || typeof firstGroup.id !== "number" || typeof firstGroup.name !== "string") {
				throw new VkApiError("Сообщество ВКонтакте с указанным идентификатором не найдено.");
			}

			return {
				id: firstGroup.id,
				name: firstGroup.name,
				screen_name: typeof firstGroup.screen_name === "string" ? firstGroup.screen_name : "",
				...(typeof firstGroup.photo_200 === "string" ? { photo_200: firstGroup.photo_200 } : {}),
				...(typeof firstGroup.is_closed === "number" ? { is_closed: firstGroup.is_closed } : {}),
				...(typeof firstGroup.type === "string" ? { type: firstGroup.type } : {}),
			};
		} catch (err: unknown) {
			if (err instanceof VkApiError) throw err;
			const safeReason = err instanceof Error ? err.name : "NetworkError";
			throw new VkApiError(`Не удалось связаться с серверами ВКонтакте (${safeReason}).`);
		} finally {
			cleanup();
		}
	}

	/**
	 * Проверка доступа к личному аккаунту ВКонтакте и получение профиля пользователя.
	 */
	static async getUserProfile(token: string, vkUserId?: string): Promise<VkUserProfile> {
		const cleanToken = token.trim();
		if (!cleanToken) {
			throw new VkApiError("Не указан токен личной страницы ВКонтакте.");
		}

		const bodyRecord: Record<string, string> = {
			fields: "photo_100,photo_200,screen_name",
			access_token: cleanToken,
			v: this.API_VERSION,
		};
		if (vkUserId && vkUserId.trim()) {
			bodyRecord.user_ids = vkUserId.trim().replace(/^id/, "");
		}

		const params = new URLSearchParams(bodyRecord);

		const { signal, cleanup } = combineAbortSignals(this.REQUEST_TIMEOUT_MS);
		try {
			const response = await fetch(`${this.API_BASE}/users.get`, {
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
				},
				body: params.toString(),
				redirect: "error",
				signal,
			});

			if (!response.ok) {
				throw new VkApiError(`Ошибка HTTP сервера ВКонтакте: ${response.status} ${response.statusText}`);
			}

			const { data: rawJson, parseFailed } = await parseResponseJsonSafe(response, {
				logger,
				provider: "vk",
				operation: "users.get",
			});
			if (parseFailed || !isPlainRecord(rawJson)) {
				throw new VkApiError("Сервер ВКонтакте вернул некорректный JSON-ответ.");
			}

			if (isPlainRecord(rawJson.error)) {
				const errCode = typeof rawJson.error.error_code === "number" ? rawJson.error.error_code : 0;
				const errText = typeof rawJson.error.error_msg === "string" ? rawJson.error.error_msg : "Unknown error";
				const errMsg = this.translateVkError(errCode, errText);
				throw new VkApiError(errMsg, errCode);
			}

			const firstUser = Array.isArray(rawJson.response) ? rawJson.response[0] : undefined;
			if (
				!isPlainRecord(firstUser) ||
				typeof firstUser.id !== "number" ||
				typeof firstUser.first_name !== "string" ||
				typeof firstUser.last_name !== "string"
			) {
				throw new VkApiError("Профиль пользователя ВКонтакте не найден.");
			}

			return {
				id: firstUser.id,
				first_name: firstUser.first_name,
				last_name: firstUser.last_name,
				...(typeof firstUser.screen_name === "string" ? { screen_name: firstUser.screen_name } : {}),
				...(typeof firstUser.photo_100 === "string" ? { photo_100: firstUser.photo_100 } : {}),
				...(typeof firstUser.photo_200 === "string" ? { photo_200: firstUser.photo_200 } : {}),
			};
		} catch (err: unknown) {
			if (err instanceof VkApiError) throw err;
			const safeReason = err instanceof Error ? err.name : "NetworkError";
			throw new VkApiError(`Не удалось связаться с серверами ВКонтакте (${safeReason}).`);
		} finally {
			cleanup();
		}
	}

	/**
	 * Автоматическая генерация надежного Callback API секретного ключа (Secret Key).
	 */
	static generateSecretKey(length = 24): string {
		return crypto.randomBytes(Math.ceil(length / 2)).toString("hex").slice(0, length);
	}

	/**
	 * Автоматическая генерация строкового токена подтверждения сервера (Confirmation Code).
	 */
	static generateConfirmationCode(length = 8): string {
		return crypto.randomBytes(Math.ceil(length / 2)).toString("hex").slice(0, length);
	}

	/**
	 * Построение постоянного адреса Callback API вебхука клиники.
	 */
	static buildWebhookUrl(originOrHost: string, organizationId: string): string {
		let base = originOrHost.trim();
		if (!base.startsWith("http://") && !base.startsWith("https://")) {
			base = `https://${base}`;
		}
		// Убираем хвостовой слэш если есть
		base = base.replace(/\/+$/, "");
		return `${base}/api/public/${organizationId}/vk/webhook`;
	}

	/**
	 * Перевод типовых кодов ошибок API ВКонтакте на понятный русский язык.
	 */
	private static translateVkError(code: number, originalMsg: string): string {
		switch (code) {
			case 5:
				return "Недействительный или отозванный ключ доступа (Access Token) ВКонтакте.";
			case 15:
				return "Доступ запрещен: у токена отсутствуют необходимые права (нужен доступ к сообщениям и сообществу).";
			case 100:
				return "Передан неверный параметр запроса (проверьте ID сообщества или пользователя).";
			case 260:
				return "Группа ВКонтакте отключила Callback API или доступ к сообщениям.";
			case 901:
				return "Пользователь запретил отправку сообщений от имени сообщества.";
			default:
				return `Ошибка ВКонтакте (#${code}): ${originalMsg}`;
		}
	}

	/**
	 * Отправка сообщения пользователю от имени сообщества ВКонтакте.
	 */
	static async sendMessage(token: string, recipientVkId: string | number, text: string): Promise<{ ok: boolean; messageId: number }> {
		const cleanToken = token.trim();
		const cleanRecipient = String(recipientVkId).trim().replace(/^id/, "");

		if (!cleanRecipient) {
			throw new VkApiError("Не указан получатель (VK ID).");
		}
		if (!text.trim()) {
			throw new VkApiError("Текст сообщения не может быть пустым.");
		}

		const params = new URLSearchParams({
			user_id: cleanRecipient,
			message: text.trim(),
			random_id: String(crypto.randomInt(1, 2_147_483_647)),
			access_token: cleanToken,
			v: this.API_VERSION,
		});

		const { signal, cleanup } = combineAbortSignals(this.REQUEST_TIMEOUT_MS);
		try {
			const response = await fetch(`${this.API_BASE}/messages.send`, {
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
				},
				body: params.toString(),
				redirect: "error",
				signal,
			});

			if (!response.ok) {
				throw new VkApiError(`Ошибка HTTP сервера ВКонтакте: ${response.status} ${response.statusText}`);
			}

			const { data: rawJson, parseFailed } = await parseResponseJsonSafe(response, {
				logger,
				provider: "vk",
				operation: "messages.send",
			});
			if (parseFailed || !isPlainRecord(rawJson)) {
				throw new VkApiError("Сервер ВКонтакте вернул некорректный JSON-ответ.");
			}
			if (isPlainRecord(rawJson.error)) {
				const errCode = typeof rawJson.error.error_code === "number" ? rawJson.error.error_code : 0;
				const errText = typeof rawJson.error.error_msg === "string" ? rawJson.error.error_msg : "Unknown error";
				const errMsg = this.translateVkError(errCode, errText);
				throw new VkApiError(errMsg, errCode);
			}

			if (typeof rawJson.response !== "number" || !Number.isFinite(rawJson.response)) {
				throw new VkApiError("Сервер ВКонтакте не вернул идентификатор отправленного сообщения.");
			}
			return { ok: true, messageId: rawJson.response };
		} catch (err: unknown) {
			if (err instanceof VkApiError) throw err;
			const safeReason = err instanceof Error ? err.name : "NetworkError";
			throw new VkApiError(`Не удалось отправить сообщение ВКонтакте (${safeReason}).`);
		} finally {
			cleanup();
		}
	}
}
