import type { StaffMemberPresenceItem } from "@dental/shared";
import { safeLogError } from "../../observability/logger.js";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	getOrCreateDirectStaffChannel,
	listClinicIntercomLocations,
	listStaffChannels,
	listStaffMembersForChat,
	StaffChatAccessDeniedError,
	StaffChatChannelNotFoundError,
	StaffChatEntityNotFoundError,
	StaffChatValidationError,
} from "../../db/staffChatQuery.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { directChannelSchema } from "./schemasAndErrors.js";

function handleStaffChatDirectMutationError(
	err: unknown,
	reply: FastifyReply,
): boolean {
	if (
		err instanceof StaffChatChannelNotFoundError ||
		err instanceof StaffChatAccessDeniedError ||
		err instanceof StaffChatValidationError ||
		err instanceof StaffChatEntityNotFoundError
	) {
		reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
		});
		return true;
	}
	reply.request.log.error(
		{ err: safeLogError(err) },
		"Ошибка при создании личного чата.",
	);
	reply.status(500).send({
		error: "InternalServerError",
		message: "Ошибка при создании личного чата.",
	});
	return true;
}

const STAFF_CHAT_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

const STAFF_CHAT_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

const STAFF_CHAT_PERMISSION = {
	anyOf: ["communications.read", "clinical.read", "schedule.read", "settings.read", "patients.read"],
} as const;

export function registerStaffChatChannelRoutes(app: FastifyInstance): void {
	/**
	 * GET /api/staff-chat/channels
	 * Список доступных каналов и личных переписок сотрудника.
	 */
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/staff-chat/channels",
		permission: STAFF_CHAT_PERMISSION,
		authOptions: STAFF_CHAT_AUTH,
		handler: async ({ organizationId, principal, request, reply }) => {
			try {
				const channels = await listStaffChannels(
					organizationId,
					principal.userId || undefined,
				);
				return { channels };
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при получении списка каналов клиники.",
				});
			}
		},
	});

	/**
	 * POST /api/staff-chat/channels/direct
	 * Создать или открыть существующий личный чат (Direct Message) с сотрудником.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/staff-chat/channels/direct",
		permission: STAFF_CHAT_PERMISSION,
		authOptions: STAFF_CHAT_WRITE_AUTH,
		idempotency: "optional_header",
		onHandlerError: handleStaffChatDirectMutationError,
		handler: async ({ tx, organizationId, principal, request }) => {
			if (!principal.userId) {
				throw new StaffChatValidationError(
					"Для открытия личного диалога требуется сессия сотрудника.",
				);
			}

			const parsed = directChannelSchema.safeParse(request.body);
			if (!parsed.success) {
				throw new StaffChatValidationError("Неверный ID сотрудника.");
			}

			const channel = await getOrCreateDirectStaffChannel(
				organizationId,
				principal.userId,
				parsed.data.targetUserId,
				tx,
			);
			return { channel };
		},
	});

	/**
	 * GET /api/staff-chat/locations
	 * Список реальных стоматологических кресел и кабинетов клиники для интеркома.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/staff-chat/locations",
		permission: STAFF_CHAT_PERMISSION,
		authOptions: STAFF_CHAT_AUTH,
		handler: async ({ tx, organizationId, request, reply }) => {
			try {
				const locations = await listClinicIntercomLocations(organizationId, tx);
				return { locations };
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при получении списка кресел/кабинетов.",
				});
			}
		},
	});

	/**
	 * GET /api/staff-chat/members
	 * Список сотрудников клиники с их текущим статусом присутствия (online / in_visit / offline).
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/staff-chat/members",
		permission: STAFF_CHAT_PERMISSION,
		authOptions: STAFF_CHAT_AUTH,
		handler: async ({ tx, organizationId, request, reply }) => {
			try {
				const dbUsers = await listStaffMembersForChat(organizationId, tx);
				const livePresence = wsBroker.getPresence(organizationId);
				const presenceByStaffId = new Map(livePresence.map((p) => [p.staffId, p]));

				const members: Array<Omit<StaffMemberPresenceItem, "lastSeenAt"> & { lastSeenAt: string | null }> = dbUsers.map((u) => {
					const active = presenceByStaffId.get(u.id);
					let status: StaffMemberPresenceItem["status"] = "offline";
					let currentVisitId: string | null = null;
					const currentPatientName: string | null = null;
					const cabinetNumber: string | null = null;

					if (active) {
						if (active.visitId) {
							status = "in_visit";
							currentVisitId = active.visitId;
						} else {
							status = "online";
						}
					}

					return {
						staffId: u.id,
						fullName: u.fullName,
						role: u.role,
						specialty: null,
						cabinetNumber,
						status,
						currentVisitId,
						currentPatientName,
						lastSeenAt: active ? new Date(active.lastSeen).toISOString() : null,
					};
				});

				return { members };
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при получении списка сотрудников.",
				});
			}
		},
	});
}
