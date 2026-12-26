/**
 * smscRuAdapter.ts — Unified RF SMS Bridge Adapter (SMSC.ru & SMS.ru) (W49C / H-23).
 *
 * Implements `IMessengerBridgeAdapter` over SSRF-safe HTTP transport without `any` / `as T`:
 * - SMSC.ru: `POST /sys/send.php` (fmt=3, cost=3, numeric idempotency id) + `/sys/balance.php`
 * - SMS.ru: `POST /sms/send` (json=1) + `/my/balance`
 * - Webhook receipt verification (`crypto.timingSafeEqual`) & parsing via `deliveryReceipts.ts`
 * - Strict E.164 normalization & 152-FZ secrecy filter
 */

import { generateUuidV7 } from "@dental/shared";
import {
	parseSmscReceipt,
	parseSmsRuReceipts,
} from "../deliveryReceipts.js";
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
} from "./messengerBridgeTypes.js";

export type SmsBridgeSubProvider = "smsc" | "smsru";

export interface SmscRuAdapterConfig {
	readonly subProvider: SmsBridgeSubProvider;
	readonly apiId?: string | undefined;
	readonly login?: string | undefined;
	readonly password?: string | undefined;
	readonly sender?: string | undefined;
	readonly baseUrl?: string | undefined;
	readonly webhookSecret?: string | undefined;
	readonly transport?: BridgeHttpTransportOptions | undefined;
}

const DEFAULT_BASE_URLS: Readonly<Record<SmsBridgeSubProvider, string>> = {
	smsc: "https://smsc.ru",
	smsru: "https://sms.ru",
};

// SMSC.ru requires numeric `id` in [1, 2147483647] (https://smsc.ru/api/http/send/sms/).
// `Math.abs(hash | 0)` overflows for -2147483648 and yields 0 on empty/zero hash.
function numericSmscIdFromKey(key: string): string {
	let hash = 0;
	for (let index = 0; index < key.length; index += 1) {
		hash = (hash * 31 + key.charCodeAt(index)) | 0;
	}
	return String(((hash >>> 0) % 2_147_483_647) + 1);
}

function classifySmsRuErrorCode(
	code: number | null,
): Extract<BridgeSendResult, { ok: false }>["errorClass"] {
	if (code === 200 || code === 300 || code === 301 || code === 302) return "auth";
	if (code === 201) return "insufficient_funds";
	if (code === 202 || code === 207 || code === 209) return "recipient_unavailable";
	if (code === 206 || code === 230) return "rate_limited";
	if (code === 220) return "server";
	if (code !== null && code >= 200) return "bad_request";
	return "unknown";
}

function classifySmscErrorCode(
	code: number | null,
): Extract<BridgeSendResult, { ok: false }>["errorClass"] {
	if (code === 2 || code === 4) return "auth";
	if (code === 3) return "insufficient_funds";
	if (code === 7 || code === 8) return "recipient_unavailable";
	if (code === 9) return "rate_limited";
	if (code === 1 || code === 5 || code === 6) return "bad_request";
	return "unknown";
}

export class SmscRuAdapter implements IMessengerBridgeAdapter {
	readonly providerCode = "smsc_ru" as const;
	readonly supportedChannels: readonly BridgeMessageChannel[] = ["sms"];
	private readonly config: SmscRuAdapterConfig;
	private readonly baseUrl: string;

	constructor(config: SmscRuAdapterConfig) {
		if (config.subProvider === "smsru" && !config.apiId?.trim()) {
			throw new MessengerBridgeError(
				"smsc_ru",
				"SMSRU_NOT_CONFIGURED",
				"Не задан apiId для SMS.ru.",
				501,
				"not_configured",
			);
		}
		if (
			config.subProvider === "smsc" &&
			(!config.login?.trim() || !config.password?.trim())
		) {
			throw new MessengerBridgeError(
				"smsc_ru",
				"SMSC_NOT_CONFIGURED",
				"Не заданы login и password для SMSC.ru.",
				501,
				"not_configured",
			);
		}
		this.config = config;
		this.baseUrl = (
			config.baseUrl ?? DEFAULT_BASE_URLS[config.subProvider]
		).replace(/\/+$/, "");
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
				providerCode: "smsc_ru",
				crmMessageId,
				errorClass: secrecy.errorClass,
				errorCode: "MEDICAL_SECRECY_VIOLATION",
				errorMessage: secrecy.errorMessage,
			};
		}

		const msisdn = normalizeDigitsPhone(input.to);
		if (!msisdn || msisdn.length < 11) {
			return {
				ok: false,
				providerCode: "smsc_ru",
				crmMessageId,
				errorClass: "recipient_unavailable",
				errorCode: "INVALID_MSISDN",
				errorMessage: "Номер получателя не приведён к формату E.164.",
			};
		}

		if (this.config.subProvider === "smsru") {
			return this.sendViaSmsRu(msisdn, secrecy.text, crmMessageId);
		}
		return this.sendViaSmsc(msisdn, secrecy.text, crmMessageId);
	}

	async sendMedia(input: BridgeSendMediaInput): Promise<BridgeSendResult> {
		const crmMessageId = input.crmMessageId?.trim() || generateUuidV7();
		return {
			ok: false,
			providerCode: "smsc_ru",
			crmMessageId,
			errorClass: "bad_request",
			errorCode: "SMS_MEDIA_UNSUPPORTED",
			errorMessage:
				"SMS-шлюз не поддерживает прямую отправку бинарных медиафайлов.",
		};
	}

	private async sendViaSmsRu(
		msisdn: string,
		text: string,
		crmMessageId: string,
	): Promise<BridgeSendResult> {
		const form = new URLSearchParams({
			api_id: this.config.apiId?.trim() ?? "",
			to: msisdn,
			msg: text,
			json: "1",
		});
		if (this.config.sender?.trim()) {
			form.set("from", this.config.sender.trim());
		}

		try {
			const res = await ssrfSafeBridgeFetch(
				"smsc_ru",
				"bridge:smsc_ru:smsru",
				`${this.baseUrl}/sms/send`,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
					},
					body: form.toString(),
				},
				this.config.transport,
			);

			if (!res.ok) {
				return {
					ok: false,
					providerCode: "smsc_ru",
					crmMessageId,
					errorClass: res.status >= 500 ? "server" : "bad_request",
					errorCode: `HTTP_${res.status}`,
					errorMessage: `Шлюз SMS.ru ответил HTTP ${res.status}`,
					httpStatus: res.status,
				};
			}

			const smsMap = isPlainRecord(res.data.sms) ? res.data.sms : null;
			const perRecipient =
				smsMap && isPlainRecord(smsMap[msisdn]) ? smsMap[msisdn] : null;
			const statusCodeRaw =
				perRecipient?.status_code ?? res.data.status_code;
			const statusCode =
				typeof statusCodeRaw === "number" ? statusCodeRaw : null;

			if (statusCode === 100) {
				const smsId = perRecipient
					? readStringProp(perRecipient, "sms_id")
					: undefined;
				return {
					ok: true,
					providerCode: "smsc_ru",
					providerMessageId: smsId ?? null,
					crmMessageId,
					deduplicated: false,
					rawStatus: "sent",
					segments: null,
				};
			}

			const statusText =
				(perRecipient
					? readStringProp(perRecipient, "status_text")
					: undefined) ??
				readStringProp(res.data, "status_text") ??
				`SMS.ru вернул код ${statusCode ?? "unknown"}`;

			return {
				ok: false,
				providerCode: "smsc_ru",
				crmMessageId,
				errorClass: classifySmsRuErrorCode(statusCode),
				errorCode: statusCode !== null ? String(statusCode) : null,
				errorMessage: statusText,
			};
		} catch (err: unknown) {
			return this.handleTransportError(err, crmMessageId);
		}
	}

	private async sendViaSmsc(
		msisdn: string,
		text: string,
		crmMessageId: string,
	): Promise<BridgeSendResult> {
		const form = new URLSearchParams({
			login: this.config.login?.trim() ?? "",
			psw: this.config.password?.trim() ?? "",
			phones: msisdn,
			mes: text,
			charset: "utf-8",
			fmt: "3",
			cost: "3",
			id: numericSmscIdFromKey(crmMessageId),
		});
		if (this.config.sender?.trim()) {
			form.set("sender", this.config.sender.trim());
		}

		try {
			const res = await ssrfSafeBridgeFetch(
				"smsc_ru",
				"bridge:smsc_ru:smsc",
				`${this.baseUrl}/sys/send.php`,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
					},
					body: form.toString(),
				},
				this.config.transport,
			);

			if (!res.ok) {
				return {
					ok: false,
					providerCode: "smsc_ru",
					crmMessageId,
					errorClass: res.status >= 500 ? "server" : "bad_request",
					errorCode: `HTTP_${res.status}`,
					errorMessage: `Шлюз SMSC.ru ответил HTTP ${res.status}`,
					httpStatus: res.status,
				};
			}

			if (
				res.data.error !== undefined ||
				typeof res.data.error_code === "number"
			) {
				const errCode =
					typeof res.data.error_code === "number" ? res.data.error_code : null;
				return {
					ok: false,
					providerCode: "smsc_ru",
					crmMessageId,
					errorClass: classifySmscErrorCode(errCode),
					errorCode: errCode !== null ? String(errCode) : null,
					errorMessage:
						readStringProp(res.data, "error") ??
						`SMSC.ru отклонил отправку (код ${errCode ?? "unknown"})`,
				};
			}

			const providerId = readStringProp(res.data, "id") ?? null;
			const segments =
				typeof res.data.cnt === "number" && Number.isFinite(res.data.cnt)
					? res.data.cnt
					: null;

			return {
				ok: true,
				providerCode: "smsc_ru",
				providerMessageId: providerId,
				crmMessageId,
				deduplicated: false,
				rawStatus: "sent",
				segments,
			};
		} catch (err: unknown) {
			return this.handleTransportError(err, crmMessageId);
		}
	}

	private handleTransportError(
		err: unknown,
		crmMessageId: string,
	): BridgeSendResult {
		if (err instanceof MessengerBridgeError) {
			return {
				ok: false,
				providerCode: "smsc_ru",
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
			providerCode: "smsc_ru",
			crmMessageId,
			errorClass: aborted ? "timeout" : "network",
			errorCode: aborted ? "TIMEOUT" : "NETWORK_ERROR",
			errorMessage: err instanceof Error ? err.message : String(err),
		};
	}

	verifyWebhookSignature(
		input: BridgeWebhookVerifyInput,
	): BridgeWebhookAuthResult {
		const secret = this.config.webhookSecret?.trim();
		if (!secret) {
			return {
				valid: false,
				reason: "Секрет вебхука SMS-шлюза не настроен.",
			};
		}

		const headerSecret = readHeaderCaseInsensitive(
			input.headers,
			"x-dente-receipt-secret",
		);
		if (headerSecret && timingSafeSecretCompare(headerSecret, secret)) {
			return { valid: true };
		}

		const bearer = extractBearerToken(
			readHeaderCaseInsensitive(input.headers, "authorization"),
		);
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
			reason: "Неверный секрет обратного вызова SMS-шлюза.",
		};
	}

	mapDeliveryStatus(rawStatus: string): BridgeNormalizedDeliveryStatus {
		switch (rawStatus.trim().toLowerCase()) {
			case "in_transit":
			case "sent":
			case "0":
			case "-1":
			case "100":
			case "101":
			case "102":
				return "in_transit";
			case "delivered":
			case "read":
			case "1":
			case "2":
			case "103":
			case "110":
				return "delivered";
			case "failed":
			case "error":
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

		const dataRaw = input.parsedBody.data;
		if (typeof dataRaw === "string" && dataRaw.includes("=")) {
			for (const parsed of parseSmsRuReceipts(dataRaw)) {
				statusReceipts.push({
					providerMessageId: parsed.providerMessageId,
					status: parsed.state,
					rawStatus: parsed.state,
					detail: parsed.detail,
				});
			}
		}

		if (
			input.parsedBody.id !== undefined &&
			input.parsedBody.status !== undefined
		) {
			const smscReceipt = parseSmscReceipt(input.parsedBody);
			if (smscReceipt) {
				statusReceipts.push({
					providerMessageId: smscReceipt.providerMessageId,
					status: smscReceipt.state,
					rawStatus: String(input.parsedBody.status),
					detail: smscReceipt.detail,
				});
			}
		}

		const inboundPhone = readStringProp(input.parsedBody, "phone");
		const inboundText = readStringProp(input.parsedBody, "mes");
		if (inboundPhone && inboundText) {
			const externalId =
				readStringProp(input.parsedBody, "id") ?? generateUuidV7();
			inboundMessages.push({
				externalMessageId: externalId,
				channel: "sms",
				senderAddress: inboundPhone,
				senderPhoneE164: normalizeE164Phone(inboundPhone),
				senderName: null,
				text: inboundText,
				receivedAtIso: new Date().toISOString(),
				rawPayload: input.parsedBody,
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
			const url =
				this.config.subProvider === "smsru"
					? `${this.baseUrl}/my/balance`
					: `${this.baseUrl}/sys/balance.php`;
			const form =
				this.config.subProvider === "smsru"
					? new URLSearchParams({
							api_id: this.config.apiId?.trim() ?? "",
							json: "1",
						})
					: new URLSearchParams({
							login: this.config.login?.trim() ?? "",
							psw: this.config.password?.trim() ?? "",
							fmt: "3",
						});
			const res = await ssrfSafeBridgeFetch(
				"smsc_ru",
				`bridge:smsc_ru:probe:${this.config.subProvider}`,
				url,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
					},
					body: form.toString(),
				},
				this.config.transport,
			);
			const latencyMs = Date.now() - startedAt;
			if (!res.ok) {
				return {
					ok: false,
					providerCode: "smsc_ru",
					latencyMs,
					humanMessageRu: `SMS-шлюз ответил HTTP ${res.status}.`,
					errorCode: `HTTP_${res.status}`,
				};
			}
			return {
				ok: true,
				providerCode: "smsc_ru",
				latencyMs,
				humanMessageRu: `Подключение к ${this.config.subProvider.toUpperCase()} активно.`,
			};
		} catch (err: unknown) {
			return {
				ok: false,
				providerCode: "smsc_ru",
				latencyMs: Date.now() - startedAt,
				humanMessageRu:
					err instanceof Error ? err.message : "Ошибка проверки SMS-шлюза.",
				errorCode:
					err instanceof MessengerBridgeError ? err.code : "BRIDGE_PROBE_ERROR",
			};
		}
	}
}
