/**
 * wazzup24Adapter.ts — Wazzup24 API v3 Messenger Bridge Adapter (W49C / H-23).
 *
 * Implements:
 * - Authorization: Bearer {apiKey}
 * - `PATCH /v3/webhooks` webhook subscription setup (`messagesAndStatuses: true`)
 * - `POST /v3/message` with mandatory `crmMessageId` (UUIDv7)
 * - Idempotent handling of HTTP 400 `repeatedCrmMessageId` as SUCCESS (zero duplicate retries)
 * - Support for whatsapp, telegram, viber, vk & WABA HSM templates
 * - Webhook auth verification (`crypto.timingSafeEqual`) & inbound/status parsing
 */

import { generateUuidV7 } from "@dental/shared";
import { validateExternalHttpUrl } from "../../../ai/c1c4/ssrfEgressGuard.js";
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
	normalizeDigitsPhone,
	normalizeE164Phone,
	readHeaderCaseInsensitive,
	readStringProp,
	ssrfSafeBridgeFetch,
	timingSafeSecretCompare,
	validateSafeMediaUrl,
	verifyHmacSignatureTimingSafe,
} from "./messengerBridgeTypes.js";

export const WAZZUP24_DEFAULT_BASE_URL = "https://api.wazzup24.com/v3";

export interface Wazzup24AdapterConfig {
	readonly apiKey: string;
	readonly channelId: string;
	readonly defaultChatType?: BridgeMessageChannel | undefined;
	readonly baseUrl?: string | undefined;
	readonly webhookSecret?: string | undefined;
	readonly transport?: BridgeHttpTransportOptions | undefined;
}

export interface Wazzup24ConfigureWebhooksInput {
	readonly webhooksUri: string;
	readonly subscriptions?: {
		readonly messagesAndStatuses?: boolean | undefined;
		readonly contactsAndDealsCreation?: boolean | undefined;
		readonly messagesAndStatusesOnlyOnAnswer?: boolean | undefined;
	} | undefined;
}

export interface Wazzup24ConfigureWebhooksResult {
	readonly ok: boolean;
	readonly webhooksUri: string;
	readonly status: number;
}

function mapWazzupErrorClass(
	status: number,
): Extract<BridgeSendResult, { ok: false }>["errorClass"] {
	if (status === 401 || status === 403) return "auth";
	if (status === 429) return "rate_limited";
	if (status === 402) return "insufficient_funds";
	if (status >= 400 && status < 500) return "bad_request";
	if (status >= 500) return "server";
	return "unknown";
}

function isRepeatedCrmMessageIdResponse(
	status: number,
	data: Record<string, unknown>,
	rawText: string,
): boolean {
	if (status !== 400) return false;
	const errorVal = readStringProp(data, "error")?.toLowerCase() ?? "";
	const codeVal = readStringProp(data, "code")?.toLowerCase() ?? "";
	const descVal = readStringProp(data, "description")?.toLowerCase() ?? "";
	if (
		errorVal === "repeatedcrmmessageid" ||
		codeVal === "repeatedcrmmessageid" ||
		descVal.includes("repeatedcrmmessageid")
	) {
		return true;
	}
	if (Array.isArray(data.errors)) {
		for (const item of data.errors) {
			if (isPlainRecord(item)) {
				const itemErr = readStringProp(item, "error")?.toLowerCase() ?? "";
				const itemCode = readStringProp(item, "code")?.toLowerCase() ?? "";
				if (
					itemErr === "repeatedcrmmessageid" ||
					itemCode === "repeatedcrmmessageid"
				) {
					return true;
				}
			}
		}
	}
	return rawText.toLowerCase().includes("repeatedcrmmessageid");
}

function mapWazzupChatType(
	channel: BridgeMessageChannel | undefined,
	fallback: BridgeMessageChannel,
): "whatsapp" | "telegram" | "viber" | "vk" {
	const resolved = channel ?? fallback;
	switch (resolved) {
		case "telegram":
		case "viber":
		case "vk":
		case "whatsapp":
			return resolved;
		default:
			return "whatsapp";
	}
}

export class Wazzup24Adapter implements IMessengerBridgeAdapter {
	readonly providerCode = "wazzup24" as const;
	readonly supportedChannels: readonly BridgeMessageChannel[] = [
		"whatsapp",
		"telegram",
		"viber",
		"vk",
	];
	private readonly config: Wazzup24AdapterConfig;
	private readonly baseUrl: string;
	private readonly defaultChatType: BridgeMessageChannel;

	constructor(config: Wazzup24AdapterConfig) {
		if (!config.apiKey.trim()) {
			throw new MessengerBridgeError(
				"wazzup24",
				"WAZZUP24_NOT_CONFIGURED",
				"Не задан API-ключ Wazzup24.",
				501,
				"not_configured",
			);
		}
		if (!config.channelId.trim()) {
			throw new MessengerBridgeError(
				"wazzup24",
				"WAZZUP24_CHANNEL_MISSING",
				"Не задан channelId канала Wazzup24.",
				501,
				"not_configured",
			);
		}
		this.config = config;
		this.baseUrl = (config.baseUrl ?? WAZZUP24_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
		this.defaultChatType = config.defaultChatType ?? "whatsapp";
	}

	private resolveChatId(
		to: string,
		chatType: "whatsapp" | "telegram" | "viber" | "vk",
		chatIdOverride?: string,
	): string | null {
		if (chatIdOverride && chatIdOverride.trim().length > 0) {
			return chatIdOverride.trim();
		}
		if (chatType === "whatsapp" || chatType === "viber") {
			return normalizeDigitsPhone(to);
		}
		const trimmed = to.trim();
		return trimmed.length > 0 ? trimmed : null;
	}

	async configureWebhooks(
		input: Wazzup24ConfigureWebhooksInput,
	): Promise<Wazzup24ConfigureWebhooksResult> {
		const urlCheck = await validateExternalHttpUrl(input.webhooksUri, {
			allowTestLoopback: this.config.transport?.allowTestLoopback === true,
			explicitAllowedHosts: this.config.transport?.explicitAllowedHosts,
		});
		if (!urlCheck.valid || !urlCheck.normalizedUrl) {
			throw new MessengerBridgeError(
				"wazzup24",
				"WAZZUP24_WEBHOOK_SSRF_BLOCKED",
				urlCheck.error ?? "Адрес webhook Wazzup24 заблокирован политикой SSRF.",
				403,
				"ssrf_blocked",
			);
		}

		const response = await ssrfSafeBridgeFetch(
			"wazzup24",
			`bridge:wazzup24:${this.config.channelId}`,
			`${this.baseUrl}/webhooks`,
			{
				method: "PATCH",
				headers: {
					Authorization: `Bearer ${this.config.apiKey.trim()}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					webhooksUri: urlCheck.normalizedUrl,
					subscriptions: {
						messagesAndStatuses:
							input.subscriptions?.messagesAndStatuses ?? true,
						contactsAndDealsCreation:
							input.subscriptions?.contactsAndDealsCreation ?? false,
						...(input.subscriptions?.messagesAndStatusesOnlyOnAnswer !==
						undefined
							? {
									messagesAndStatusesOnlyOnAnswer:
										input.subscriptions.messagesAndStatusesOnlyOnAnswer,
								}
							: {}),
					},
				}),
			},
			this.config.transport,
		);

		if (!response.ok) {
			const msg =
				readStringProp(response.data, "description") ??
				readStringProp(response.data, "error") ??
				`Wazzup24 PATCH /v3/webhooks ответил HTTP ${response.status}`;
			throw new MessengerBridgeError(
				"wazzup24",
				"WAZZUP24_WEBHOOK_SETUP_FAILED",
				msg,
				response.status >= 500 ? 502 : response.status,
				mapWazzupErrorClass(response.status),
			);
		}

		return {
			ok: true,
			webhooksUri: urlCheck.normalizedUrl,
			status: response.status,
		};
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
				providerCode: "wazzup24",
				crmMessageId,
				errorClass: secrecy.errorClass,
				errorCode: "MEDICAL_SECRECY_VIOLATION",
				errorMessage: secrecy.errorMessage,
			};
		}

		const chatType = mapWazzupChatType(input.channel, this.defaultChatType);
		const chatId = this.resolveChatId(
			input.to,
			chatType,
			input.chatIdOverride,
		);
		if (!chatId) {
			return {
				ok: false,
				providerCode: "wazzup24",
				crmMessageId,
				errorClass: "recipient_unavailable",
				errorCode: "INVALID_RECIPIENT",
				errorMessage: "Некорректный адрес или телефон получателя для Wazzup24.",
			};
		}

		const payload: Record<string, unknown> = {
			channelId: this.config.channelId.trim(),
			chatType,
			chatId,
			text: secrecy.text,
			crmMessageId,
		};
		if (input.templateId) {
			payload.templateId = input.templateId;
			if (input.templateValues && input.templateValues.length > 0) {
				payload.templateValues = [...input.templateValues];
			}
		}

		return this.dispatchMessagePayload(payload, crmMessageId);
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
					providerCode: "wazzup24",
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
				"wazzup24",
				input.mediaUrl,
				this.config.transport,
			);
		} catch (err: unknown) {
			if (err instanceof MessengerBridgeError) {
				return {
					ok: false,
					providerCode: "wazzup24",
					crmMessageId,
					errorClass: err.errorClass,
					errorCode: err.code,
					errorMessage: err.message,
					httpStatus: err.statusCode,
				};
			}
			throw err;
		}

		const chatType = mapWazzupChatType(input.channel, this.defaultChatType);
		const chatId = this.resolveChatId(
			input.to,
			chatType,
			input.chatIdOverride,
		);
		if (!chatId) {
			return {
				ok: false,
				providerCode: "wazzup24",
				crmMessageId,
				errorClass: "recipient_unavailable",
				errorCode: "INVALID_RECIPIENT",
				errorMessage: "Некорректный адрес или телефон получателя для Wazzup24.",
			};
		}

		const payload: Record<string, unknown> = {
			channelId: this.config.channelId.trim(),
			chatType,
			chatId,
			contentUri: safeMediaUrl,
			crmMessageId,
			...(input.caption ? { text: input.caption } : {}),
		};

		return this.dispatchMessagePayload(payload, crmMessageId);
	}

	private async dispatchMessagePayload(
		payload: Record<string, unknown>,
		crmMessageId: string,
	): Promise<BridgeSendResult> {
		try {
			const response = await ssrfSafeBridgeFetch(
				"wazzup24",
				`bridge:wazzup24:${this.config.channelId}`,
				`${this.baseUrl}/message`,
				{
					method: "POST",
					headers: {
						Authorization: `Bearer ${this.config.apiKey.trim()}`,
						"Content-Type": "application/json",
					},
					body: JSON.stringify(payload),
				},
				this.config.transport,
			);

			if (
				isRepeatedCrmMessageIdResponse(
					response.status,
					response.data,
					response.rawText,
				)
			) {
				const existingId =
					readStringProp(response.data, "messageId") ?? crmMessageId;
				return {
					ok: true,
					providerCode: "wazzup24",
					providerMessageId: existingId,
					crmMessageId,
					deduplicated: true,
					rawStatus: "repeatedCrmMessageId",
				};
			}

			if (!response.ok) {
				const errorCode =
					readStringProp(response.data, "error") ??
					readStringProp(response.data, "code") ??
					`HTTP_${response.status}`;
				const errorMessage =
					readStringProp(response.data, "description") ??
					readStringProp(response.data, "message") ??
					`Wazzup24 ответил HTTP ${response.status}`;
				return {
					ok: false,
					providerCode: "wazzup24",
					crmMessageId,
					errorClass: mapWazzupErrorClass(response.status),
					errorCode,
					errorMessage,
					httpStatus: response.status,
				};
			}

			const messageId =
				readStringProp(response.data, "messageId") ?? crmMessageId;
			return {
				ok: true,
				providerCode: "wazzup24",
				providerMessageId: messageId,
				crmMessageId,
				deduplicated: false,
				rawStatus: "sent",
			};
		} catch (err: unknown) {
			if (err instanceof MessengerBridgeError) {
				return {
					ok: false,
					providerCode: "wazzup24",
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
				providerCode: "wazzup24",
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
				reason: "Секрет вебхука Wazzup24 не настроен.",
			};
		}

		const hmacHeader = readHeaderCaseInsensitive(
			input.headers,
			"x-wazzup-signature",
		);
		if (hmacHeader) {
			const ok = verifyHmacSignatureTimingSafe({
				rawBodyBuffer: input.rawBodyBuffer,
				providedSignature: hmacHeader,
				secret,
				algorithm: "sha256",
				encoding: "hex",
				stripPrefix: "sha256=",
			});
			return ok
				? { valid: true }
				: { valid: false, reason: "Неверная HMAC-подпись Wazzup24." };
		}

		const authHeader = readHeaderCaseInsensitive(
			input.headers,
			"authorization",
		);
		const bearer = extractBearerToken(authHeader);
		if (bearer && timingSafeSecretCompare(bearer, secret)) {
			return { valid: true };
		}

		const querySecret =
			input.query && typeof input.query.secret === "string"
				? input.query.secret.trim()
				: undefined;
		if (querySecret && timingSafeSecretCompare(querySecret, secret)) {
			return { valid: true };
		}

		return {
			valid: false,
			reason: "Отсутствует или неверен токен авторизации вебхука Wazzup24.",
		};
	}

	mapDeliveryStatus(rawStatus: string): BridgeNormalizedDeliveryStatus {
		switch (rawStatus.trim().toLowerCase()) {
			case "sent":
			case "queued":
			case "sending":
				return "in_transit";
			case "delivered":
			case "read":
			case "viewed":
				return "delivered";
			case "error":
			case "failed":
			case "rejected":
				return "failed";
			default:
				return "unknown";
		}
	}

	parseInboundWebhook(
		input: BridgeWebhookParseInput,
	): BridgeWebhookParsedResult {
		if (input.parsedBody.test === true) {
			return {
				isHandshakeTest: true,
				inboundMessages: [],
				statusReceipts: [],
			};
		}

		const inboundMessages: BridgeWebhookInboundMessage[] = [];
		const statusReceipts: BridgeWebhookStatusReceipt[] = [];

		const rawMessages = Array.isArray(input.parsedBody.messages)
			? input.parsedBody.messages
			: [];
		for (const item of rawMessages) {
			if (!isPlainRecord(item)) continue;
			if (item.isEcho === true) continue;

			const messageId = readStringProp(item, "messageId");
			const chatId = readStringProp(item, "chatId");
			if (!messageId || !chatId) continue;

			const rawChatType = readStringProp(item, "chatType") ?? "whatsapp";
			const channel: BridgeMessageChannel =
				rawChatType === "telegram" ||
				rawChatType === "viber" ||
				rawChatType === "vk"
					? rawChatType
					: "whatsapp";

			const contact = isPlainRecord(item.contact) ? item.contact : null;
			const senderName =
				(contact ? readStringProp(contact, "name") : undefined) ??
				readStringProp(item, "authorName") ??
				null;
			const rawPhone =
				(contact ? readStringProp(contact, "phone") : undefined) ?? chatId;
			const senderPhoneE164 =
				channel === "whatsapp" || channel === "viber"
					? normalizeE164Phone(rawPhone)
					: null;
			const text =
				readStringProp(item, "text") ??
				(readStringProp(item, "contentUri") ? "[Медиавложение]" : "");
			const mediaUrl = readStringProp(item, "contentUri");
			const receivedAtIso =
				readStringProp(item, "dateTime") ?? new Date().toISOString();

			inboundMessages.push({
				externalMessageId: messageId,
				channel,
				senderAddress: chatId,
				senderPhoneE164,
				senderName,
				text,
				...(mediaUrl ? { mediaUrl } : {}),
				receivedAtIso,
				rawPayload: item,
			});
		}

		const rawStatuses = Array.isArray(input.parsedBody.statuses)
			? input.parsedBody.statuses
			: [];
		for (const item of rawStatuses) {
			if (!isPlainRecord(item)) continue;
			const providerMessageId =
				readStringProp(item, "messageId") ??
				readStringProp(item, "crmMessageId");
			const rawStatus = readStringProp(item, "status");
			if (!providerMessageId || !rawStatus) continue;

			const crmMessageId = readStringProp(item, "crmMessageId");
			const status = this.mapDeliveryStatus(rawStatus);
			const errorText = isPlainRecord(item.error)
				? readStringProp(item.error, "description") ??
					readStringProp(item.error, "error")
				: readStringProp(item, "error");
			statusReceipts.push({
				providerMessageId,
				...(crmMessageId ? { crmMessageId } : {}),
				status,
				rawStatus,
				detail: errorText
					? `Wazzup24 ${rawStatus}: ${errorText}`
					: `Wazzup24: ${rawStatus}`,
			});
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
			const res = await ssrfSafeBridgeFetch(
				"wazzup24",
				`bridge:wazzup24:probe:${this.config.channelId}`,
				`${this.baseUrl}/channels`,
				{
					method: "GET",
					headers: {
						Authorization: `Bearer ${this.config.apiKey.trim()}`,
					},
				},
				this.config.transport,
			);
			const latencyMs = Date.now() - startedAt;
			if (!res.ok) {
				return {
					ok: false,
					providerCode: "wazzup24",
					latencyMs,
					humanMessageRu: `Wazzup24 отклонил проверку подключения (HTTP ${res.status}).`,
					errorCode: `HTTP_${res.status}`,
				};
			}
			return {
				ok: true,
				providerCode: "wazzup24",
				latencyMs,
				humanMessageRu: "Подключение к Wazzup24 API v3 активно.",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				providerCode: "wazzup24",
				latencyMs: Date.now() - startedAt,
				humanMessageRu:
					err instanceof Error
						? err.message
						: "Ошибка подключения к Wazzup24.",
				errorCode:
					err instanceof MessengerBridgeError ? err.code : "BRIDGE_PROBE_ERROR",
			};
		}
	}
}
