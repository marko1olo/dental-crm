/**
 * radistAdapter.ts — Radist.Online v2 Messenger Bridge Adapter (W49C / H-23).
 *
 * Implements:
 * - `X-Api-Key` authentication against `https://api.radist.online/v2`
 * - Chat resolution flow: `GET .../chats/sources/` -> `POST .../chats/` -> `POST .../messages/` with `chat_id`
 * - Webhook HMAC-SHA256 / API-key verification via `crypto.timingSafeEqual`
 * - Inbound (`messages.create`) and delivery status (`messages.delivery.delivered|read|error`) parsing
 */

import { generateUuidV7 } from "@dental/shared";
import {
	type BridgeErrorClass,
	type BridgeHealthProbeResult,
	type BridgeHttpTransportOptions,
	type BridgeMessageChannel,
	type BridgeNormalizedDeliveryStatus,
	type BridgeSendMediaInput,
	type BridgeSendResult,
	type BridgeSendTextInput,
	type BridgeWebhookAuthResult,
	type BridgeWebhookInboundMessage,
	type BridgeWebhookParseInput,
	type BridgeWebhookParsedResult,
	type BridgeWebhookStatusReceipt,
	type BridgeWebhookVerifyInput,
	extractBearerToken,
	guardMedicalSecrecyText,
	type IMessengerBridgeAdapter,
	isPlainRecord,
	MessengerBridgeError,
	normalizeE164Phone,
	readHeaderCaseInsensitive,
	readStringProp,
	ssrfSafeBridgeFetch,
	timingSafeSecretCompare,
	validateSafeMediaUrl,
	verifyHmacSignatureTimingSafe,
} from "./messengerBridgeTypes.js";

export const RADIST_DEFAULT_BASE_URL = "https://api.radist.online/v2";

export interface RadistAdapterConfig {
	readonly apiKey: string;
	readonly companyId: string;
	readonly connectionId: number | string;
	readonly defaultChannel?: BridgeMessageChannel | undefined;
	readonly baseUrl?: string | undefined;
	readonly webhookSecret?: string | undefined;
	readonly transport?: BridgeHttpTransportOptions | undefined;
}

function mapRadistErrorClass(
	status: number,
): Extract<BridgeSendResult, { ok: false }>["errorClass"] {
	if (status === 401 || status === 403) return "auth";
	if (status === 429) return "rate_limited";
	if (status === 402) return "insufficient_funds";
	if (status >= 400 && status < 500) return "bad_request";
	if (status >= 500) return "server";
	return "unknown";
}

function normalizeRadistChannel(rawType: string): BridgeMessageChannel {
	const low = rawType.trim().toLowerCase();
	if (low.includes("telegram")) return "telegram";
	if (low.includes("vk")) return "vk";
	return "whatsapp";
}

export class RadistAdapter implements IMessengerBridgeAdapter {
	readonly providerCode = "radist" as const;
	readonly supportedChannels: readonly BridgeMessageChannel[] = [
		"whatsapp",
		"telegram",
	];
	private readonly config: RadistAdapterConfig;
	private readonly baseUrl: string;

	constructor(config: RadistAdapterConfig) {
		if (!config.apiKey.trim() || !config.companyId.trim()) {
			throw new MessengerBridgeError(
				"radist",
				"RADIST_NOT_CONFIGURED",
				"Не заданы apiKey и companyId для Radist.Online.",
				501,
				"not_configured",
			);
		}
		this.config = config;
		this.baseUrl = (config.baseUrl ?? RADIST_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
	}

	async sendText(input: BridgeSendTextInput): Promise<BridgeSendResult> {
		const crmMessageId = input.crmMessageId?.trim() || generateUuidV7();
		const secrecy = guardMedicalSecrecyText(input.text, {
			mode: input.secrecyMode ?? "block",
			scope: "service",
		});
		if (!secrecy.ok) {
			return {
				ok: false,
				providerCode: "radist",
				crmMessageId,
				errorClass: secrecy.errorClass,
				errorCode: "MEDICAL_SECRECY_VIOLATION",
				errorMessage: secrecy.errorMessage,
			};
		}

		const channel = input.channel ?? this.config.defaultChannel ?? "whatsapp";
		let resolvedChat: Awaited<ReturnType<RadistAdapter["resolveOrCreateChatId"]>>;
		try {
			resolvedChat = await this.resolveOrCreateChatId(
				input.to,
				channel,
				input.chatIdOverride,
			);
		} catch (err: unknown) {
			if (err instanceof MessengerBridgeError) {
				return {
					ok: false,
					providerCode: "radist",
					crmMessageId,
					errorClass: err.errorClass,
					errorCode: err.code,
					errorMessage: err.message,
					httpStatus: err.statusCode,
				};
			}
			const aborted = err instanceof Error && err.name === "AbortError";
			return {
				ok: false,
				providerCode: "radist",
				crmMessageId,
				errorClass: aborted ? "timeout" : "network",
				errorCode: aborted ? "TIMEOUT" : "NETWORK_ERROR",
				errorMessage: err instanceof Error ? err.message : String(err),
			};
		}
		if (!resolvedChat.ok) {
			return {
				ok: false,
				providerCode: "radist",
				crmMessageId,
				errorClass: resolvedChat.errorClass,
				errorCode: resolvedChat.errorCode,
				errorMessage: resolvedChat.errorMessage,
			};
		}

		return this.postRadistMessage(
			{
				chat_id: resolvedChat.chatId,
				message_type: "text",
				text: { text: secrecy.text },
				idempotency_key: crmMessageId,
			},
			crmMessageId,
		);
	}

	async sendMedia(input: BridgeSendMediaInput): Promise<BridgeSendResult> {
		const crmMessageId = input.crmMessageId?.trim() || generateUuidV7();
		if (input.caption && input.caption.trim().length > 0) {
			const secrecy = guardMedicalSecrecyText(input.caption, {
				mode: input.secrecyMode ?? "block",
				scope: "service",
			});
			if (!secrecy.ok) {
				return {
					ok: false,
					providerCode: "radist",
					crmMessageId,
					errorClass: secrecy.errorClass,
					errorCode: "MEDICAL_SECRECY_VIOLATION",
					errorMessage: secrecy.errorMessage,
				};
			}
		}

		let safeMediaUrl: string;
		try {
			safeMediaUrl = await validateSafeMediaUrl(
				"radist",
				input.mediaUrl,
				this.config.transport,
			);
		} catch (err: unknown) {
			if (err instanceof MessengerBridgeError) {
				return {
					ok: false,
					providerCode: "radist",
					crmMessageId,
					errorClass: err.errorClass,
					errorCode: err.code,
					errorMessage: err.message,
					httpStatus: err.statusCode,
				};
			}
			throw err;
		}

		const channel = input.channel ?? this.config.defaultChannel ?? "whatsapp";
		let resolvedChat: Awaited<ReturnType<RadistAdapter["resolveOrCreateChatId"]>>;
		try {
			resolvedChat = await this.resolveOrCreateChatId(
				input.to,
				channel,
				input.chatIdOverride,
			);
		} catch (err: unknown) {
			if (err instanceof MessengerBridgeError) {
				return {
					ok: false,
					providerCode: "radist",
					crmMessageId,
					errorClass: err.errorClass,
					errorCode: err.code,
					errorMessage: err.message,
					httpStatus: err.statusCode,
				};
			}
			const aborted = err instanceof Error && err.name === "AbortError";
			return {
				ok: false,
				providerCode: "radist",
				crmMessageId,
				errorClass: aborted ? "timeout" : "network",
				errorCode: aborted ? "TIMEOUT" : "NETWORK_ERROR",
				errorMessage: err instanceof Error ? err.message : String(err),
			};
		}
		if (!resolvedChat.ok) {
			return {
				ok: false,
				providerCode: "radist",
				crmMessageId,
				errorClass: resolvedChat.errorClass,
				errorCode: resolvedChat.errorCode,
				errorMessage: resolvedChat.errorMessage,
			};
		}

		return this.postRadistMessage(
			{
				chat_id: resolvedChat.chatId,
				message_type: "file",
				file: {
					url: safeMediaUrl,
					name: input.fileName?.trim() || "file",
					...(input.caption ? { caption: input.caption } : {}),
				},
				idempotency_key: crmMessageId,
			},
			crmMessageId,
		);
	}

	private async resolveConnectionId(
		channel: BridgeMessageChannel,
	): Promise<number | string | null> {
		const configured = Number(this.config.connectionId);
		if (Number.isSafeInteger(configured) && configured > 0) {
			return configured;
		}
		if (typeof this.config.connectionId === "string" && this.config.connectionId.trim()) {
			return this.config.connectionId.trim();
		}
		const companyEncoded = encodeURIComponent(this.config.companyId.trim());
		const res = await ssrfSafeBridgeFetch(
			"radist",
			`bridge:radist:sources:${this.config.companyId}`,
			`${this.baseUrl}/companies/${companyEncoded}/messaging/chats/sources/`,
			{
				method: "GET",
				headers: { "X-Api-Key": this.config.apiKey.trim() },
			},
			this.config.transport,
		);
		if (!res.ok) return null;
		const sourcesRaw = Array.isArray(res.data.sources)
			? res.data.sources
			: Array.isArray(res.data.items)
				? res.data.items
				: Array.isArray(res.data.results)
					? res.data.results
					: [];
		for (const item of sourcesRaw) {
			if (!isPlainRecord(item)) continue;
			const messengerType = readStringProp(item, "messenger_type") ?? "";
			const connId = item.connection_id ?? item.id;
			if (
				(typeof connId === "number" || typeof connId === "string") &&
				normalizeRadistChannel(messengerType) === channel
			) {
				return connId;
			}
		}
		return null;
	}

	private async resolveOrCreateChatId(
		to: string,
		channel: BridgeMessageChannel,
		chatIdOverride?: string,
	): Promise<
		| { readonly ok: true; readonly chatId: number | string }
		| { readonly ok: false; readonly errorClass: BridgeErrorClass; readonly errorCode: string; readonly errorMessage: string }
	> {
		if (chatIdOverride && chatIdOverride.trim().length > 0) {
			const trimmed = chatIdOverride.trim();
			const parsedNum = Number(trimmed);
			return {
				ok: true,
				chatId: Number.isSafeInteger(parsedNum) && /^\d+$/.test(trimmed)
					? parsedNum
					: trimmed,
			};
		}

		const targetField =
			channel === "whatsapp"
				? (() => {
						const e164 = normalizeE164Phone(to);
						return e164 ? { phone: e164 } : null;
					})()
				: (() => {
						const trimmed = to.trim();
						return trimmed.length > 0 ? { user_name: trimmed } : null;
					})();
		if (!targetField) {
			return {
				ok: false,
				errorClass: "recipient_unavailable",
				errorCode: "INVALID_RECIPIENT",
				errorMessage: "Некорректный адрес получателя для Radist.Online.",
			};
		}

		const connectionId = await this.resolveConnectionId(channel);
		if (connectionId === null) {
			return {
				ok: false,
				errorClass: "not_configured",
				errorCode: "RADIST_SOURCE_NOT_FOUND",
				errorMessage: "Не найден активный канал Radist.Online для создания чата.",
			};
		}

		const companyEncoded = encodeURIComponent(this.config.companyId.trim());
		const chatRes = await ssrfSafeBridgeFetch(
			"radist",
			`bridge:radist:chats:${this.config.companyId}`,
			`${this.baseUrl}/companies/${companyEncoded}/messaging/chats/`,
			{
				method: "POST",
				headers: {
					"X-Api-Key": this.config.apiKey.trim(),
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					connection_id: connectionId,
					...targetField,
				}),
			},
			this.config.transport,
		);
		if (!chatRes.ok) {
			const errMsg =
				readStringProp(chatRes.data, "detail") ??
				readStringProp(chatRes.data, "message") ??
				readStringProp(chatRes.data, "error") ??
				`Radist.Online не смог создать чат (HTTP ${chatRes.status})`;
			return {
				ok: false,
				errorClass: mapRadistErrorClass(chatRes.status),
				errorCode: `HTTP_${chatRes.status}`,
				errorMessage: errMsg,
			};
		}
		const rawChatId = chatRes.data.chat_id ?? chatRes.data.id;
		if (typeof rawChatId === "number" && Number.isSafeInteger(rawChatId)) {
			return { ok: true, chatId: rawChatId };
		}
		if (typeof rawChatId === "string" && rawChatId.trim().length > 0) {
			return { ok: true, chatId: rawChatId.trim() };
		}
		return {
			ok: false,
			errorClass: "server",
			errorCode: "RADIST_CHAT_ID_MISSING",
			errorMessage: "Radist.Online не вернул chat_id при создании чата.",
		};
	}

	private async postRadistMessage(
		payload: Record<string, unknown>,
		crmMessageId: string,
	): Promise<BridgeSendResult> {
		const companyEncoded = encodeURIComponent(this.config.companyId.trim());
		try {
			const res = await ssrfSafeBridgeFetch(
				"radist",
				`bridge:radist:${this.config.companyId}`,
				`${this.baseUrl}/companies/${companyEncoded}/messaging/messages/`,
				{
					method: "POST",
					headers: {
						"X-Api-Key": this.config.apiKey.trim(),
						"Content-Type": "application/json",
					},
					body: JSON.stringify(payload),
				},
				this.config.transport,
			);

			if (!res.ok) {
				const errMsg =
					readStringProp(res.data, "detail") ??
					readStringProp(res.data, "message") ??
					readStringProp(res.data, "error") ??
					`Radist.Online ответил HTTP ${res.status}`;
				return {
					ok: false,
					providerCode: "radist",
					crmMessageId,
					errorClass: mapRadistErrorClass(res.status),
					errorCode: `HTTP_${res.status}`,
					errorMessage: errMsg,
					httpStatus: res.status,
				};
			}

			const messageId =
				readStringProp(res.data, "message_id") ??
				readStringProp(res.data, "id") ??
				crmMessageId;

			return {
				ok: true,
				providerCode: "radist",
				providerMessageId: messageId,
				crmMessageId,
				deduplicated: false,
				rawStatus: "sent",
			};
		} catch (err: unknown) {
			if (err instanceof MessengerBridgeError) {
				return {
					ok: false,
					providerCode: "radist",
					crmMessageId,
					errorClass: err.errorClass,
					errorCode: err.code,
					errorMessage: err.message,
					httpStatus: err.statusCode,
				};
			}
			const aborted = err instanceof Error && err.name === "AbortError";
			return {
				ok: false,
				providerCode: "radist",
				crmMessageId,
				errorClass: aborted ? "timeout" : "network",
				errorCode: aborted ? "TIMEOUT" : "NETWORK_ERROR",
				errorMessage: err instanceof Error ? err.message : String(err),
			};
		}
	}

	verifyWebhookSignature(
		input: BridgeWebhookVerifyInput,
	): BridgeWebhookAuthResult {
		const secret = this.config.webhookSecret?.trim();
		if (!secret) {
			return {
				valid: false,
				reason: "Секрет вебхука Radist.Online не настроен.",
			};
		}

		const hmacSig = readHeaderCaseInsensitive(
			input.headers,
			"x-radist-signature",
		);
		if (hmacSig) {
			const ok = verifyHmacSignatureTimingSafe({
				rawBodyBuffer: input.rawBodyBuffer,
				providedSignature: hmacSig,
				secret,
				algorithm: "sha256",
				encoding: "hex",
				stripPrefix: "sha256=",
			});
			return ok
				? { valid: true }
				: { valid: false, reason: "Неверная HMAC-подпись Radist.Online." };
		}

		const apiKeyHeader = readHeaderCaseInsensitive(input.headers, "x-api-key");
		if (apiKeyHeader && timingSafeSecretCompare(apiKeyHeader, secret)) {
			return { valid: true };
		}

		const authBearer = extractBearerToken(
			readHeaderCaseInsensitive(input.headers, "authorization"),
		);
		if (authBearer && timingSafeSecretCompare(authBearer, secret)) {
			return { valid: true };
		}

		return {
			valid: false,
			reason: "Отсутствует или неверен токен авторизации вебхука Radist.Online.",
		};
	}

	mapDeliveryStatus(rawStatus: string): BridgeNormalizedDeliveryStatus {
		switch (rawStatus.trim().toLowerCase()) {
			case "pending":
			case "queued":
			case "sent":
				return "in_transit";
			case "delivered":
			case "read":
				return "delivered";
			case "error":
			case "failed":
			case "undelivered":
				return "failed";
			default:
				return "unknown";
		}
	}

	parseInboundWebhook(
		input: BridgeWebhookParseInput,
	): BridgeWebhookParsedResult {
		const eventType =
			readStringProp(input.parsedBody, "event_type") ??
			readStringProp(input.parsedBody, "event") ??
			"";
		const inboundMessages: BridgeWebhookInboundMessage[] = [];
		const statusReceipts: BridgeWebhookStatusReceipt[] = [];

		const eventObj = isPlainRecord(input.parsedBody.event)
			? input.parsedBody.event
			: input.parsedBody;
		const messageObj = isPlainRecord(eventObj.message)
			? eventObj.message
			: eventObj;

		if (
			eventType === "messages.create" ||
			readStringProp(messageObj, "direction") === "inbound"
		) {
			const direction = readStringProp(messageObj, "direction") ?? "inbound";
			if (direction === "inbound") {
				const msgId =
					readStringProp(messageObj, "message_id") ??
					readStringProp(messageObj, "id");
				const chatId =
					readStringProp(eventObj, "chat_id") ??
					readStringProp(messageObj, "chat_id");
				const phone = readStringProp(messageObj, "phone") ?? chatId;
				if (msgId && phone) {
					const rawChannel =
						readStringProp(eventObj, "messenger_type") ?? "whatsapp";
					const channel = normalizeRadistChannel(rawChannel);
					const textObj = isPlainRecord(messageObj.text)
						? messageObj.text
						: null;
					const text =
						(textObj ? readStringProp(textObj, "text") : undefined) ??
						readStringProp(messageObj, "text") ??
						"";
					inboundMessages.push({
						externalMessageId: msgId,
						channel,
						senderAddress: phone,
						senderPhoneE164:
							channel === "whatsapp" ? normalizeE164Phone(phone) : null,
						senderName: readStringProp(eventObj, "contact_name") ?? null,
						text,
						receivedAtIso:
							readStringProp(messageObj, "created_at") ??
							new Date().toISOString(),
						rawPayload: messageObj,
					});
				}
			}
		}

		if (
			eventType === "messages.delivery.delivered" ||
			eventType === "messages.delivery.read" ||
			eventType === "messages.delivery.error" ||
			eventType === "messages.status" ||
			eventType === "message_status"
		) {
			const msgId =
				readStringProp(messageObj, "message_id") ??
				readStringProp(messageObj, "id");
			const suffixStatus = eventType.startsWith("messages.delivery.")
				? eventType.slice("messages.delivery.".length)
				: undefined;
			const rawStatus =
				readStringProp(messageObj, "status") ?? suffixStatus;
			const errObj = isPlainRecord(eventObj.error)
				? eventObj.error
				: isPlainRecord(messageObj.error)
					? messageObj.error
					: null;
			const errMsg = errObj ? readStringProp(errObj, "message") : undefined;
			if (msgId && rawStatus) {
				statusReceipts.push({
					providerMessageId: msgId,
					status: this.mapDeliveryStatus(rawStatus),
					rawStatus,
					detail: errMsg
						? `Radist.Online ${rawStatus}: ${errMsg}`
						: `Radist.Online: ${rawStatus}`,
				});
			}
		}

		return {
			isHandshakeTest: false,
			inboundMessages,
			statusReceipts,
		};
	}

	async healthProbe(): Promise<BridgeHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const companyEncoded = encodeURIComponent(this.config.companyId.trim());
			const res = await ssrfSafeBridgeFetch(
				"radist",
				`bridge:radist:probe:${this.config.companyId}`,
				`${this.baseUrl}/companies/${companyEncoded}/connections/`,
				{
					method: "GET",
					headers: { "X-Api-Key": this.config.apiKey.trim() },
				},
				this.config.transport,
			);
			const latencyMs = Date.now() - startedAt;
			if (!res.ok) {
				return {
					ok: false,
					providerCode: "radist",
					latencyMs,
					humanMessageRu: `Radist.Online ответил HTTP ${res.status}.`,
					errorCode: `HTTP_${res.status}`,
				};
			}
			return {
				ok: true,
				providerCode: "radist",
				latencyMs,
				humanMessageRu: "Подключение к Radist.Online активно.",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				providerCode: "radist",
				latencyMs: Date.now() - startedAt,
				humanMessageRu:
					err instanceof Error
						? err.message
						: "Ошибка проверки подключения Radist.Online.",
				errorCode:
					err instanceof MessengerBridgeError ? err.code : "BRIDGE_PROBE_ERROR",
			};
		}
	}
}
