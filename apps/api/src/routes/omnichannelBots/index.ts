import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
	defineWebhookRoute,
} from "../../core/routeFactories.js";
import { attachApiContainerToFastify, getApiContainerForFastify } from "../../di/createApiContainer.js";
import type { DenteApiContainer } from "../../di/types.js";
import {
	isDemoShowcaseMode,
	namedDevelopmentModeActive,
} from "../../security/bypass.js";
import type { BotChannel } from "../../services/bots/types.js";
import {
	exportZipHandler,
	getBotConfigsHandler,
	getBotStatusHandler,
	getEngineMetricsHandler,
	saveBotConfigHandler,
} from "./botConfigs.js";
import { handleMaxWebhook } from "./channelMax.js";
import { getMessengersOverviewHandler, handleTestConnection } from "./channelOverview.js";
import { handleVkWebhook } from "./channelVk.js";
import {
	handleReleaseChat,
	handleSendOperatorMessage,
	handleTakeoverChat,
	handleTestIncomingMessage,
} from "./channelWebWidget.js";
import {
	fetchInboxConversations,
	fetchInboxMessages,
	handleBookAppointment,
	handleLinkPatient,
} from "./triageAndBooking.js";
import { handleWebhookGetHandshake } from "../../security/webhookAuth.js";
import {
	bookAppointmentBodySchema,
	linkPatientBodySchema,
	releaseBodySchema,
	takeoverBodySchema,
} from "./schemas.js";

const BOTS_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const webhookParamsSchema = z.object({
	channel: z.string(),
	organizationId: z.string(),
});

const senderParamsSchema = z.object({
	senderId: z.string(),
});

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toStringRecord(value: unknown): Record<string, string> {
	if (!isPlainRecord(value)) return {};
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(value)) {
		if (typeof v === "string") {
			out[k] = v;
		}
	}
	return out;
}

function readQueryStringField(query: unknown, key: string): string | null {
	if (!isPlainRecord(query)) return null;
	const val = query[key];
	return typeof val === "string" ? val : null;
}

function readSingleHeaderValue(val: string | string[] | undefined): string | null {
	if (typeof val === "string") return val;
	if (Array.isArray(val) && typeof val[0] === "string") return val[0];
	return null;
}

function readOperatorDisplayName(user: unknown): string | null {
	if (!isPlainRecord(user)) return null;
	if (typeof user.fullName === "string" && user.fullName.trim()) return user.fullName;
	if (typeof user.name === "string" && user.name.trim()) return user.name;
	return null;
}

function parseBotChannel(raw: unknown): BotChannel {
	if (raw === "vk" || raw === "whatsapp" || raw === "max" || raw === "telegram") {
		return raw;
	}
	return "telegram";
}

export interface OmnichannelBotRoutesOptions {
	readonly container?: DenteApiContainer | undefined;
	readonly allowTestIncomingSimulation?: boolean | undefined;
}

export async function registerOmnichannelBotRoutes(
	app: FastifyInstance,
	options?: OmnichannelBotRoutesOptions,
): Promise<void> {
	if (options?.container) {
		attachApiContainerToFastify(app, options.container);
	}
	const container = options?.container ?? getApiContainerForFastify(app);
	/**
	 * GET /api/bots/configs
	 * Получение настроек всех ботов клиники (токены отдаются в замаскированном виде).
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/bots/configs",
		permission: "communications.read",
		authOptions: BOTS_AUTH_OPTIONS,
		handler: async (ctx) => getBotConfigsHandler(ctx),
	});

	/**
	 * GET /api/messengers/overview & GET /api/bots/overview
	 * Обзорный статус всех каналов мессенджеров клиники.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/messengers/overview",
		permission: "communications.read",
		authOptions: BOTS_AUTH_OPTIONS,
		handler: async (ctx) => getMessengersOverviewHandler(ctx),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/bots/overview",
		permission: "communications.read",
		authOptions: BOTS_AUTH_OPTIONS,
		handler: async (ctx) => getMessengersOverviewHandler(ctx),
	});

	/**
	 * POST /api/messengers/test-connection
	 * Тестирование связи с выбранным каналом мессенджера с реальной HTTP-пробой вне PG TX.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/messengers/test-connection",
		permission: "communications.write",
		authOptions: BOTS_AUTH_OPTIONS,
		handler: async (ctx) => handleTestConnection(ctx),
	});

	/**
	 * POST /api/bots/configs
	 * Сохранение / обновление конфигурации бота любого канала с шифрованием AES-256-GCM.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/bots/configs",
		permission: "communications.write",
		authOptions: BOTS_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async (ctx) => saveBotConfigHandler(ctx),
	});

	/**
	 * GET /api/bots/:botId/status
	 * Телеметрия, состояние задержек и счетчики сообщений рантайма бота.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/bots/:botId/status",
		permission: "communications.read",
		authOptions: BOTS_AUTH_OPTIONS,
		handler: async (ctx) => getBotStatusHandler(ctx),
	});

	/**
	 * GET /api/bots/metrics
	 * Общие метрики движка ботов по всей системе.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/bots/metrics",
		permission: "communications.read",
		authOptions: BOTS_AUTH_OPTIONS,
		handler: async (ctx) => getEngineMetricsHandler(ctx),
	});

	/**
	 * GET /api/bots/:botId/export-source & GET /api/bots/:botId/export-zip
	 * Выгрузка автономного ZIP-архива с исходным кодом демона бота (Node.js/Docker/Systemd).
	 */
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/bots/:botId/export-source",
		permission: "communications.read",
		authOptions: BOTS_AUTH_OPTIONS,
		handler: async (ctx) => exportZipHandler(ctx),
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/bots/:botId/export-zip",
		permission: "communications.read",
		authOptions: BOTS_AUTH_OPTIONS,
		handler: async (ctx) => exportZipHandler(ctx),
	});

	/**
	 * УНИФИЦИРОВАННЫЙ ВЕБХУК:
	 * GET /api/bots/webhook/:channel/:organizationId (Рукопожатия и валидация)
	 */
	defineWebhookRoute(app, {
		method: "GET",
		path: "/api/bots/webhook/:channel/:organizationId",
		paramsSchema: webhookParamsSchema,
		handler: async ({ params, request, reply }) => {
			const { channel, organizationId } = params;
			const query = toStringRecord(request.query);

			const result = await handleWebhookGetHandshake(channel, organizationId, query);
			return reply.code(result.statusCode).send(result.payload);
		},
	});

	/**
	 * УНИФИЦИРОВАННЫЙ ВЕБХУК:
	 * POST /api/bots/webhook/:channel/:organizationId (Приём входящих событий)
	 */
	defineWebhookRoute(app, {
		method: "POST",
		path: "/api/bots/webhook/:channel/:organizationId",
		paramsSchema: webhookParamsSchema,
		handler: async ({ params, request, reply }) => {
			const { channel, organizationId } = params;
			const body = isPlainRecord(request.body) ? request.body : {};

			if (channel === "vk") {
				const incomingSecret =
					(typeof body.secret === "string" ? body.secret : null) ||
					readSingleHeaderValue(request.headers["x-vk-secret"]) ||
					readSingleHeaderValue(request.headers["x-dente-webhook-secret"]) ||
					readQueryStringField(request.query, "secret");
				const res = await handleVkWebhook(body, organizationId, incomingSecret);
				return reply.code(res.statusCode).send(res.payload);
			}

			if (channel === "telegram") {
				// Канонический шлюз Telegram — /api/telegram/webhook/:organizationId (DEF-TEL-07)
				return reply.code(400).send({
					ok: false,
					error: "UseCanonicalTelegramWebhook",
					message:
						"Входящие вебхуки Telegram принимаются на каноническом эндпоинте /api/telegram/webhook/:organizationId.",
				});
			}

			if (channel === "whatsapp") {
				// Канонический шлюз WhatsApp — /api/whatsapp/webhook (DEF-MSG-06)
				return reply.code(400).send({
					ok: false,
					error: "UseCanonicalWhatsAppWebhook",
					message:
						"Входящие вебхуки WhatsApp принимаются на каноническом эндпоинте /api/whatsapp/webhook.",
				});
			}

			if (channel === "max") {
				const authHeader = readSingleHeaderValue(request.headers.authorization);
				const incomingSecret =
					(typeof body.secret === "string" ? body.secret : null) ||
					(typeof body.token === "string" ? body.token : null) ||
					readSingleHeaderValue(request.headers["x-max-secret"]) ||
					readSingleHeaderValue(request.headers["x-dente-webhook-secret"]) ||
					(authHeader ? authHeader.replace(/^Bearer\s+/i, "") : null) ||
					readQueryStringField(request.query, "secret");
				const res = await handleMaxWebhook(body, organizationId, incomingSecret);
				if (res.statusCode && res.statusCode !== 200) {
					return reply.code(res.statusCode).send(res);
				}
				return reply.code(200).send(res);
			}

			return reply.code(200).send({ ok: true });
		},
	});

	/**
	 * GET /api/bots/inbox
	 * Список активных диалогов во всех мессенджерах (Telegram, VK, WhatsApp, MAX).
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/bots/inbox",
		permission: "communications.read",
		authOptions: BOTS_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "AuthRequired" });
			}
			const result = await fetchInboxConversations(organizationId, tx);
			return reply.send(result);
		},
	});

	/**
	 * GET /api/bots/inbox/:senderId/messages
	 * Полная хронологическая история переписки для выбранного контакта.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/bots/inbox/:senderId/messages",
		permission: "communications.read",
		authOptions: BOTS_AUTH_OPTIONS,
		paramsSchema: senderParamsSchema,
		handler: async ({ tx, organizationId, params, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "AuthRequired" });
			}
			const { senderId } = params;
			const channel = parseBotChannel(readQueryStringField(request.query, "channel"));

			const result = await fetchInboxMessages(organizationId, senderId, channel, tx);
			return reply.send(result);
		},
	});

	/**
	 * POST /api/bots/send-message
	 * Отправка сообщения оператором пациенту с проверкой 152/323-ФЗ и фиксацией в БД.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/bots/send-message",
		permission: "communications.write",
		authOptions: BOTS_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "AuthRequired" });
			}
			return handleSendOperatorMessage(request, reply, organizationId);
		},
	});

	/**
	 * POST /api/bots/chats/:senderId/takeover
	 * Перехват диалога оператором (ставит автоответчик бота на паузу).
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/bots/chats/:senderId/takeover",
		permission: "communications.write",
		authOptions: BOTS_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: senderParamsSchema,
		handler: async ({ organizationId, principal, params, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "AuthRequired" });
			}

			const parsed = takeoverBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: parsed.error.issues[0]?.message || "Некорректные параметры перехвата диалога.",
				});
			}

			const { senderId } = params;
			const operatorName =
				parsed.data.operatorName ||
				principal?.fullName ||
				readOperatorDisplayName(request.user) ||
				"Оператор клиники";

			const result = handleTakeoverChat(parsed.data.channel, organizationId, senderId, operatorName);
			return reply.send(result);
		},
	});

	/**
	 * POST /api/bots/chats/:senderId/release
	 * Возврат диалога боту (снимает паузу с автоответчика).
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/bots/chats/:senderId/release",
		permission: "communications.write",
		authOptions: BOTS_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: senderParamsSchema,
		handler: async ({ organizationId, params, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "AuthRequired" });
			}

			const parsed = releaseBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: parsed.error.issues[0]?.message || "Некорректные параметры возврата диалога.",
				});
			}

			const { senderId } = params;
			const result = handleReleaseChat(parsed.data.channel, organizationId, senderId);
			return reply.send(result);
		},
	});

	/**
	 * POST /api/bots/test-incoming
	 * Симуляция входящего сообщения (для тестов, отладки и телефона-симулятора).
	 * DEF-TEL-06: Защита боевого режима от несанкционированной симуляции входящих сообщений.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/bots/test-incoming",
		permission: "communications.write",
		authOptions: BOTS_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) => {
			// Канон bypass.ts: послабление только для серверной конфигурации или
			// ЯВНО НАЗВАННОГО режима разработки. Клиентские заголовки (x-demo-mode)
			// и «не production»-снифы запрещены: владелец communications.write
			// не может включать симуляцию входящих в боевом омниканальном ящике.
			const simulationAllowed =
				options?.allowTestIncomingSimulation ??
				container?.policies.allowOmnichannelTestSimulation ??
				(namedDevelopmentModeActive() || isDemoShowcaseMode());
			if (!simulationAllowed) {
				return reply.status(403).send({
					error: "Forbidden",
					message: "Симуляция входящих сообщений запрещена в боевом режиме.",
				});
			}
			if (!organizationId) {
				return reply.code(401).send({ error: "AuthRequired" });
			}
			return handleTestIncomingMessage(request, reply, organizationId);
		},
	});

	/**
	 * POST /api/bots/chats/:senderId/link-patient
	 * Привязка активного чата к существующей или новой карте пациента.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/bots/chats/:senderId/link-patient",
		permission: "communications.write",
		authOptions: BOTS_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: senderParamsSchema,
		handler: async ({ tx, organizationId, params, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "AuthRequired" });
			}

			const parsed = linkPatientBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: parsed.error.issues[0]?.message || "Некорректные параметры привязки пациента.",
				});
			}

			const { senderId } = params;
			const { channel, patientId, createNew } = parsed.data;

			const res = await handleLinkPatient(organizationId, senderId, channel, patientId, createNew, tx);
			if (!res.ok) {
				return reply.code(res.statusCode || 400).send({ error: res.error, message: res.message });
			}
			return reply.send(res);
		},
	});

	/**
	 * POST /api/bots/chats/:senderId/book-appointment
	 * Быстрая запись на приём прямо из рабочего стола оператора с авто-подтверждением в чат.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/bots/chats/:senderId/book-appointment",
		permission: "communications.write",
		authOptions: BOTS_AUTH_OPTIONS,
		paramsSchema: senderParamsSchema,
		handler: async ({ organizationId, params, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "AuthRequired" });
			}

			const rawIdempotencyKey =
				readSingleHeaderValue(request.headers["idempotency-key"]) ??
				readSingleHeaderValue(request.headers["x-idempotency-key"]);
			const idempotencyKey = rawIdempotencyKey ? rawIdempotencyKey.trim() : "";
			if (
				idempotencyKey &&
				!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idempotencyKey)
			) {
				return reply.code(400).send({
					error: "InvalidIdempotencyKey",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
				});
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			const parsed = bookAppointmentBodySchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: parsed.error.issues[0]?.message || "Не заполнены параметры записи на приём.",
				});
			}

			const { senderId } = params;
			const res = await handleBookAppointment(organizationId, senderId, parsed.data);
			if (!res.ok) {
				return reply.code(res.statusCode || 400).send({ error: res.error, message: res.message });
			}
			return reply.send(res);
		},
	});
}

export const omnichannelBotsRoutes = registerOmnichannelBotRoutes;
export default registerOmnichannelBotRoutes;

export * from "./schemas.js";
export * from "./types.js";
export { handleWebhookGetHandshake, getVkConfirmationCode } from "../../security/webhookAuth.js";
export * from "./botConfigs.js";
export * from "./channelOverview.js";
export * from "./channelVk.js";
export * from "./channelMax.js";
export * from "./channelWebWidget.js";
export * from "./triageAndBooking.js";
