import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { TelegramBotHostingService } from "../../services/telegram/TelegramBotHostingService.js";

const TELEGRAM_BOT_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

export function registerTelegramBotTokenRoutes(app: FastifyInstance) {
	// Канонические двери: POST /api/telegram/bot/connect, GET /api/telegram/bot/status,
	// POST /api/telegram/bot/verify и POST /api/settings/v2/test-connection/messenger_telegram
	// (2FP-дубли /api/telegram/bot-token и /api/telegram/bot/test удалены).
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
}
