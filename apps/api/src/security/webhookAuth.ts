/**
 * webhookAuth.ts — общая проверка подлинности входящих вебхуков.
 *
 * ПРОБЛЕМА
 * Вебхуки VK, телефонии (Mango/Zadarma/UIS), WhatsApp и MAX принимали любой
 * POST без какой-либо проверки. Отправив запрос на публичный URL с UUID
 * организации, посторонний мог:
 *   - создавать пациентов и лиды в чужой клинике;
 *   - вбрасывать сообщения в омниканальный ящик от имени пациента;
 *   - показывать врачам всплывающие уведомления о несуществующих входящих звонках.
 * Реализация Telegram-вебхука в routes/telegram.ts делала это правильно —
 * здесь тот же подход, вынесенный для повторного использования.
 *
 * МОДЕЛЬ
 * Для каждого канала задаётся общий секрет в переменной окружения. Провайдер
 * присылает его в заголовке (или в query-параметре, если провайдер не умеет
 * заголовки). Сравнение — постоянного времени.
 */

import { createHmac } from "node:crypto";
import { Readable } from "node:stream";
import { isValidUuid, sanitizeString } from "@dental/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import { withTenantReadCtx } from "../db/rls.js";
import { denteVkBotConfigs } from "../db/schema.js";
import {
	WHATSAPP_CLOUD_API_PROVIDER,
	selectWhatsappBotConfigInTx,
} from "../services/messaging/whatsappBotConfigSelector.js";
import { namedDevelopmentModeActive } from "../accessGuard.js";
import { timingSafeSecretEqual } from "../utils/timingSafeSecretEqual.js";

const WEBHOOK_SECRET_HEADER = "x-dente-webhook-secret";
const DEFAULT_MAX_WEBHOOK_RAW_BODY_BYTES = 1024 * 1024;

function isStrictUuid(value: string): boolean {
	return value.trim() === value && isValidUuid(value);
}

/**
 * Fastify preParsing hook: буферизует точные байты тела вебхука для проверки
 * криптографической подписи HMAC-SHA256 без отката к JSON.stringify(request.body).
 * Защищает от chunked Transfer-Encoding bypass через жёсткий лимит maxBytes.
 */
export function createWebhookRawBodyPreParsingHook(
	maxBytes: number = DEFAULT_MAX_WEBHOOK_RAW_BODY_BYTES,
) {
	return async (
		request: FastifyRequest,
		_reply: FastifyReply,
		payload: NodeJS.ReadableStream,
	): Promise<Readable> => {
		const declaredLen = Number(request.headers["content-length"] ?? 0);
		if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
			const err: Error & { statusCode?: number; code?: string } = new Error(
				"Размер тела вебхука превышает допустимый лимит.",
			);
			err.statusCode = 413;
			err.code = "PayloadTooLarge";
			throw err;
		}
		const chunks: Buffer[] = [];
		let totalBytes = 0;
		for await (const chunk of payload) {
			const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			totalBytes += buf.byteLength;
			if (totalBytes > maxBytes) {
				const err: Error & { statusCode?: number; code?: string } = new Error(
					"Размер тела вебхука превышает допустимый лимит.",
				);
				err.statusCode = 413;
				err.code = "PayloadTooLarge";
				throw err;
			}
			chunks.push(buf);
		}
		const rawBuf = Buffer.concat(chunks, totalBytes);
		request.rawBody = rawBuf;
		return Readable.from(rawBuf);
	};
}

declare module "fastify" {
	interface FastifyRequest {
		rawBody?: Buffer | string | undefined;
	}
}

export interface RawBodyFastifyRequest extends FastifyRequest {
	rawBody?: Buffer | string | undefined;
}

export interface WebhookAuthOptions {
	/** Имя канала для сообщений об ошибке, например "vk". */
	channel: string;
	/** Переменные окружения с ожидаемым секретом, в порядке приоритета. */
	secretEnvNames: readonly string[];
	/** Дополнительные заголовки, где провайдер может прислать секрет. */
	extraHeaderNames?: readonly string[];
}

function headerValue(request: FastifyRequest, name: string): string | null {
	const raw = request.headers[name.toLowerCase()];
	const value = Array.isArray(raw) ? raw[0] : raw;
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

function configuredSecret(envNames: readonly string[]): string | null {
	for (const name of envNames) {
		const value = process.env[name]?.trim();
		if (value) return value;
	}
	return null;
}

/**
 * Проверяет секрет вебхука. Возвращает true, если запрос можно обрабатывать.
 * При неудаче сам отправляет ответ (401/503) — вызывающему достаточно выйти.
 *
 * Поведение при ненастроенном секрете:
 *  - названный режим разработки (`development`/`test`): пропускается с
 *    предупреждением в лог, чтобы не ломать локальную отладку интеграций;
 *  - любой другой режим, включая НЕЗАДАННЫЙ: 503, запрос отклоняется
 *    (fail closed).
 *
 * ЧТО ЗДЕСЬ БЫЛО ДЫРОЙ И ПОЧЕМУ ЭТО НЕ ТЕОРИЯ.
 * Стояло `if (process.env.NODE_ENV === "production") { 503 }`, то есть запрет
 * включался ТОЛЬКО в явно названном production, а во всех прочих случаях
 * управление доходило до `return true` ниже. `apps/api/package.json` объявляет
 * `"start": "node dist/server.js"` и NODE_ENV не задаёт — ни один Dockerfile
 * тоже. У заказчика NODE_ENV ПУСТ. Значит на боевом сервере условие было ложным,
 * и ВСЕ вебхуки каналов (VK — routes/vk.ts, телефония Mango/Zadarma/UIS —
 * routes/telephony.ts в двух местах, MAX — routes/max.ts) принимали любой POST
 * от кого угодно без секрета, оставляя один warning в журнале. Через них
 * посторонний создаёт пациентов и лиды в чужой клинике, вбрасывает сообщения в
 * омниканальный ящик от имени пациента и показывает врачам всплывающие
 * уведомления о несуществующих звонках. Измерено зондом: при пустом NODE_ENV
 * запрос без секрета получал 200.
 *
 * СТАЛО: послабление действует, только если ЯВНО НАЗВАН режим разработки
 * (`development`/`test`) — `accessGuard.namedDevelopmentModeActive()`. Пустой,
 * незаданный или незнакомый NODE_ENV («staging», «prod», опечатка) больше не
 * послабление, а обычный режим, и секрет в нём обязателен. Направление отказа
 * перевёрнуто: ошибка в имени режима теперь ЗАКРЫВАЕТ вебхук, а не открывает.
 *
 * ТОМУ, КТО ЧЕРЕЗ ПОЛГОДА ЗАХОЧЕТ «ВЕРНУТЬ КАК БЫЛО».
 * Симптом, с которым сюда придут, выглядит так: «вебхук канала перестал
 * приниматься, отвечает 503 WebhookSecretNotConfigured, а раньше работал».
 * Раньше он работал не потому, что был настроен, а потому, что проверка была
 * выключена пустым окружением — это и есть починенная дыра. Правильные два
 * выхода: (1) задать секрет канала в окружении сервера (имя переменной названо
 * в теле ответа 503 и в `secretEnvNames` вызывающего) — это то, что нужно на
 * любом сервере, принимающем трафик; (2) для локальной отладки без секрета
 * выставить NODE_ENV=development или NODE_ENV=test. Чего делать НЕЛЬЗЯ: менять
 * предикат на `!== "production"` в любом виде и заводить здесь пятую копию
 * условия вместо вызова accessGuard — пустой NODE_ENV снова станет режимом
 * разработки на боевом сервере, и дыра вернётся ровно в том же виде.
 */
export function verifyWebhookSecret(
	request: FastifyRequest,
	reply: FastifyReply,
	options: WebhookAuthOptions,
): boolean {
	const expected = configuredSecret(options.secretEnvNames);

	if (!expected) {
		if (!namedDevelopmentModeActive()) {
			reply.code(503).send({
				error: "WebhookSecretNotConfigured",
				message: `Вебхук ${options.channel} не настроен: задайте ${options.secretEnvNames[0]} в окружении сервера.`,
			});
			return false;
		}
		request.log.warn(
			`[webhook:${options.channel}] Секрет не задан (${options.secretEnvNames.join(" / ")}). ` +
				"Запрос принят только потому, что сервер работает в режиме разработки.",
		);
		return true;
	}

	// Секрет вебхука принимается ТОЛЬКО из HTTP-заголовков (запрет ?secret= в URL query string,
	// чтобы секрет не утекал в access-логи прокси, историю и Referer).
	const candidates = [
		headerValue(request, WEBHOOK_SECRET_HEADER),
		...(options.extraHeaderNames ?? []).map((name) =>
			headerValue(request, name),
		),
	].filter((value): value is string => Boolean(value));

	for (const candidate of candidates) {
		if (timingSafeSecretEqual(candidate, expected)) return true;

		// Поддержка HMAC-SHA256 подписи вебхука от агрегаторов (ПроДокторов, МедФлекс, Meta)
		let rawCandidate = candidate.trim();
		if (rawCandidate.toLowerCase().startsWith("sha256=")) {
			rawCandidate = rawCandidate.slice(7).trim();
		} else if (rawCandidate.toLowerCase().startsWith("sha1=")) {
			rawCandidate = rawCandidate.slice(5).trim();
		} else if (rawCandidate.toLowerCase().startsWith("hmac-sha256=")) {
			rawCandidate = rawCandidate.slice(12).trim();
		}

		if (
			/^[0-9a-fA-F]{64}$/.test(rawCandidate) &&
			(request.body || request.rawBody)
		) {
			try {
				const rawPayload = request.rawBody;
				const exactPayload: string | Buffer | null =
					typeof rawPayload === "string" || Buffer.isBuffer(rawPayload)
						? rawPayload
						: typeof request.body === "string" || Buffer.isBuffer(request.body)
							? request.body
							: null;
				if (exactPayload === null) {
					request.log.warn(
						{ channel: options.channel, url: sanitizeString(request.url) },
						`[webhook:${options.channel}] Отклонена проверка HMAC-SHA256 подписи: отсутствует rawBody (отказ от JSON.stringify).`,
					);
					continue;
				}
				const computedHmac = createHmac("sha256", expected)
					.update(exactPayload)
					.digest("hex");
				if (
					timingSafeSecretEqual(
						rawCandidate.toLowerCase(),
						computedHmac.toLowerCase(),
					)
				) {
					return true;
				}
			} catch (err: unknown) {
				// Логируем сбой вычисления HMAC и продолжаем проверку остальных кандидатов
				request.log.warn(
					{ err, channel: options.channel },
					`[webhook:${options.channel}] Сбой вычисления HMAC-SHA256 подписи вебхука.`,
				);
			}
		}
	}

	request.log.warn(
		{ ip: request.ip, url: sanitizeString(request.url) },
		`[webhook:${options.channel}] Отклонён запрос с неверным секретом.`,
	);
	reply.code(401).send({
		error: "WebhookSecretMismatch",
		message: "Неверный секрет вебхука.",
	});
	return false;
}

/**
 * Получение кода подтверждения Callback API для сообщества ВКонтакте.
 */
export async function getVkConfirmationCode(organizationId: string): Promise<string | null> {
	if (!isStrictUuid(organizationId)) {
		return null;
	}
	const [cfg] = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select({ confirmationCode: denteVkBotConfigs.confirmationCode })
			.from(denteVkBotConfigs)
			.where(eq(denteVkBotConfigs.organizationId, organizationId))
			.limit(1),
	);

	return cfg?.confirmationCode?.trim() || process.env.VK_CONFIRMATION_TOKEN?.trim() || null;
}

/**
 * Обработка GET-рукопожатий вебхуков:
 * - WhatsApp Hub Challenge (Meta Cloud API)
 * - VK Callback API confirmation code fallback
 */
export async function handleWebhookGetHandshake(
	channel: string,
	organizationId: string,
	query: Record<string, string>,
): Promise<{ handled: boolean; statusCode: number; payload: string }> {
	// WhatsApp Webhook Challenge
	if (channel === "whatsapp" && query["hub.mode"] === "subscribe") {
		const waConfig = isStrictUuid(organizationId)
			? await withTenantReadCtx(organizationId, (tx) =>
					selectWhatsappBotConfigInTx(
						tx,
						organizationId,
						WHATSAPP_CLOUD_API_PROVIDER,
					),
				)
			: null;

		const expectedToken =
			waConfig?.webhookVerifyToken ||
			process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ||
			null;
		const incomingToken = query["hub.verify_token"] || null;

		if (expectedToken && timingSafeSecretEqual(incomingToken, expectedToken)) {
			const challenge = query["hub.challenge"];
			if (challenge) {
				return { handled: true, statusCode: 200, payload: challenge };
			}
		}

		return {
			handled: true,
			statusCode: 403,
			payload: "Forbidden: invalid hub.verify_token",
		};
	}

	// VK Callback API GET fallback
	if (channel === "vk" && query.type === "confirmation") {
		const code = await getVkConfirmationCode(organizationId);
		if (!code) {
			return {
				handled: true,
				statusCode: 503,
				payload: "Service Unavailable: VK confirmation code is not configured",
			};
		}
		return { handled: true, statusCode: 200, payload: code };
	}

	return { handled: false, statusCode: 200, payload: "OK" };
}
