import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../../core/routeFactories.js";
import { ChatLockService } from "../../../services/communications/ChatLockService.js";
import { chatIdParamSchema, unlockChatBodySchema } from "../types.js";

const CHAT_UNLOCK_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export function registerChatUnlockHandlers(app: FastifyInstance): void {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/communications/chats/:chatId/unlock",
		permission: "communications.write",
		authOptions: CHAT_UNLOCK_AUTH,
		handler: async ({ principal, organizationId, request, reply }) => {
			const paramResult = chatIdParamSchema.safeParse(request.params);
			if (!paramResult.success) {
				return reply.code(400).send({
					error: "InvalidChatIdError",
					message: "Идентификатор чата должен быть корректным UUID.",
				});
			}

			const bodyResult = unlockChatBodySchema.safeParse(request.body ?? {});
			if (!bodyResult.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры освобождения блокировки чата.",
				});
			}

			const agentName =
				bodyResult.data?.agentName?.trim() ||
				principal?.fullName?.trim() ||
				null;

			const result = await ChatLockService.releaseLock({
				organizationId,
				chatId: paramResult.data.chatId,
				agentName,
				force: bodyResult.data?.force ?? false,
			});

			if (!result.success) {
				return reply.code(409).send({
					error: "ChatLockMismatchError",
					message: result.message,
					lockedByAgent: result.lockedByAgent,
				});
			}

			return reply.code(200).send({
				success: true,
				chatId: result.chatId,
				released: result.released,
			});
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/communications/chats/:chatId/lock-status",
		permission: "communications.read",
		authOptions: CHAT_UNLOCK_AUTH,
		handler: async ({ organizationId, request, reply }) => {
			const paramResult = chatIdParamSchema.safeParse(request.params);
			if (!paramResult.success) {
				return reply.code(400).send({
					error: "InvalidChatIdError",
					message: "Идентификатор чата должен быть корректным UUID.",
				});
			}

			const status = await ChatLockService.getLockStatus({
				organizationId,
				chatId: paramResult.data.chatId,
			});

			return reply.code(200).send(status);
		},
	});
}
