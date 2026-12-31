/**
 * whatsappTransport.ts — фактическая отправка сообщений в WhatsApp Cloud API.
 *
 * ЗАЧЕМ ЭТОТ ФАЙЛ ПОЯВИЛСЯ
 * Обработчик POST /api/whatsapp/send записывал строку в communication_events,
 * рассылал событие по WebSocket и печатал в консоль
 *
 *     console.log(`[WhatsApp Outbox] Sent to ${phone}: ${message}`)
 *
 * после чего возвращал `{ ok: true }`. Никакого обращения к API Meta в проекте
 * не было — только ссылка на документацию в комментарии. Администратор видел
 * «отправлено», в истории коммуникаций появлялась запись со статусом sent, а
 * пациент не получал ничего. Для напоминания о приёме это хуже, чем явная
 * ошибка: клиника уверена, что предупредила человека.
 *
 * Модуль повторяет устройство telegramTransport.ts: тайм-аут, разбор ответа,
 * классификация ошибки, никаких исключений наружу — вызывающий получает
 * размеченный результат.
 *
 * Документация: https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages
 */

import { createHmac } from "node:crypto";
import { OmnichannelTokenVault } from "./services/bots/OmnichannelTokenVault.js";
import { MessageTemplateEngine } from "./services/communications/MessageTemplateEngine.js";
import { parseRetryAfterSeconds } from "./smsTransport.js";
import { createApiLogger } from "./observability/logger.js";
import { outboundCircuitBreakerRegistry } from "./lib/outboundCircuitBreaker.js";

const logger = createApiLogger("whatsappTransport");

// Meta Graph API v25.0 (released 2026-02-18, supported until 2028-07-29; v21.0 expires 2027-01-21).
// Note: Meta sunsets MARKETING templates on Cloud API `/messages` (new accounts 2027-04-13, all 2027-10-13)
// in favor of `/marketing_messages`. Utility, authentication, and service messages remain on `/messages`.
// Docs: https://developers.facebook.com/docs/graph-api/changelog/versions
const GRAPH_API_VERSION = "v25.0";

export type WhatsappTransportResult =
	| {
			ok: true;
			providerMessageId: string | null;
			errorCode: null;
			errorClass: null;
			errorMessage: null;
	  }
	| {
			ok: false;
			providerMessageId: null;
			errorCode: number | null;
			errorClass:
				| "medical_secrecy_violation"
				| "not_configured"
				| "rate_limited"
				| "auth"
				| "recipient_unavailable"
				| "bad_request"
				| "timeout"
				| "network"
				| "server"
				| "unknown";
			errorMessage: string;
			retryAfterSeconds?: number | null | undefined;
	  };

export interface WhatsappCredentials {
	phoneNumberId: string;
	accessToken: string;
	appSecret?: string | null;
}

export interface WhatsappTemplateConfig {
	name: string;
	language?: { code: string } | string;
	parameters?: string[];
	components?: Array<{
		type: "header" | "body" | "button";
		sub_type?: string;
		index?: number;
		parameters: Array<{
			type: "text" | "currency" | "date_time" | "image" | "document" | "video";
			text?: string;
			currency?: { fallback_value: string; code: string; amount_1000: number };
			date_time?: { fallback_value: string };
		}>;
	}>;
}

export interface SendWhatsappTextInput extends WhatsappCredentials {
	/** Номер получателя в международном формате, только цифры. */
	toPhoneE164: string;
	text: string;
	template?: WhatsappTemplateConfig;
	timeoutMs?: number;
}

export type SendWhatsappTemplateInput = Omit<SendWhatsappTextInput, "text"> & {
	text?: string;
	template: WhatsappTemplateConfig;
};

function classifyWhatsappError(
	status: number,
): Extract<WhatsappTransportResult, { ok: false }>["errorClass"] {
	if (status === 429) return "rate_limited";
	if (status === 401 || status === 403) return "auth";
	// 131026 «Message undeliverable» приходит с кодом 400; отдельная ветка ниже.
	if (status >= 400 && status < 500) return "bad_request";
	if (status >= 500) return "server";
	return "unknown";
}

/**
 * Проверяет, что учётные данные заполнены. Пустая строка в базе — это «не
 * настроено», а не «настроено пустым значением».
 */
export function readWhatsappCredentials(config: {
	phoneNumberId?: string | null;
	accessToken?: string | null;
	appSecret?: string | null;
	organizationId?: string | null;
}): WhatsappCredentials | null {
	const phoneNumberId = config.phoneNumberId?.trim();
	let accessToken = config.accessToken?.trim();
	const appSecret = config.appSecret?.trim() || null;
	if (!phoneNumberId || !accessToken) return null;

	if (OmnichannelTokenVault.isEncrypted(accessToken)) {
		if (!config.organizationId) {
			logger.error(
				"[readWhatsappCredentials] Encrypted WhatsApp access token has no organizationId",
			);
			return null;
		}
		try {
			accessToken = OmnichannelTokenVault.decrypt(accessToken, config.organizationId);
		} catch (err: unknown) {
			logger.error(
				{ err, organizationId: config.organizationId },
				"[readWhatsappCredentials] Failed to decrypt WhatsApp access token",
			);
			return null;
		}
	}

	return { phoneNumberId, accessToken, appSecret };
}

/** «+7 (916) 123-45-67» → «79161234567». Cloud API принимает только цифры. */
export function normalizeWhatsappRecipient(
	raw: string | null | undefined,
): string | null {
	const digits = (raw ?? "").replace(/\D/g, "");
	if (digits.length < 10) return null;
	// Российские номера в базе часто хранятся с ведущей 8.
	if (digits.length === 11 && digits.startsWith("8"))
		return `7${digits.slice(1)}`;
	return digits;
}

export async function sendWhatsappTextMessage(
	input: SendWhatsappTextInput,
): Promise<WhatsappTransportResult> {
	// 152-ФЗ / 323-ФЗ: Защита врачебной тайны перед отправкой байтов в сокет WhatsApp Cloud API
	const leakCheck = MessageTemplateEngine.detectMedicalSecrecyLeaks(input.text);
	if (leakCheck.hasLeak) {
		return {
			ok: false,
			providerMessageId: null,
			errorCode: 422,
			errorClass: "medical_secrecy_violation",
			errorMessage: `152-ФЗ / 323-ФЗ ст. 13: Заблокирована отправка сообщения в WhatsApp Cloud API из-за риска разглашения врачебной тайны (${leakCheck.detectedTerms.join(", ")})`,
		};
	}

	const timeoutMs = Math.max(1000, Math.min(60_000, input.timeoutMs ?? 12_000));
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);

	try {
		const appSecret =
			input.appSecret?.trim() ||
			process.env.WHATSAPP_APP_SECRET?.trim() ||
			process.env.META_APP_SECRET?.trim() ||
			null;

		let url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(input.phoneNumberId)}/messages`;
		if (appSecret) {
			const proof = createHmac("sha256", appSecret)
				.update(input.accessToken)
				.digest("hex");
			url += `?appsecret_proof=${encodeURIComponent(proof)}`;
		}

		const requestPayload = input.template
			? {
					messaging_product: "whatsapp",
					recipient_type: "individual",
					to: input.toPhoneE164,
					type: "template",
					template: {
						name: input.template.name,
						language: {
							code:
								typeof input.template.language === "string"
									? input.template.language
									: input.template.language?.code || "ru",
						},
						components:
							input.template.components ||
							(input.template.parameters && input.template.parameters.length > 0
								? [
										{
											type: "body",
											parameters: input.template.parameters.map((p) => ({
												type: "text",
												text: p,
											})),
										},
									]
								: undefined),
					},
				}
			: {
					messaging_product: "whatsapp",
					recipient_type: "individual",
					to: input.toPhoneE164,
					type: "text",
					text: { preview_url: false, body: input.text },
				};

		const response = await outboundCircuitBreakerRegistry.fetchWithCircuit(
			"whatsapp",
			url,
			{
				method: "POST",
				headers: {
					authorization: `Bearer ${input.accessToken}`,
					"content-type": "application/json",
				},
				body: JSON.stringify(requestPayload),
				signal: controller.signal,
			},
			{ requestTimeoutMs: timeoutMs },
		);

		const payload = (await response.json().catch((err: unknown) => {
			logger.warn(
				{ err, status: response.status },
				"[sendWhatsappText] Failed to parse WhatsApp JSON response",
			);
			return {};
		})) as {
			messages?: { id?: unknown }[];
			error?: { message?: unknown; code?: unknown };
		};

		if (!response.ok) {
			const providerCode =
				typeof payload.error?.code === "number" ? payload.error.code : null;
			// 131026 / 131047 — номер не в WhatsApp либо окно 24 часов закрыто.
			const errorClass =
				providerCode === 131026 || providerCode === 131047
					? ("recipient_unavailable" as const)
					: classifyWhatsappError(response.status);

			const providerErrorMessage =
				typeof payload.error?.message === "string"
					? payload.error.message
					: `WhatsApp Cloud API ответил ${response.status}`;

			const errorMessage =
				providerCode === 131047
					? "Окно 24 часов Meta Cloud API закрыто: требуется утвержденный сервисный HSM-шаблон для возобновления диалога (код 131047)."
					: providerErrorMessage;

			const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get("retry-after"));
			return {
				ok: false,
				providerMessageId: null,
				errorCode: providerCode ?? response.status,
				errorClass,
				errorMessage,
				...(retryAfterSeconds !== null ? { retryAfterSeconds } : {}),
			};
		}

		const messageId = payload.messages?.[0]?.id;
		return {
			ok: true,
			providerMessageId: typeof messageId === "string" ? messageId : null,
			errorCode: null,
			errorClass: null,
			errorMessage: null,
		};
	} catch (error) {
		const aborted = error instanceof Error && error.name === "AbortError";
		return {
			ok: false,
			providerMessageId: null,
			errorCode: null,
			errorClass: aborted ? "timeout" : "network",
			errorMessage: aborted
				? `WhatsApp Cloud API не ответил за ${timeoutMs} мс`
				: `Сеть недоступна: ${error instanceof Error ? error.message : String(error)}`,
		};
	} finally {
		clearTimeout(timeout);
	}
}

/**
 * Отправка сервисного регламентного шаблона WhatsApp (HSM) вне 24-часового окна Meta.
 */
export async function sendWhatsappTemplateMessage(
	input: SendWhatsappTemplateInput,
): Promise<WhatsappTransportResult> {
	return sendWhatsappTextMessage({
		...input,
		text: input.text || `[Сервисный шаблон: ${input.template.name}]`,
		template: input.template,
	});
}
