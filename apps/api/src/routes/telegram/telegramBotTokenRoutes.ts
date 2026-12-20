import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute, defineTenantQuery } from "../../core/routeFactories.js";
import { TelegramBotHostingService } from "../../services/telegram/TelegramBotHostingService.js";

const TELEGRAM_BOT_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
};

export function registerTelegramBotTokenRoutes(app: FastifyInstance) {
	// Канонические двери: POST /api/telegram/bot/connect и GET /api/telegram/bot/status
	// (2FP-дубли /api/telegram/bot-token удалены).
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/telegram/bot/status",
		permission: { anyOf: ["settings.read", "communications.read", "clinical.read"] },
		authOptions: TELEGRAM_BOT_AUTH,
		handler: async ({ tx, organizationId: orgId, reply }) => {
			const status = await TelegramBotHostingService.getBotStatus(
				{ organizationId: orgId },
				tx,
			);
			return reply.code(200).send(status);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/telegram/bot/test",
		permission: { anyOf: ["settings.write", "communications.write", "clinical.write"] },
		authOptions: TELEGRAM_BOT_AUTH,
		handler: async ({ organizationId: orgId, request, reply }) => {
			const bodySchema = z
				.object({ token: z.string().trim().optional() })
				.strict();
			const parsed = bodySchema.safeParse(request.body || {});

			const res = await TelegramBotHostingService.testBotConnection({
				organizationId: orgId,
				botToken: (parsed.success && parsed.data.token) ? parsed.data.token : null,
			});

			if (!res.ok) {
				return reply.code(400).send({
					ok: false,
					error: "BotTestFailed",
					message: res.error || "Ошибка тестирования Telegram-бота.",
					details: res,
				});
			}

			return reply.code(200).send({
				ok: true,
				message: "Связь с Telegram Bot API установлена успешно.",
				details: res,
			});
		},
	});
}
