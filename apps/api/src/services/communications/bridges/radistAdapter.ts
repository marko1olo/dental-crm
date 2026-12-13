/**
 * radistAdapter.ts — Radist.Online v2 Messenger Bridge Adapter (W49C / H-23).
 *
 * Implements:
 * - `X-Api-Key` authentication against `https://api.radist.online/v2`
 * - `POST /v2/companies/{companyId}/messaging/messages/` with `idempotency_key`
 * - Webhook HMAC-SHA256 / API-key verification via `crypto.timingSafeEqual`
 * - Inbound (`messages.create`) and delivery status (`messages.status`) parsing
 */

import { generateUuidV7 } from "@dental/shared";
import {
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
		const target = this.buildTargetFields(
			input.to,
			channel,
			input.chatIdOverride,
		);
		if (!target) {
			return {
				ok: false,
				providerCode: "radist",
				crmMessageId,
				errorClass: "recipient_unavailable",
				errorCode: "INVALID_RECIPIENT",
				errorMessage: "Некорректный адрес получателя для Radist.Online.",
			};
		}

		return this.postRadistMessage(
			{
				connection_id: Number(this.config.connectionId) || this.config.connectionId,
				...target,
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
		const target = this.buildTargetFields(
			input.to,
			channel,
			input.chatIdOverride,
		);
		if (!target) {
			return {
				ok: false,
				providerCode: "radist",
				crmMessageId,
				errorClass: "recipient_unavailable",
				errorCode: "INVALID_RECIPIENT",
				errorMessage: "Некорректный адрес получателя для Radist.Online.",
			};
		}

		return this.postRadistMessage(
			{
				connection_id: Number(this.config.connectionId) || this.config.connectionId,
				...target,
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

	private buildTargetFields(
		to: string,
		channel: BridgeMessageChannel,
		chatIdOverride?: string,
	): Record<string, unknown> | null {
		if (chatIdOverride && chatIdOverride.trim().length > 0) {
			const parsedNum = Number(chatIdOverride.trim());
			return {
				chat_id: Number.isSafeInteger(parsedNum)
					? parsedNum
					: chatIdOverride.trim(),
			};
		}
		if (channel === "whatsapp") {
			const e164 = normalizeE164Phone(to);
			return e164 ? { phone: e164 } : null;
		}
		const trimmed = to.trim();
		return trimmed.length > 0 ? { username: trimmed } : null;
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

		if (eventType === "messages.status" || eventType === "message_status") {
			const msgId =
				readStringProp(messageObj, "message_id") ??
				readStringProp(messageObj, "id");
			const rawStatus = readStringProp(messageObj, "status");
			if (msgId && rawStatus) {
				statusReceipts.push({
					providerMessageId: msgId,
					status: this.mapDeliveryStatus(rawStatus),
					rawStatus,
					detail: `Radist.Online: ${rawStatus}`,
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
