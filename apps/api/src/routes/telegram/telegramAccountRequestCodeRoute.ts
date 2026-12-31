import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { TelegramAccountService } from "../../services/telegram/TelegramAccountService.js";

const TELEGRAM_ACCOUNT_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

export function registerTelegramAccountRequestCodeRoute(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/telegram/account/request-code",
		permission: { anyOf: ["settings.write", "communications.write", "clinical.write"] },
		authOptions: TELEGRAM_ACCOUNT_AUTH,
		handler: async ({ principal, organizationId: orgId, request, reply }) => {
			const schema = z.object({
				phone: z.string().trim().min(5, "Укажите номер телефона"),
			}).strict();

			const parsed = schema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					ok: false,
					error: "ValidationError",
					message: parsed.error.issues[0]?.message || "Укажите корректный номер телефона.",
				});
			}

			const userId = principal.userId ?? null;
			const clinicId = principal.organizationId;

			const result = await TelegramAccountService.requestCode({
				organizationId: orgId,
				phone: parsed.data.phone,
				userId,
				clinicId,
			});

			if (!result.ok) {
				const statusCode = result.configured === false ? 501 : 400;
				return reply.code(statusCode).send({
					ok: false,
					...(result.configured === false ? { configured: false } : {}),
					error: result.errorCode || "RequestCodeFailed",
					message: result.error || "Не удалось отправить код подтверждения.",
				});
			}

			return reply.code(200).send({
				ok: true,
				phoneCodeHash: result.phoneCodeHash,
				timeoutSeconds: result.timeoutSeconds,
				formattedPhone: result.formattedPhone,
				message: `Код подтверждения отправлен на номер ${result.formattedPhone}.`,
			});
		},
	});
}
