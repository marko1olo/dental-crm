/**
 * pactAdapter.ts — Pact.im Omnichannel Bridge Adapter (W49C / H-23).
 *
 * Implements:
 * - `POST /api/p2/conversations/{conversationId}/messages` (`Authorization: Bearer`) for p2 conversations
 * - Legacy `X-Private-Api-Token` `POST /p1/companies/{companyId}/messages` & `conversations/{id}/messages` when targeting `/p1`
 * - Webhook HMAC-SHA512 verification (`crypto.timingSafeEqual`) with legacy HMAC-SHA256 / token compatibility
 * - Inbound message & delivery status parsing for whatsapp, telegram, viber, vk
 *
 * Note: Official Pact.im Embed docs specify HMAC-SHA512 (`https://pact.im/`); public Pact v2 webhook docs
 * do not publish a single canonical signature header name, so we accept `x-pact-signature` / `x-hub-signature-512`.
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

export const PACT_DEFAULT_BASE_URL = "https://api.pact.im/p1";
export const PACT_P2_DEFAULT_BASE_URL = "https://api.pact.im/api/p2";

export interface PactAdapterConfig {
	readonly apiToken: string;
	readonly companyId: string;
	readonly defaultProvider?: BridgeMessageChannel | undefined;
	readonly apiVersion?: "p1" | "p2" | undefined;
	readonly baseUrl?: string | undefined;
	readonly webhookSecret?: string | undefined;
	readonly transport?: BridgeHttpTransportOptions | undefined;
}

function mapPactProviderChannel(
	channel: BridgeMessageChannel | undefined,
	fallback: BridgeMessageChannel,
): "whatsapp" | "telegram_personal" | "viber" | "vk" {
	const resolved = channel ?? fallback;
	switch (resolved) {
		case "telegram":
			return "telegram_personal";
		case "viber":
			return "viber";
		case "vk":
			return "vk";
		case "whatsapp":
		default:
			return "whatsapp";
	}
}

function normalizePactInboundChannel(rawProvider: string): BridgeMessageChannel {
	const low = rawProvider.trim().toLowerCase();
	if (low.includes("telegram")) return "telegram";
	if (low.includes("viber")) return "viber";
	if (low.includes("vk")) return "vk";
	return "whatsapp";
}

function mapPactErrorClass(
	status: number,
): Extract<BridgeSendResult, { ok: false }>["errorClass"] {
	if (status === 401 || status === 403) return "auth";
	if (status === 429) return "rate_limited";
	if (status === 402) return "insufficient_funds";
	if (status >= 400 && status < 500) return "bad_request";
	if (status >= 500) return "server";
	return "unknown";
}

export class PactAdapter implements IMessengerBridgeAdapter {
	readonly providerCode = "pact" as const;
	readonly supportedChannels: readonly BridgeMessageChannel[] = [
		"whatsapp",
		"telegram",
		"viber",
		"vk",
	];
	private readonly config: PactAdapterConfig;
	private readonly baseUrl: string;
	private readonly defaultProvider: BridgeMessageChannel;

	constructor(config: PactAdapterConfig) {
		if (!config.apiToken.trim() || !config.companyId.trim()) {
			throw new MessengerBridgeError(
				"pact",
				"PACT_NOT_CONFIGURED",
				"Не заданы apiToken и companyId для Pact.",
				501,
				"not_configured",
			);
		}
		this.config = config;
		this.baseUrl = (config.baseUrl ?? PACT_DEFAULT_BASE_URL).replace(
			/\/+$/,
			"",
		);
		this.defaultProvider = config.defaultProvider ?? "whatsapp";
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
				providerCode: "pact",
				crmMessageId,
				errorClass: secrecy.errorClass,
				errorCode: "MEDICAL_SECRECY_VIOLATION",
				errorMessage: secrecy.errorMessage,
			};
		}

		return this.sendPactPayload(
			{
				to: input.to,
				text: secrecy.text,
				channel: input.channel,
				chatIdOverride: input.chatIdOverride,
				crmMessageId,
			},
			undefined,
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
					providerCode: "pact",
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
				"pact",
				input.mediaUrl,
				this.config.transport,
			);
		} catch (err: unknown) {
			if (err instanceof MessengerBridgeError) {
				return {
					ok: false,
					providerCode: "pact",
					crmMessageId,
					errorClass: err.errorClass,
					errorCode: err.code,
					errorMessage: err.message,
					httpStatus: err.statusCode,
				};
			}
			throw err;
		}

		return this.sendPactPayload(
			{
				to: input.to,
				text: input.caption ?? "",
				channel: input.channel,
				chatIdOverride: input.chatIdOverride,
				crmMessageId,
			},
			[
				{
					url: safeMediaUrl,
					name: input.fileName?.trim() || "file",
				},
			],
		);
	}

	private async sendPactPayload(
		params: {
			readonly to: string;
			readonly text: string;
			readonly channel?: BridgeMessageChannel | undefined;
			readonly chatIdOverride?: string | undefined;
			readonly crmMessageId: string;
		},
		attachments?: readonly { readonly url: string; readonly name: string }[],
	): Promise<BridgeSendResult> {
		const pactProvider = mapPactProviderChannel(
			params.channel,
			this.defaultProvider,
		);
		const companyEncoded = encodeURIComponent(this.config.companyId.trim());
		const conversationId = params.chatIdOverride?.trim();

		const explicitP1 =
			this.config.apiVersion === "p1" || /\/p1(?:\/|$)/i.test(this.baseUrl);
		const explicitP2 =
			this.config.apiVersion === "p2" || /\/p2(?:\/|$)/i.test(this.baseUrl);
		const useP2ConversationRoute =
			Boolean(conversationId) && (explicitP2 || !explicitP1);

		let endpointUrl: string;
		let headers: Record<string, string>;
		let body: Record<string, unknown>;

		if (conversationId && useP2ConversationRoute) {
			const p2Base = explicitP2 ? this.baseUrl : PACT_P2_DEFAULT_BASE_URL;
			endpointUrl = `${p2Base}/conversations/${encodeURIComponent(conversationId)}/messages`;
			headers = {
				Authorization: `Bearer ${this.config.apiToken.trim()}`,
				"Content-Type": "application/json",
			};
			body = {
				message: {
					type: "text",
					text: params.text,
				},
				external_id: params.crmMessageId,
				...(attachments ? { attachments: [...attachments] } : {}),
			};
		} else if (conversationId) {
			endpointUrl = `${this.baseUrl}/companies/${companyEncoded}/conversations/${encodeURIComponent(conversationId)}/messages`;
			headers = {
				"X-Private-Api-Token": this.config.apiToken.trim(),
				"Content-Type": "application/json",
			};
			body = {
				message: params.text,
				external_id: params.crmMessageId,
				...(attachments ? { attachments: [...attachments] } : {}),
			};
		} else {
			const recipient =
				pactProvider === "whatsapp" || pactProvider === "viber"
					? normalizeDigitsPhone(params.to)
					: params.to.trim();
			if (!recipient) {
				return {
					ok: false,
					providerCode: "pact",
					crmMessageId: params.crmMessageId,
					errorClass: "recipient_unavailable",
					errorCode: "INVALID_RECIPIENT",
					errorMessage: "Некорректный получатель для Pact.",
				};
			}
			endpointUrl = `${this.baseUrl}/companies/${companyEncoded}/messages`;
			headers = {
				"X-Private-Api-Token": this.config.apiToken.trim(),
				"Content-Type": "application/json",
			};
			body = {
				provider: pactProvider,
				recipient,
				message: params.text,
				external_id: params.crmMessageId,
				...(attachments ? { attachments: [...attachments] } : {}),
			};
		}

		try {
			const res = await ssrfSafeBridgeFetch(
				"pact",
				`bridge:pact:${this.config.companyId}`,
				endpointUrl,
				{
					method: "POST",
					headers,
					body: JSON.stringify(body),
				},
				this.config.transport,
			);

			if (!res.ok) {
				const msg =
					readStringProp(res.data, "message") ??
					readStringProp(res.data, "error") ??
					`Pact ответил HTTP ${res.status}`;
				return {
					ok: false,
					providerCode: "pact",
					crmMessageId: params.crmMessageId,
					errorClass: mapPactErrorClass(res.status),
					errorCode: `HTTP_${res.status}`,
					errorMessage: msg,
					httpStatus: res.status,
				};
			}

			const dataObj = isPlainRecord(res.data.data) ? res.data.data : res.data;
			const providerMessageId =
				readStringProp(dataObj, "external_id") ??
				readStringProp(dataObj, "id") ??
				params.crmMessageId;

			return {
				ok: true,
				providerCode: "pact",
				providerMessageId,
				crmMessageId: params.crmMessageId,
				deduplicated: false,
				rawStatus: "sent",
			};
		} catch (err: unknown) {
			if (err instanceof MessengerBridgeError) {
				return {
					ok: false,
					providerCode: "pact",
					crmMessageId: params.crmMessageId,
					errorClass: err.errorClass,
					errorCode: err.code,
					errorMessage: err.message,
					httpStatus: err.statusCode,
				};
			}
			const aborted = err instanceof Error && err.name === "AbortError";
			return {
				ok: false,
				providerCode: "pact",
				crmMessageId: params.crmMessageId,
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
				reason: "Секрет вебхука Pact не настроен.",
			};
		}

		const sig512Header = readHeaderCaseInsensitive(
			input.headers,
			"x-hub-signature-512",
		);
		if (sig512Header) {
			const ok =
				verifyHmacSignatureTimingSafe({
					rawBodyBuffer: input.rawBodyBuffer,
					providedSignature: sig512Header,
					secret,
					algorithm: "sha512",
					encoding: "hex",
					stripPrefix: "sha512=",
				}) ||
				verifyHmacSignatureTimingSafe({
					rawBodyBuffer: input.rawBodyBuffer,
					providedSignature: sig512Header,
					secret,
					algorithm: "sha512",
					encoding: "base64",
					stripPrefix: "sha512=",
				});
			return ok
				? { valid: true }
				: { valid: false, reason: "Неверная HMAC-SHA512 подпись вебхука Pact." };
		}

		const pactSig = readHeaderCaseInsensitive(input.headers, "x-pact-signature");
		if (pactSig) {
			const lowSig = pactSig.trim().toLowerCase();
			if (lowSig.startsWith("sha512=")) {
				const ok =
					verifyHmacSignatureTimingSafe({
						rawBodyBuffer: input.rawBodyBuffer,
						providedSignature: pactSig,
						secret,
						algorithm: "sha512",
						encoding: "hex",
						stripPrefix: "sha512=",
					}) ||
					verifyHmacSignatureTimingSafe({
						rawBodyBuffer: input.rawBodyBuffer,
						providedSignature: pactSig,
						secret,
						algorithm: "sha512",
						encoding: "base64",
						stripPrefix: "sha512=",
					});
				return ok
					? { valid: true }
					: { valid: false, reason: "Неверная HMAC-SHA512 подпись вебхука Pact." };
			}
			if (lowSig.startsWith("sha256=")) {
				const ok = verifyHmacSignatureTimingSafe({
					rawBodyBuffer: input.rawBodyBuffer,
					providedSignature: pactSig,
					secret,
					algorithm: "sha256",
					encoding: "hex",
					stripPrefix: "sha256=",
				});
				return ok
					? { valid: true }
					: { valid: false, reason: "Неверная HMAC-SHA256 подпись вебхука Pact." };
			}
			const ok =
				verifyHmacSignatureTimingSafe({
					rawBodyBuffer: input.rawBodyBuffer,
					providedSignature: pactSig,
					secret,
					algorithm: "sha512",
					encoding: "hex",
				}) ||
				verifyHmacSignatureTimingSafe({
					rawBodyBuffer: input.rawBodyBuffer,
					providedSignature: pactSig,
					secret,
					algorithm: "sha512",
					encoding: "base64",
				}) ||
				verifyHmacSignatureTimingSafe({
					rawBodyBuffer: input.rawBodyBuffer,
					providedSignature: pactSig,
					secret,
					algorithm: "sha256",
					encoding: "hex",
				});
			return ok
				? { valid: true }
				: { valid: false, reason: "Неверная HMAC-подпись вебхука Pact." };
		}

		const sigSha256 = readHeaderCaseInsensitive(
			input.headers,
			"x-hub-signature-256",
		);
		if (sigSha256) {
			const ok = verifyHmacSignatureTimingSafe({
				rawBodyBuffer: input.rawBodyBuffer,
				providedSignature: sigSha256,
				secret,
				algorithm: "sha256",
				encoding: "hex",
				stripPrefix: "sha256=",
			});
			if (ok) return { valid: true };
			return { valid: false, reason: "Неверная HMAC-подпись вебхука Pact." };
		}

		const tokenHeader = readHeaderCaseInsensitive(
			input.headers,
			"x-private-api-token",
		);
		if (tokenHeader && timingSafeSecretCompare(tokenHeader, secret)) {
			return { valid: true };
		}

		return {
			valid: false,
			reason: "Отсутствует или неверен заголовок проверки подписи Pact.",
		};
	}

	mapDeliveryStatus(rawStatus: string): BridgeNormalizedDeliveryStatus {
		switch (rawStatus.trim().toLowerCase()) {
			case "created":
			case "sending":
			case "sent":
				return "in_transit";
			case "delivered":
			case "read":
				return "delivered";
			case "failed":
			case "error":
			case "rejected":
				return "failed";
			default:
				return "unknown";
		}
	}

	parseInboundWebhook(
		input: BridgeWebhookParseInput,
	): BridgeWebhookParsedResult {
		const inboundMessages: BridgeWebhookInboundMessage[] = [];
		const statusReceipts: BridgeWebhookStatusReceipt[] = [];

		const eventType =
			readStringProp(input.parsedBody, "type") ??
			readStringProp(input.parsedBody, "event") ??
			"";
		const payload = isPlainRecord(input.parsedBody.data)
			? input.parsedBody.data
			: input.parsedBody;

		if (eventType === "message" || payload.income === true) {
			if (payload.income !== false) {
				const externalId =
					readStringProp(payload, "external_id") ??
					readStringProp(payload, "id");
				const senderAddr =
					readStringProp(payload, "sender_external_id") ??
					readStringProp(payload, "phone") ??
					readStringProp(payload, "conversation_id");
				if (externalId && senderAddr) {
					const rawProvider =
						readStringProp(payload, "provider") ?? "whatsapp";
					const channel = normalizePactInboundChannel(rawProvider);
					const text =
						readStringProp(payload, "message") ??
						readStringProp(payload, "text") ??
						"";
					inboundMessages.push({
						externalMessageId: externalId,
						channel,
						senderAddress: senderAddr,
						senderPhoneE164:
							channel === "whatsapp" || channel === "viber"
								? normalizeE164Phone(senderAddr)
								: null,
						senderName: readStringProp(payload, "sender_name") ?? null,
						text,
						receivedAtIso:
							readStringProp(payload, "created_at") ??
							new Date().toISOString(),
						rawPayload: payload,
					});
				}
			}
		}

		if (eventType === "message_status" || readStringProp(payload, "status")) {
			const msgId =
				readStringProp(payload, "external_id") ??
				readStringProp(payload, "message_id") ??
				readStringProp(payload, "id");
			const rawStatus = readStringProp(payload, "status");
			if (msgId && rawStatus && payload.income !== true) {
				const errText = readStringProp(payload, "error_message");
				statusReceipts.push({
					providerMessageId: msgId,
					status: this.mapDeliveryStatus(rawStatus),
					rawStatus,
					detail: errText ? `Pact ${rawStatus}: ${errText}` : `Pact: ${rawStatus}`,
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
			const res = await ssrfSafeBridgeFetch(
				"pact",
				`bridge:pact:probe:${this.config.companyId}`,
				`${this.baseUrl}/companies/${encodeURIComponent(this.config.companyId.trim())}`,
				{
					method: "GET",
					headers: {
						"X-Private-Api-Token": this.config.apiToken.trim(),
					},
				},
				this.config.transport,
			);
			const latencyMs = Date.now() - startedAt;
			if (!res.ok) {
				return {
					ok: false,
					providerCode: "pact",
					latencyMs,
					humanMessageRu: `Pact отклонил запрос (HTTP ${res.status}).`,
					errorCode: `HTTP_${res.status}`,
				};
			}
			return {
				ok: true,
				providerCode: "pact",
				latencyMs,
				humanMessageRu: "Подключение к мессенджер-мосту Pact активно.",
			};
		} catch (err: unknown) {
			return {
				ok: false,
				providerCode: "pact",
				latencyMs: Date.now() - startedAt,
				humanMessageRu:
					err instanceof Error ? err.message : "Ошибка проверки Pact.",
				errorCode:
					err instanceof MessengerBridgeError ? err.code : "BRIDGE_PROBE_ERROR",
			};
		}
	}
}
