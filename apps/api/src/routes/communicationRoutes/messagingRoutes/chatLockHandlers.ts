import { isValidUuid } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { defineTenantMutation, type TenantMutationContext } from "../../../core/routeFactories.js";
import { users } from "../../../db/schema.js";
import { ChatLockService } from "../../../services/communications/ChatLockService.js";
import { chatIdParamSchema, lockChatBodySchema } from "../types.js";

const CHAT_LOCK_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

async function resolveOperatorAgentName(
	ctx: Pick<TenantMutationContext, "principal" | "organizationId" | "tx">,
	reply: FastifyReply,
): Promise<string | null> {
	const fromToken = ctx.principal?.fullName?.trim();
	if (fromToken) return fromToken;

	const userId = ctx.principal?.userId?.trim();
	if (!userId || !isValidUuid(userId)) {
		await reply.code(401).send({
			error: "OperatorIdentityRequired",
			message: "Для блокировки чата войдите под учётной записью сотрудника.",
		});
		return null;
	}

	const [userRow] = await ctx.tx
		.select({ fullName: users.fullName })
		.from(users)
		.where(and(eq(users.id, userId), eq(users.organizationId, ctx.organizationId)))
		.limit(1);

	const fromDb = userRow?.fullName?.trim();
	if (!fromDb) {
		await reply.code(400).send({
			error: "OperatorNameRequired",
			message: "В профиле сотрудника не указано имя — заполните ФИО в настройках персонала.",
		});
		return null;
	}

	return fromDb;
}

export function registerChatLockHandlers(app: FastifyInstance): void {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/communications/chats/:chatId/lock",
		permission: "communications.write",
		idempotency: "optional_header",
		authOptions: CHAT_LOCK_AUTH,
		handler: async ({ principal, organizationId, tx, req, reply }) => {
			const paramResult = chatIdParamSchema.safeParse(req.params);
			if (!paramResult.success) {
				return reply.code(400).send({
					error: "InvalidChatIdError",
					message: "Идентификатор чата должен быть корректным UUID.",
				});
			}

			const bodyResult = lockChatBodySchema.safeParse(req.body ?? {});
			if (!bodyResult.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры блокировки чата.",
				});
			}

			const agentName = await resolveOperatorAgentName({ principal, organizationId, tx }, reply);
			if (!agentName) return undefined;

			const result = await ChatLockService.acquireLock({
				organizationId,
				chatId: paramResult.data.chatId,
				agentName,
				durationMinutes: bodyResult.data?.durationMinutes ?? 5,
				tx,
			});

			if (!result.success) {
				return reply.code(409).send({
					error: "ChatAlreadyLockedError",
					message: result.message,
					lockedByAgent: result.lockedByAgent,
					expiresAtIso: result.expiresAtIso,
				});
			}

			return reply.code(200).send({
				success: true,
				chatId: result.lock.chatId,
				lockedByAgent: result.lock.lockedByAgent,
				lockAcquiredAt: result.lock.lockAcquiredAt,
				lockExpiresAt: result.lock.lockExpiresAt,
				expiresAtIso: result.lock.expiresAtIso,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/communications/chats/:chatId/heartbeat",
		permission: "communications.write",
		idempotency: "optional_header",
		authOptions: CHAT_LOCK_AUTH,
		handler: async ({ principal, organizationId, tx, req, reply }) => {
			const paramResult = chatIdParamSchema.safeParse(req.params);
			if (!paramResult.success) {
				return reply.code(400).send({
					error: "InvalidChatIdError",
					message: "Идентификатор чата должен быть корректным UUID.",
				});
			}

			const bodyResult = lockChatBodySchema.safeParse(req.body ?? {});
			if (!bodyResult.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры продления блокировки чата.",
				});
			}

			const agentName = await resolveOperatorAgentName({ principal, organizationId, tx }, reply);
			if (!agentName) return undefined;

			const result = await ChatLockService.heartbeatLock({
				organizationId,
				chatId: paramResult.data.chatId,
				agentName,
				durationMinutes: bodyResult.data?.durationMinutes ?? 5,
				tx,
			});

			if (!result.success) {
				return reply.code(409).send({
					error:
						result.reason === "lock_expired"
							? "ChatLockExpiredError"
							: "ChatLockMismatchError",
					message: result.message,
				});
			}

			return reply.code(200).send({
				success: true,
				chatId: result.chatId,
				lockedByAgent: result.lockedByAgent,
				lockExpiresAt: result.lockExpiresAt,
				expiresAtIso: result.expiresAtIso,
			});
		},
	});
}
