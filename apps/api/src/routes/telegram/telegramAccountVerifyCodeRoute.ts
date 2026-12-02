import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { TelegramAccountService } from "../../services/telegram/TelegramAccountService.js";

const TELEGRAM_ACCOUNT_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
};

export function registerTelegramAccountVerifyCodeRoute(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/telegram/account/verify-code",
		permission: { anyOf: ["settings.write", "communications.write", "clinical.write"] },
		authOptions: TELEGRAM_ACCOUNT_AUTH,
		handler: async ({ principal, organizationId: orgId, request, reply }) => {
			const schema = z.object({
				phone: z.string().trim().min(5, "Укажите номер телефона"),
				phoneCodeHash: z.string().trim().min(1, "phoneCodeHash обязателен"),
				code: z.string().trim().min(3, "Укажите код из Telegram"),
			}).strict();

			const parsed = schema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					ok: false,
					error: "ValidationError",
					message: parsed.error.issues[0]?.message || "Некорректные параметры верификации.",
				});
			}

			const userId = principal.userId ?? null;
			const clinicId = principal.organizationId;

			const result = await TelegramAccountService.verifyCode({
				organizationId: orgId,
				phone: parsed.data.phone,
				phoneCodeHash: parsed.data.phoneCodeHash,
				code: parsed.data.code,
				userId,
				clinicId,
			});

			if (!result.ok) {
				const statusCode = result.configured === false ? 501 : 400;
				return reply.code(statusCode).send({
					ok: false,
					...(result.configured === false ? { configured: false } : {}),
					error: result.errorCode || "VerificationFailed",
					message: result.error || "Неверный код подтверждения.",
				});
			}

			if (result.requires2fa) {
				return reply.code(200).send({
					ok: true,
					connected: false,
					requires2fa: true,
					message: "Учетная запись защищена облачным паролем 2FA. Введите пароль.",
				});
			}

			return reply.code(200).send({
				ok: true,
				connected: true,
				requires2fa: false,
				account: result.account,
				message: "Аккаунт Telegram успешно подключен.",
			});
		},
	});
}
