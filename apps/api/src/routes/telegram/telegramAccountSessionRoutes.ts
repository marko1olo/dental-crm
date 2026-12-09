import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { TelegramAccountService } from "../../services/telegram/TelegramAccountService.js";

const TELEGRAM_ACCOUNT_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
};

const disconnectAccountBodySchema = z
	.object({
		phone: z.string().trim().optional().nullable(),
		accountId: z.string().trim().optional().nullable(),
	})
	.strict();

const accountStatusQuerySchema = z
	.object({
		phone: z.string().optional(),
	})
	.passthrough();

export function registerTelegramAccountSessionRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/telegram/account/status",
		permission: { anyOf: ["settings.read", "communications.read", "clinical.read"] },
		authOptions: TELEGRAM_ACCOUNT_AUTH,
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsedQuery = accountStatusQuerySchema.safeParse(request.query);
			const phone = parsedQuery.success ? parsedQuery.data.phone : undefined;
			const status = await TelegramAccountService.getAccountStatus(
				{
					organizationId: orgId,
					phone: phone ?? null,
				},
				tx,
			);

			return reply.code(200).send(status);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/telegram/account/disconnect",
		permission: { anyOf: ["settings.write", "communications.write", "clinical.write"] },
		authOptions: TELEGRAM_ACCOUNT_AUTH,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsed = disconnectAccountBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					ok: false,
					error: "ValidationError",
					message: "Некорректные параметры отключения аккаунта Telegram.",
				});
			}

			await TelegramAccountService.disconnectAccount(
				{
					organizationId: orgId,
					phone: parsed.data.phone ?? null,
				},
				tx,
			);

			return reply.code(200).send({
				ok: true,
				disconnected: true,
				message: "Личный аккаунт Telegram успешно отключен.",
			});
		},
	});
}
