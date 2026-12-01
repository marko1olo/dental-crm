import { sendStaffChatMessageInputSchema } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { onTenantTxCommit } from "../../db/rls.js";
import {
	getOrCreateDirectStaffChannel,
	getStaffChannelBySlug,
	insertStaffMessage,
	listStaffMessages,
	markStaffChannelAsRead,
} from "../../db/staffChatQuery.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	getMessagesQuerySchema,
	markReadSchema,
	sendMappedStaffChatError,
} from "./schemasAndErrors.js";

export function registerStaffChatMessageRoutes(app: FastifyInstance): void {
	const staffChatAuthOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	} as const;
	const staffChatPermission = {
		anyOf: ["communications.read", "patients.read"],
	} as const;

	/**
	 * GET /api/staff-chat/messages
	 * История сообщений в выбранном канале / диалоге.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/staff-chat/messages",
		permission: staffChatPermission,
		authOptions: staffChatAuthOptions,
		handler: async ({ tx, principal, organizationId, request, reply }) => {
			try {
				const parsed = getMessagesQuerySchema.safeParse(request.query);
				if (!parsed.success) {
					reply.code(400);
					return {
						error: "ValidationError",
						message: "Неверные параметры запроса сообщений.",
					};
				}

				let beforeDate: Date | undefined;
				if (parsed.data.before) {
					beforeDate = new Date(parsed.data.before);
					if (Number.isNaN(beforeDate.getTime())) {
						reply.code(400);
						return {
							error: "ValidationError",
							message: "Некорректная дата параметра before.",
						};
					}
				}

				const messages = await listStaffMessages(
					organizationId,
					parsed.data.channelId,
					parsed.data.limit,
					beforeDate,
					principal.userId ?? null,
					tx,
				);

				return { messages };
			} catch (error: unknown) {
				return sendMappedStaffChatError(
					request,
					reply,
					error,
					"Ошибка при загрузке сообщений.",
				);
			}
		},
	});

	/**
	 * POST /api/staff-chat/messages
	 * Отправка текстового сообщения, прикрепления карточки пациента или системного уведомления.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/staff-chat/messages",
		permission: staffChatPermission,
		authOptions: staffChatAuthOptions,
		idempotency: "optional_header",
		onHandlerError: (error, reply) => {
			sendMappedStaffChatError(
				reply.request,
				reply,
				error,
				"Ошибка при отправке сообщения.",
			);
			return true;
		},
		handler: async ({ tx, principal, organizationId, request, reply }) => {
			const parsed = sendStaffChatMessageInputSchema.strict().safeParse(request.body);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Неверный формат сообщения.",
					details: parsed.error.issues,
				};
			}

			const senderUserId = principal.userId;
			if (!parsed.data.channelId && !parsed.data.channelSlug && parsed.data.directUserId && !senderUserId) {
				reply.code(400);
				return {
					error: "UserRequired",
					message: "Для отправки личного сообщения требуется сессия сотрудника.",
				};
			}

			const senderName = principal.fullName || "Сотрудник клиники";
			const senderRole = principal.role || "staff";

			let targetChannelId = parsed.data.channelId;

			if (!targetChannelId && parsed.data.channelSlug) {
				const ch = await getStaffChannelBySlug(
					organizationId,
					parsed.data.channelSlug,
					tx,
				);
				if (!ch) {
					reply.code(404);
					return {
						error: "ChannelNotFound",
						message: "Целевой канал чата не найден.",
					};
				}
				targetChannelId = ch.id;
			} else if (!targetChannelId && parsed.data.directUserId && senderUserId) {
				const directCh = await getOrCreateDirectStaffChannel(
					organizationId,
					senderUserId,
					parsed.data.directUserId,
					tx,
				);
				targetChannelId = directCh.id;
			}

			if (!targetChannelId) {
				reply.code(400);
				return {
					error: "ChannelNotFound",
					message: "Не указан целевой канал чата.",
				};
			}

			const createdMessage = await insertStaffMessage({
				organizationId,
				channelId: targetChannelId,
				senderUserId,
				senderName,
				senderRole,
				messageType: parsed.data.messageType,
				content: parsed.data.content,
				urgency: parsed.data.urgency,
				patientAttachment: parsed.data.patientAttachment ?? null,
				intercomPreset: parsed.data.intercomPreset ?? null,
				metadata: parsed.data.metadata ?? null,
				tx,
			});

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "STAFF_CHAT_MESSAGE",
					payload: createdMessage,
				});
			});

			reply.code(201);
			return { message: createdMessage };
		},
	});

	/**
	 * POST /api/staff-chat/read
	 * Отметить сообщения в канале прочитанными.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/staff-chat/read",
		permission: staffChatPermission,
		authOptions: staffChatAuthOptions,
		idempotency: "optional_header",
		onHandlerError: (error, reply) => {
			sendMappedStaffChatError(
				reply.request,
				reply,
				error,
				"Ошибка при отметке прочтения.",
			);
			return true;
		},
		handler: async ({ tx, principal, organizationId, request, reply }) => {
			const userId = principal.userId;
			if (!userId) {
				reply.code(200);
				return { ok: true, updatedCount: 0 };
			}

			const parsed = markReadSchema.safeParse(request.body);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Неверный ID канала.",
				};
			}

			const channelId = parsed.data.channelId;
			const updatedCount = await markStaffChannelAsRead(organizationId, channelId, userId, tx);
			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "STAFF_CHAT_READ",
					payload: { channelId, userId },
				});
			});

			return { ok: true, updatedCount };
		},
	});
}
