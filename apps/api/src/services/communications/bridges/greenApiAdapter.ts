/**
 * greenApiAdapter.ts — Green-API WhatsApp Bridge Adapter (W49C / H-23).
 *
 * Implements:
 * - `POST /waInstance{idInstance}/sendMessage/{apiTokenInstance}`
 * - `POST /waInstance{idInstance}/sendFileByUrl/{apiTokenInstance}` (SSRF-guarded mediaUrl)
 * - `GET /waInstance{idInstance}/getStateInstance/{apiTokenInstance}` health probe
 * - Webhook auth verification via `crypto.timingSafeEqual` (`Authorization` header / `webhookToken`)
 * - Inbound (`incomingMessageReceived`) & status (`outgoingMessageStatus`) parsing with E.164 normalization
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
	normalizeDigitsPhone,
	normalizeE164Phone,
	readHeaderCaseInsensitive,
	readStringProp,
	ssrfSafeBridgeFetch,
	timingSafeSecretCompare,
	validateSafeMediaUrl,
} from "./messengerBridgeTypes.js";

export const GREEN_API_DEFAULT_BASE_URL = "https://api.green-api.com";

export interface GreenApiAdapterConfig {
	readonly idInstance: string;
	readonly apiTokenInstance: string;
	readonly baseUrl?: string | undefined;
	readonly webhookToken?: string | undefined;
	readonly transport?: BridgeHttpTransportOptions | undefined;
}

function toGreenApiChatId(rawRecipient: string): string | null {
	const trimmed = rawRecipient.trim();
	if (/^\d{10,15}@(c\.us|g\.us)$/i.test(trimmed)) {
		return trimmed;
	}
	const digits = normalizeDigitsPhone(trimmed);
	return digits ? `${digits}@c.us` : null;
}

function mapGreenApiErrorClass(
	status: number,
): Extract<BridgeSendResult, { ok: false }>["errorClass"] {
	if (status === 401 || status === 403) return "auth";
	if (status === 429) return "rate_limited";
	if (status === 466) return "rate_limited";
	if (status >= 400 && status < 500) return "bad_request";
	if (status >= 500) return "server";
	return "unknown";
}

function extractGreenApiInboundText(
	messageData: Record<string, unknown>,
): { readonly text: string; readonly mediaUrl?: string | undefined } {
	const typeMessage = readStringProp(messageData, "typeMessage") ?? "";
	if (typeMessage === "textMessage") {
		const textObj = isPlainRecord(messageData.textMessageData)
			? messageData.textMessageData
			: null;
		return { text: (textObj ? readStringProp(textObj, "textMessage") : undefined) ?? "" };
	}
	if (typeMessage === "extendedTextMessage") {
		const extObj = isPlainRecord(messageData.extendedTextMessageData)
			? messageData.extendedTextMessageData
			: null;
		return { text: (extObj ? readStringProp(extObj, "text") : undefined) ?? "" };
	}
	const fileObj = isPlainRecord(messageData.fileMessageData)
		? messageData.fileMessageData
		: null;
	if (fileObj) {
		const caption = readStringProp(fileObj, "caption") ?? "";
		const downloadUrl = readStringProp(fileObj, "downloadUrl");
		const fileName = readStringProp(fileObj, "fileName");
		const label = fileName ? `[Файл: ${fileName}]` : "[Медиавложение]";
		return {
			text: caption ? `${label} ${caption}` : label,
			...(downloadUrl ? { mediaUrl: downloadUrl } : {}),
		};
	}
	const quoted = isPlainRecord(messageData.quotedMessage)
		? readStringProp(messageData.quotedMessage, "textMessage")
		: undefined;
	return { text: quoted ?? `[${typeMessage || "сообщение"}]` };
}

export class GreenApiAdapter implements IMessengerBridgeAdapter {
	readonly providerCode = "green_api" as const;
	readonly supportedChannels: readonly BridgeMessageChannel[] = ["whatsapp"];
	private readonly config: GreenApiAdapterConfig;
	private readonly baseUrl: string;

	constructor(config: GreenApiAdapterConfig) {
		if (!config.idInstance.trim() || !config.apiTokenInstance.trim()) {
			throw new MessengerBridgeError(
				"green_api",
				"GREEN_API_NOT_CONFIGURED",
				"Не заданы idInstance и apiTokenInstance для Green-API.",
				501,
				"not_configured",
			);
		}
		this.config = config;
		this.baseUrl = (config.baseUrl ?? GREEN_API_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
	}

	private instancePath(methodName: string): string {
		const inst = encodeURIComponent(this.config.idInstance.trim());
		const token = encodeURIComponent(this.config.apiTokenInstance.trim());
		return `${this.baseUrl}/waInstance${inst}/${methodName}/${token}`;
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
				providerCode: "green_api",
				crmMessageId,
				errorClass: secrecy.errorClass,
				errorCode: "MEDICAL_SECRECY_VIOLATION",
				errorMessage: secrecy.errorMessage,
			};
		}

		const chatId = input.chatIdOverride?.trim() || toGreenApiChatId(input.to);
		if (!chatId) {
			return {
				ok: false,
				providerCode: "green_api",
				crmMessageId,
				errorClass: "recipient_unavailable",
				errorCode: "INVALID_PHONE",
				errorMessage: "Некорректный номер телефона получателя для Green-API.",
			};
		}

		return this.postGreenApi(
			"sendMessage",
			{
				chatId,
				message: secrecy.text,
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
					providerCode: "green_api",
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
				"green_api",
				input.mediaUrl,
				this.config.transport,
			);
		} catch (err: unknown) {
			if (err instanceof MessengerBridgeError) {
				return {
					ok: false,
					providerCode: "green_api",
					crmMessageId,
					errorClass: err.errorClass,
					errorCode: err.code,
					errorMessage: err.message,
					httpStatus: err.statusCode,
				};
			}
			throw err;
		}

		const chatId = input.chatIdOverride?.trim() || toGreenApiChatId(input.to);
		if (!chatId) {
			return {
				ok: false,
				providerCode: "green_api",
				crmMessageId,
				errorClass: "recipient_unavailable",
				errorCode: "INVALID_PHONE",
				errorMessage: "Некорректный номер телефона получателя для Green-API.",
			};
		}

		return this.postGreenApi(
			"sendFileByUrl",
			{
				chatId,
				urlFile: safeMediaUrl,
				fileName: input.fileName?.trim() || "document.pdf",
				...(input.caption ? { caption: input.caption } : {}),
			},
			crmMessageId,
		);
	}

	private async postGreenApi(
		methodName: string,
		body: Record<string, unknown>,
		crmMessageId: string,
	): Promise<BridgeSendResult> {
		try {
			const res = await ssrfSafeBridgeFetch(
				"green_api",
				`bridge:green_api:${this.config.idInstance}`,
				this.instancePath(methodName),
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				},
				this.config.transport,
			);

			if (!res.ok) {
				const errMsg =
					readStringProp(res.data, "message") ??
					readStringProp(res.data, "error") ??
					`Green-API ответил HTTP ${res.status}`;
				return {
					ok: false,
					providerCode: "green_api",
					crmMessageId,
					errorClass: mapGreenApiErrorClass(res.status),
					errorCode: `HTTP_${res.status}`,
					errorMessage: errMsg,
					httpStatus: res.status,
				};
			}

			const idMessage = readStringProp(res.data, "idMessage") ?? null;
			return {
				ok: true,
				providerCode: "green_api",
				providerMessageId: idMessage,
				crmMessageId,
				deduplicated: false,
				rawStatus: "sent",
			};
		} catch (err: unknown) {
			if (err instanceof MessengerBridgeError) {
				return {
					ok: false,
					providerCode: "green_api",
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
				providerCode: "green_api",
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
		const expectedToken = this.config.webhookToken?.trim();
		if (!expectedToken) {
			return {
				valid: false,
				reason: "Токен авторизации вебхука Green-API не настроен.",
			};
		}
		const authHeader = readHeaderCaseInsensitive(
			input.headers,
			"authorization",
		);
		const token = extractBearerToken(authHeader);
		if (token && timingSafeSecretCompare(token, expectedToken)) {
			return { valid: true };
		}
		return {
			valid: false,
			reason: "Неверный токен авторизации вебхука Green-API.",
		};
	}

	mapDeliveryStatus(rawStatus: string): BridgeNormalizedDeliveryStatus {
		switch (rawStatus.trim().toLowerCase()) {
			case "sent":
			case "inprogress":
				return "in_transit";
			case "delivered":
			case "read":
				return "delivered";
			case "failed":
			case "noaccount":
			case "notingroup":
			case "yellowcard":
			case "error":
				return "failed";
			default:
				return "unknown";
		}
	}

	parseInboundWebhook(
		input: BridgeWebhookParseInput,
	): BridgeWebhookParsedResult {
		const typeWebhook = readStringProp(input.parsedBody, "typeWebhook") ?? "";
		const inboundMessages: BridgeWebhookInboundMessage[] = [];
		const statusReceipts: BridgeWebhookStatusReceipt[] = [];

		if (typeWebhook === "incomingMessageReceived") {
			const idMessage = readStringProp(input.parsedBody, "idMessage");
			const senderData = isPlainRecord(input.parsedBody.senderData)
				? input.parsedBody.senderData
				: null;
			const messageData = isPlainRecord(input.parsedBody.messageData)
				? input.parsedBody.messageData
				: null;

			const senderRaw =
				(senderData ? readStringProp(senderData, "sender") : undefined) ??
				(senderData ? readStringProp(senderData, "chatId") : undefined);
			if (idMessage && senderRaw && messageData) {
				const extracted = extractGreenApiInboundText(messageData);
				const senderPhoneE164 = normalizeE164Phone(senderRaw);
				const senderName =
					(senderData
						? readStringProp(senderData, "senderName") ??
							readStringProp(senderData, "chatName")
						: undefined) ?? null;

				const rawTs = input.parsedBody.timestamp;
				const receivedAtIso =
					typeof rawTs === "number" && Number.isFinite(rawTs)
						? new Date(rawTs > 1e11 ? rawTs : rawTs * 1000).toISOString()
						: new Date().toISOString();

				inboundMessages.push({
					externalMessageId: idMessage,
					channel: "whatsapp",
					senderAddress: senderRaw,
					senderPhoneE164,
					senderName,
					text: extracted.text,
					...(extracted.mediaUrl ? { mediaUrl: extracted.mediaUrl } : {}),
					receivedAtIso,
					rawPayload: input.parsedBody,
				});
			}
		} else if (typeWebhook === "outgoingMessageStatus") {
			const idMessage = readStringProp(input.parsedBody, "idMessage");
			const rawStatus = readStringProp(input.parsedBody, "status");
			if (idMessage && rawStatus) {
				const reason = readStringProp(input.parsedBody, "description");
				statusReceipts.push({
					providerMessageId: idMessage,
					status: this.mapDeliveryStatus(rawStatus),
					rawStatus,
					detail: reason
						? `Green-API ${rawStatus}: ${reason}`
						: `Green-API: ${rawStatus}`,
				});
			}
		}

		return {
			isHandshakeTest: typeWebhook === "stateInstanceChanged",
			inboundMessages,
			statusReceipts,
		};
	}

	async healthProbe(): Promise<BridgeHealthProbeResult> {
		const startedAt = Date.now();
		try {
			const res = await ssrfSafeBridgeFetch(
				"green_api",
				`bridge:green_api:probe:${this.config.idInstance}`,
				this.instancePath("getStateInstance"),
				{ method: "GET" },
				this.config.transport,
			);
			const latencyMs = Date.now() - startedAt;
			const stateInstance = readStringProp(res.data, "stateInstance");
			if (!res.ok) {
				return {
					ok: false,
					providerCode: "green_api",
					latencyMs,
					humanMessageRu: `Green-API ответил HTTP ${res.status}.`,
					errorCode: `HTTP_${res.status}`,
				};
			}
			if (stateInstance && stateInstance !== "authorized") {
				return {
					ok: false,
					providerCode: "green_api",
					latencyMs,
					humanMessageRu: `Инстанс Green-API не авторизован (статус: ${stateInstance}).`,
					errorCode: `STATE_${stateInstance.toUpperCase()}`,
				};
			}
			return {
				ok: true,
				providerCode: "green_api",
				latencyMs,
				humanMessageRu: "Подключение к WhatsApp через Green-API активно.",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				providerCode: "green_api",
				latencyMs: Date.now() - startedAt,
				humanMessageRu:
					err instanceof Error
						? err.message
						: "Ошибка проверки подключения Green-API.",
				errorCode:
					err instanceof MessengerBridgeError ? err.code : "BRIDGE_PROBE_ERROR",
			};
		}
	}
}
