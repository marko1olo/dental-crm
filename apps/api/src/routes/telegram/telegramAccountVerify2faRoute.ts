import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { TelegramAccountService } from "../../services/telegram/TelegramAccountService.js";

const TELEGRAM_ACCOUNT_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
};

export function registerTelegramAccountVerify2faRoute(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/telegram/account/verify-2fa",
		permission: { anyOf: ["settings.write", "communications.write", "clinical.write"] },
		authOptions: TELEGRAM_ACCOUNT_AUTH,
		handler: async ({ principal, organizationId: orgId, request, reply }) => {
			const schema = z.object({
				phone: z.string().trim().min(5, "Укажите номер телефона"),
				password: z.string().trim().min(1, "Укажите пароль 2FA"),
			}).strict();

			const parsed = schema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					ok: false,
					error: "ValidationError",
					message: parsed.error.issues[0]?.message || "Укажите пароль двухфакторной аутентификации.",
				});
			}

			const userId = principal.userId ?? null;
			const clinicId = principal.organizationId;

			const result = await TelegramAccountService.verify2fa({
				organizationId: orgId,
				phone: parsed.data.phone,
				password: parsed.data.password,
				userId,
				clinicId,
			});

			if (!result.ok) {
				const statusCode = result.configured === false ? 501 : 400;
				return reply.code(statusCode).send({
					ok: false,
					...(result.configured === false ? { configured: false } : {}),
					error: result.errorCode || "2FaFailed",
					message: result.error || "Неверный облачный пароль Telegram.",
				});
			}

			return reply.code(200).send({
				ok: true,
				connected: true,
				account: result.account,
				message: "Двухфакторная аутентификация пройдена. Аккаунт подключен.",
			});
		},
	});
}
