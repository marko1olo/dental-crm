import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	definePublicRoute,
} from "../../core/routeFactories.js";
import { getRequestIdentity } from "../../security/identity.js";
import { telegramMultiTenantSupervisor } from "../../services/telegram/TelegramMultiTenantSupervisor.js";
import type { PostOpSurveyInput, TelegramBotPresetId } from "@dental/shared";
import {
	applyLoadedTelegramBotSettings,
	getDenteTelegramBotSettings,
} from "./telegramCanonicalStore.js";
import { TelegramBotHostingService } from "../../services/telegram/TelegramBotHostingService.js";
import {
	TELEGRAM_BOT_PRESETS,
	TelegramBotPresetsEngine,
} from "../../services/telegram/TelegramBotPresets.js";
import {
	loadTelegramBotSettingsFromDatabase,
	resolveTelegramRuntimeContext,
} from "./telegramRuntimeContext.js";
import {
	buildStatus,
} from "./telegramStatusService.js";

const verifyBotTokenBodySchema = z
	.object({ token: z.string().trim().min(1) })
	.strict();

const setupWebhookBodySchema = z
	.object({
		token: z.string().trim().min(1),
		webhookUrl: z.string().trim().url(),
		secretToken: z.string().trim().optional(),
	})
	.strict();

const applyPresetBodySchema = z
	.object({
		organizationId: z.string().uuid().optional(),
		presetId: z.string().trim().min(1),
		botToken: z.string().trim().min(1),
		webhookUrl: z.string().trim().url().optional(),
		secretToken: z.string().trim().optional(),
	})
	.strict();

const evaluatePostOpSurveyBodySchema = z
	.object({
		day: z.union([z.literal(1), z.literal(3)]),
		painScore: z.number().finite(),
		hasFever: z.boolean().optional(),
		hasHeavyBleeding: z.boolean().optional(),
		hasSevereSwelling: z.boolean().optional(),
		patientId: z.string().uuid().optional(),
		organizationId: z.string().uuid().optional(),
	})
	.strict();

async function runControlPlanePreHandler(
	options: {
		preHandler: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
	},
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<boolean> {
	await options.preHandler(request, reply);
	return !reply.sent;
}

export function registerTelegramStatusRoutes(
	app: FastifyInstance,
	telegramControlPlaneRouteOptions: {
		preHandler: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
	},
) {
	/**
	 * Healthcheck эндпоинт для VPS хостинга, systemd, Caddy и Docker-compose мониторинга.
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/health",
		handler: async () => {
			const settings = getDenteTelegramBotSettings();
			const runtimeResult = resolveTelegramRuntimeContext();
			const isReady = runtimeResult.ok && settings.mode !== "disabled";
			return {
				status: isReady ? "healthy" : "degraded",
				mode: settings.mode,
				tokenConfigured: runtimeResult.ok ? runtimeResult.context.tokenConfigured : false,
				webhookReady: runtimeResult.ok ? runtimeResult.context.webhookReady : false,
				botUsername: runtimeResult.ok ? runtimeResult.context.botUsername : null,
				timestamp: new Date().toISOString(),
				service: "dente-telegram-bot-hosting",
				version: "2.4.0",
			};
		},
	});

	/**
	 * Сводка High-Density Telegram Supervisor: мониторинг памяти, активных ботов, RPS и latency.
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/supervisor/status",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const identity = getRequestIdentity(request);
			const scopedOrgId =
				identity.verified && identity.organizationId
					? identity.organizationId
					: undefined;
			return {
				ok: true,
				supervisor: scopedOrgId
					? {
							...telegramMultiTenantSupervisor.getSupervisorStatus(),
							tenantBotsCount: telegramMultiTenantSupervisor.listBots(scopedOrgId).length,
						}
					: telegramMultiTenantSupervisor.getSupervisorStatus(),
			};
		},
	});

	/**
	 * Горячий перезапуск конкретного бота в супервизоре.
	 */
	definePublicRoute(app, {
		method: "POST",
		path: "/api/telegram/supervisor/bots/:botId/reload",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsedBotParams = z.object({ botId: z.string().optional() }).passthrough().safeParse(request.params);
			const botId = parsedBotParams.success ? parsedBotParams.data.botId?.trim() : undefined;
			if (!botId) {
				return reply.code(400).send({
					ok: false,
					error: "BotIdRequired",
					message: "Параметр botId обязателен.",
				});
			}
			const identity = getRequestIdentity(request);
			const existingBot = telegramMultiTenantSupervisor.getBot(botId);
			if (
				existingBot &&
				identity.verified &&
				identity.organizationId &&
				existingBot.organizationId !== identity.organizationId
			) {
				return reply.code(403).send({
					ok: false,
					error: "TelegramCrossTenantDenied",
					message: "Запрещено управлять ботом другой организации.",
				});
			}
			try {
				const runtime = await telegramMultiTenantSupervisor.reloadBot(botId);
				return {
					ok: true,
					bot: {
						botId: runtime.botId,
						organizationId: runtime.organizationId,
						botConfigId: runtime.botConfigId,
						status: runtime.status,
						mode: runtime.mode,
						webhookUrl: runtime.webhookUrl,
					},
				};
			} catch (err: unknown) {
				return reply.code(404).send({
					ok: false,
					error: "BotReloadFailed",
					message: err instanceof Error ? err.message : String(err),
				});
			}
		},
	});

	/**
	 * Проверка здоровья конкретного бота и вебхука через Telegram Bot API.
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/supervisor/bots/:botId/health",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsedBotParams = z.object({ botId: z.string().optional() }).passthrough().safeParse(request.params);
			const botId = parsedBotParams.success ? parsedBotParams.data.botId?.trim() : undefined;
			if (!botId) {
				return reply.code(400).send({
					ok: false,
					error: "BotIdRequired",
					message: "Параметр botId обязателен.",
				});
			}
			const identity = getRequestIdentity(request);
			const existingBot = telegramMultiTenantSupervisor.getBot(botId);
			if (
				existingBot &&
				identity.verified &&
				identity.organizationId &&
				existingBot.organizationId !== identity.organizationId
			) {
				return reply.code(403).send({
					ok: false,
					error: "TelegramCrossTenantDenied",
					message: "Запрещён просмотр статуса бота другой организации.",
				});
			}
			try {
				const health = await telegramMultiTenantSupervisor.checkBotHealth(botId);
				return {
					ok: true,
					health,
				};
			} catch (err: unknown) {
				return reply.code(404).send({
					ok: false,
					error: "BotNotFound",
					message: err instanceof Error ? err.message : String(err),
				});
			}
		},
	});

	/**
	 * Проверка токена Telegram-бота через getMe.
	 */
	definePublicRoute(app, {
		method: "POST",
		path: "/api/telegram/bot/verify",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsed = verifyBotTokenBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					ok: false,
					error: "TokenRequired",
					message: "Не указан токен Telegram бота.",
					details: parsed.error.issues,
				});
			}
			const result = await TelegramBotHostingService.verifyBotToken(parsed.data.token);
			return reply.code(result.ok ? 200 : 400).send(result);
		},
	});

	/**
	 * Регистрация и настройка Webhook для бота через setWebhook.
	 */
	definePublicRoute(app, {
		method: "POST",
		path: "/api/telegram/bot/setup-webhook",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsed = setupWebhookBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					ok: false,
					error: "ValidationFailed",
					message: "Требуются корректные token и webhookUrl.",
					details: parsed.error.issues,
				});
			}
			const result = await TelegramBotHostingService.setupWebhook({
				botToken: parsed.data.token,
				webhookUrl: parsed.data.webhookUrl,
				secretToken: parsed.data.secretToken || null,
			});
			return reply.code(result.ok ? 200 : 502).send(result);
		},
	});

	/**
	 * Каталог 5 клинических пресетов ботов (DENTE Bot Archetypes).
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/presets",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			return {
				ok: true,
				presets: TelegramBotPresetsEngine.listPresets(),
			};
		},
	});

	/**
	 * Получить метаданные и экраны конкретного пресета бота.
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/presets/:presetId",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsedParams = z.object({ presetId: z.string() }).passthrough().safeParse(request.params);
			const rawPresetId = parsedParams.success ? parsedParams.data.presetId : "";
			const isKnownPreset = (value: string): value is TelegramBotPresetId =>
				Object.hasOwn(TELEGRAM_BOT_PRESETS, value);
			if (!isKnownPreset(rawPresetId)) {
				return reply.code(404).send({
					ok: false,
					error: "PresetNotFound",
					message: `Пресет с ID "${rawPresetId}" не найден в каталоге.`,
				});
			}
			const preset = TelegramBotPresetsEngine.getPreset(rawPresetId);
			return {
				ok: true,
				preset,
			};
		},
	});

	/**
	 * Пошаговая инструкция онбординга @BotFather для главврача / администратора клиники.
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/onboarding-guide",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsedQuery = z.object({ presetId: z.string().optional() }).passthrough().safeParse(request.query);
			const rawPresetId = parsedQuery.success ? parsedQuery.data.presetId : undefined;
			const isKnownPreset = (value: string | undefined): value is TelegramBotPresetId =>
				typeof value === "string" && Object.hasOwn(TELEGRAM_BOT_PRESETS, value);
			const presetId: TelegramBotPresetId = isKnownPreset(rawPresetId)
				? rawPresetId
				: "universal_clinic";
			const guideMarkdown = TelegramBotPresetsEngine.getBotFatherGuideMarkdown(presetId);
			return {
				ok: true,
				presetId,
				guideMarkdown,
			};
		},
	});

	/**
	 * Автоматическое применение пресета к Telegram-боту клиники:
	 * 1. Проверяет токен (getMe)
	 * 2. Устанавливает команды пресета (setMyCommands)
	 * 3. Устанавливает описание (setMyDescription)
	 * 4. Устанавливает краткое описание (setMyShortDescription)
	 * 5. Настраивает Webhook при наличии webhookUrl
	 */
	definePublicRoute(app, {
		method: "POST",
		path: "/api/telegram/bot/apply-preset",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsed = applyPresetBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					ok: false,
					error: "ValidationFailed",
					message: "Необходимо передать корректные botToken и presetId.",
					details: parsed.error.issues,
				});
			}
			const { presetId, botToken, webhookUrl, secretToken, organizationId: requestedOrgId } =
				parsed.data;

			const isKnownPreset = (value: string): value is TelegramBotPresetId =>
				Object.hasOwn(TELEGRAM_BOT_PRESETS, value);
			if (!isKnownPreset(presetId)) {
				return reply.code(400).send({
					ok: false,
					error: "InvalidPreset",
					message: `Неизвестный архетип бота: ${presetId}. Доступные: ${Object.keys(TELEGRAM_BOT_PRESETS).join(", ")}.`,
				});
			}
			const targetPresetId: TelegramBotPresetId = presetId;

			const identity = getRequestIdentity(request);
			if (
				identity.verified &&
				identity.organizationId &&
				requestedOrgId &&
				requestedOrgId !== identity.organizationId
			) {
				return reply.code(403).send({
					ok: false,
					error: "TelegramCrossTenantDenied",
					message: "Запрещено применять пресет к боту другой организации.",
				});
			}
			const effectiveOrgId =
				identity.verified && identity.organizationId
					? identity.organizationId
					: requestedOrgId;
			const runtimeResult = resolveTelegramRuntimeContext(effectiveOrgId);
			const organizationId = runtimeResult.ok
				? runtimeResult.context.organizationId
				: (effectiveOrgId || "default");

			const result = await TelegramBotHostingService.applyPresetToBot({
				organizationId,
				presetId: targetPresetId,
				botToken,
				webhookUrl: webhookUrl || null,
				secretToken: secretToken || null,
			});

			return reply.code(result.ok ? 200 : 400).send(result);
		},
	});

	/**
	 * Клиническая оценка послеоперационного опроса (Day 1 / Day 3).
	 * При выявлении критических симптомов (боль >= 4, температура >38°C, кровотечение)
	 * формирует срочный алерт врачу.
	 */
	definePublicRoute(app, {
		method: "POST",
		path: "/api/telegram/surveys/evaluate-post-op",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsed = evaluatePostOpSurveyBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					ok: false,
					error: "ValidationFailed",
					message: "Требуются day (1 или 3) и painScore (от 1 до 5).",
					details: parsed.error.issues,
				});
			}
			const body = parsed.data;

			const surveyInput: PostOpSurveyInput = {
				day: body.day,
				painScore: Math.max(1, Math.min(5, Math.round(body.painScore))),
				hasFever: Boolean(body.hasFever),
				hasHeavyBleeding: Boolean(body.hasHeavyBleeding),
				hasSevereSwelling: Boolean(body.hasSevereSwelling),
			};
			if (body.patientId) surveyInput.patientId = body.patientId;
			if (body.organizationId) surveyInput.organizationId = body.organizationId;

			const result = TelegramBotPresetsEngine.evaluatePostOpSurvey(surveyInput);
			return reply.send({
				ok: true,
				survey: surveyInput,
				evaluation: result,
			});
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/status",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const identity = getRequestIdentity(request);
			if (identity.organizationId) {
				const loaded = await loadTelegramBotSettingsFromDatabase(
					identity.organizationId,
				);
				if (loaded) {
					applyLoadedTelegramBotSettings(loaded);
					return await buildStatus(identity.organizationId);
				}
				if (resolveTelegramRuntimeContext(identity.organizationId).ok) {
					return await buildStatus(identity.organizationId);
				}
			}
			return await buildStatus();
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/status/:organizationId",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsedParams = z.object({ organizationId: z.string().uuid() }).passthrough().safeParse(request.params);
			const reqParams = parsedParams.success ? parsedParams.data : { organizationId: "" };
			const identity = getRequestIdentity(request);
			// Обязательная аутентификация ДО резолва organizationId из пути (S62 D2):
			// иначе вызывающий, прошедший контроль по admin-secret/demo без
			// verified-identity, зондировал статус ботов произвольных организаций.
			if (!identity.verified || !identity.organizationId) {
				return reply.code(401).send({
					error: "TelegramStatusUnauthorized",
					message: "Статус Telegram конкретной организации доступен только аутентифицированному персоналу.",
				});
			}
			if (reqParams.organizationId !== identity.organizationId) {
				return reply.code(403).send({
					error: "TelegramCrossTenantDenied",
					message: "Запрещён доступ к статусу Telegram другой организации.",
				});
			}
			const loaded = await loadTelegramBotSettingsFromDatabase(
				reqParams.organizationId,
			);
			if (loaded) {
				applyLoadedTelegramBotSettings(loaded);
			}
			const runtimeResult = resolveTelegramRuntimeContext(
				reqParams.organizationId,
			);
			if (!runtimeResult.ok) {
				return reply.code(runtimeResult.statusCode).send({
					error: runtimeResult.error,
					message: runtimeResult.message,
				});
			}
			return await buildStatus(reqParams.organizationId);
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/telegram/status/:organizationId/:botConfigId",
		handler: async ({ request, reply }) => {
			if (!(await runControlPlanePreHandler(telegramControlPlaneRouteOptions, request, reply))) return;
			const parsedParams = z.object({ organizationId: z.string().uuid(), botConfigId: z.string() }).passthrough().safeParse(request.params);
			const reqParams = parsedParams.success
				? parsedParams.data
				: { organizationId: "", botConfigId: "" };
			const identity = getRequestIdentity(request);
			// Та же аутентификация до резолва orgId из пути (S62 D2).
			if (!identity.verified || !identity.organizationId) {
				return reply.code(401).send({
					error: "TelegramStatusUnauthorized",
					message: "Статус Telegram конкретной организации доступен только аутентифицированному персоналу.",
				});
			}
			if (reqParams.organizationId !== identity.organizationId) {
				return reply.code(403).send({
					error: "TelegramCrossTenantDenied",
					message: "Запрещён доступ к статусу Telegram другой организации.",
				});
			}
			const loaded = await loadTelegramBotSettingsFromDatabase(
				reqParams.organizationId,
			);
			if (loaded) {
				applyLoadedTelegramBotSettings(loaded);
			}
			const runtimeResult = resolveTelegramRuntimeContext(
				reqParams.organizationId,
				reqParams.botConfigId,
			);
			if (!runtimeResult.ok) {
				return reply.code(runtimeResult.statusCode).send({
					error: runtimeResult.error,
					message: runtimeResult.message,
				});
			}
			return await buildStatus(
				reqParams.organizationId,
				reqParams.botConfigId,
			);
		},
	});
}
