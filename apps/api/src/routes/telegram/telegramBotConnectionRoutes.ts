import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute, defineTenantMutation } from "../../core/routeFactories.js";
import { TelegramBotHostingService } from "../../services/telegram/TelegramBotHostingService.js";

const TELEGRAM_BOT_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
};

export function registerTelegramBotConnectionRoutes(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/telegram/bot/connect",
		permission: { anyOf: ["settings.write", "communications.write", "clinical.write"] },
		authOptions: TELEGRAM_BOT_AUTH,
		handler: async ({ organizationId: orgId, request, reply }) => {
			const bodySchema = z.object({
				token: z.string().trim().min(5, "Токен бота обязателен"),
				webhookUrl: z.string().trim().url().optional().nullable(),
				clinicId: z.string().uuid().optional().nullable(),
				botConfigId: z.string().trim().optional(),
			}).strict();

			const parsed = bodySchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					ok: false,
					error: "ValidationError",
					message: parsed.error.issues[0]?.message || "Некорректные параметры подключения бота.",
				});
			}

			const result = await TelegramBotHostingService.connectBot({
				organizationId: orgId,
				botToken: parsed.data.token,
				webhookBaseUrl: parsed.data.webhookUrl || null,
				clinicId: parsed.data.clinicId || null,
				botConfigId: parsed.data.botConfigId || "default",
			});

			if (!result.ok) {
				return reply.code(400).send({
					ok: false,
					error: "BotConnectionFailed",
					message: result.error || "Не удалось подключить Telegram-бота.",
				});
			}

			return reply.code(200).send({
				ok: true,
				connected: true,
				bot: result.bot,
				message: "Telegram-бот успешно подключен и верифицирован.",
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/telegram/bot/disconnect",
		permission: { anyOf: ["settings.write", "communications.write", "clinical.write"] },
		authOptions: TELEGRAM_BOT_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: orgId, reply }) => {
			await TelegramBotHostingService.disconnectBot(
				{
					organizationId: orgId,
				},
				tx,
			);

			return reply.code(200).send({
				ok: true,
				disconnected: true,
				message: "Telegram-бот успешно отключен.",
			});
		},
	});
}
