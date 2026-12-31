import {
	canManageStaffAuthority,
	checkStaffDuplicates,
	evaluatePasswordEntropy,
	type StaffMemberSearchCandidate,
} from "@dental/shared";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute, defineTenantQuery } from "../../core/routeFactories.js";
import * as schema from "../../db/schema.js";
import { roleHasPermission } from "../../security/permissions.js";
import { assembleStaffProfile, extractHrProfile } from "./staffHelpers.js";
import { evaluatePasswordBodySchema, staffCandidateSchema } from "./staffSchemas.js";
import type { StaffSessionTelemetry } from "./types.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STAFF_QUERY_PERMISSION = {
	anyOf: ["settings.read", "clinical.read", "schedule.read"],
} as const;

const STAFF_QUERY_READ_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
	missingAuthCode: "Unauthorized",
} as const;

const STAFF_QUERY_POST_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
	missingAuthCode: "Unauthorized",
} as const;

const STAFF_SESSIONS_READ_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
	missingAuthCode: "Unauthorized",
} as const;

export async function registerStaffQueryRoutes(app: FastifyInstance) {
	/**
	 * GET /api/staff/extended — Список сотрудников клиники с расширенным профилем
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/staff/extended",
		permission: STAFF_QUERY_PERMISSION,
		authOptions: STAFF_QUERY_READ_AUTH,
		handler: async ({ organizationId: orgId, principal, tx }) => {
			const staffRows = await tx
				.select()
				.from(schema.users)
				.where(eq(schema.users.organizationId, orgId))
				.limit(500);

			const commissions = await tx
				.select()
				.from(schema.doctorCommissions)
				.where(eq(schema.doctorCommissions.organizationId, orgId))
				.limit(500);

			const commissionMap = new Map<string, (typeof commissions)[0]>();
			for (const comm of commissions) {
				const targetId = comm.userId || comm.doctorId;
				if (targetId) commissionMap.set(targetId, comm);
			}

			const callerRole = principal.userId ? principal.role : null;
			const callerUserId = principal.userId ?? null;

			return staffRows.map((user) =>
				assembleStaffProfile(
					user,
					commissionMap.get(user.id),
					callerRole,
					callerUserId,
				),
			);
		},
	});

	/**
	 * GET /api/staff/:staffId/profile — Карточка конкретного сотрудника
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/staff/:staffId/profile",
		permission: STAFF_QUERY_PERMISSION,
		authOptions: STAFF_QUERY_READ_AUTH,
		handler: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const rawStaffId =
				typeof request.params === "object" && request.params !== null && "staffId" in request.params
					? Reflect.get(request.params, "staffId")
					: undefined;
			const staffId = typeof rawStaffId === "string" ? rawStaffId : "";
			if (!UUID_PATTERN.test(staffId)) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Некорректный идентификатор сотрудника.",
				};
			}

			const [user] = await tx
				.select()
				.from(schema.users)
				.where(
					and(
						eq(schema.users.id, staffId),
						eq(schema.users.organizationId, orgId),
					),
				)
				.limit(1);

			if (!user) {
				reply.code(404);
				return {
					error: "StaffNotFound",
					message: "Сотрудник не найден в этой клинике.",
				};
			}

			const [commissionRow] = await tx
				.select()
				.from(schema.doctorCommissions)
				.where(
					and(
						eq(schema.doctorCommissions.organizationId, orgId),
						eq(schema.doctorCommissions.userId, staffId),
					),
				)
				.limit(1);

			const callerRole = principal.userId ? principal.role : null;
			const callerUserId = principal.userId ?? null;

			return assembleStaffProfile(
				user,
				commissionRow,
				callerRole,
				callerUserId,
			);
		},
	});

	/**
	 * POST /api/staff/validate-duplicates — Проверка кандидата на дублирование
	 */
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/staff/validate-duplicates",
		permission: STAFF_QUERY_PERMISSION,
		authOptions: STAFF_QUERY_POST_AUTH,
		handler: async ({ organizationId: orgId, tx, request, reply }) => {
			const parsed = staffCandidateSchema.safeParse(request.body);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Некорректные параметры для проверки дубликатов.",
				};
			}

			const staffRows = await tx
				.select({
					id: schema.users.id,
					fullName: schema.users.fullName,
					snils: schema.users.snils,
					email: schema.users.email,
					phone: schema.users.phone,
					uiPreferences: schema.users.uiPreferences,
				})
				.from(schema.users)
				.where(eq(schema.users.organizationId, orgId))
				.limit(500);

			const candidateList: StaffMemberSearchCandidate[] = staffRows.map((u) => {
				const hr = extractHrProfile(u.uiPreferences);
				return {
					id: u.id,
					fullName: u.fullName,
					snils: u.snils,
					inn: hr.inn || null,
					email: u.email,
					phone: u.phone,
				};
			});

			const targetCandidate: StaffMemberSearchCandidate = {
				id: parsed.data.id || "NEW",
				fullName: parsed.data.fullName || "",
				...(parsed.data.snils !== undefined ? { snils: parsed.data.snils } : {}),
				...(parsed.data.inn !== undefined ? { inn: parsed.data.inn } : {}),
				...(parsed.data.email !== undefined ? { email: parsed.data.email } : {}),
				...(parsed.data.phone !== undefined ? { phone: parsed.data.phone } : {}),
			};

			const conflict = checkStaffDuplicates(candidateList, targetCandidate);

			return {
				isDuplicate: Boolean(conflict),
				conflict,
			};
		},
	});

	/**
	 * POST /api/staff/evaluate-password — Оценка энтропии и стойкости пароля
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/staff/evaluate-password",
		permission: STAFF_QUERY_PERMISSION,
		authOptions: STAFF_QUERY_POST_AUTH,
		handler: async ({ request, reply }) => {
			const parsed = evaluatePasswordBodySchema.safeParse(request.body);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Пароль не передан для оценки.",
				};
			}

			return evaluatePasswordEntropy(parsed.data.password);
		},
	});

	/**
	 * GET /api/staff/:staffId/sessions — Журнал телеметрии сессий сотрудника
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/staff/:staffId/sessions",
		permission: STAFF_QUERY_PERMISSION,
		authOptions: STAFF_SESSIONS_READ_AUTH,
		handler: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const rawStaffId =
				typeof request.params === "object" && request.params !== null && "staffId" in request.params
					? Reflect.get(request.params, "staffId")
					: undefined;
			const staffId = typeof rawStaffId === "string" ? rawStaffId : "";
			if (!UUID_PATTERN.test(staffId)) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Некорректный идентификатор сотрудника.",
				};
			}

			const isSelf = principal.userId === staffId;
			const canInspectOthers =
				principal.role === "owner" ||
				principal.role === "system_admin" ||
				canManageStaffAuthority(principal.role) ||
				roleHasPermission(principal.role, "settings.write");
			if (!isSelf && !canInspectOthers) {
				reply.code(403);
				return {
					error: "PermissionDenied",
					message: "Просмотр активных сессий других сотрудников доступен только руководителю.",
				};
			}

			const [user] = await tx
				.select({
					id: schema.users.id,
					fullName: schema.users.fullName,
					isActive: schema.users.isActive,
					currentSessionId: schema.users.currentSessionId,
					createdAt: schema.users.createdAt,
				})
				.from(schema.users)
				.where(
					and(
						eq(schema.users.id, staffId),
						eq(schema.users.organizationId, orgId),
					),
				)
				.limit(1);

			if (!user) {
				reply.code(404);
				return {
					error: "StaffNotFound",
					message: "Сотрудник не найден.",
				};
			}

			const now = new Date();
			const activeSessions: StaffSessionTelemetry[] = [];
			const seenSessionIds = new Set<string>();

			if (user.isActive) {
				const liveStaffSessions = await tx
					.select({
						id: schema.staffSessions.id,
						sessionKey: schema.staffSessions.sessionKey,
						deviceLabel: schema.staffSessions.deviceLabel,
						ipAddress: schema.staffSessions.ipAddress,
						userAgent: schema.staffSessions.userAgent,
						createdAt: schema.staffSessions.createdAt,
						lastSeenAt: schema.staffSessions.lastSeenAt,
					})
					.from(schema.staffSessions)
					.where(
						and(
							eq(schema.staffSessions.organizationId, orgId),
							eq(schema.staffSessions.userId, staffId),
							isNull(schema.staffSessions.revokedAt),
							gt(schema.staffSessions.expiresAt, now),
						),
					)
					.orderBy(desc(schema.staffSessions.lastSeenAt))
					.limit(25);

				for (const s of liveStaffSessions) {
					const sid = s.sessionKey || s.id;
					if (sid.startsWith("revoked-") || sid.startsWith("revoked:")) continue;
					if (seenSessionIds.has(sid)) continue;
					seenSessionIds.add(sid);
					activeSessions.push({
						id: s.id,
						sessionId: sid,
						deviceLabel: s.deviceLabel,
						ipAddress: s.ipAddress,
						userAgent: s.userAgent,
						status: "online",
						connectedAt: s.createdAt ? s.createdAt.toISOString() : null,
						lastActivityAt: s.lastSeenAt ? s.lastSeenAt.toISOString() : null,
						isCurrent: Boolean(
							principal.userId === staffId &&
								principal.sessionId &&
								s.sessionKey === principal.sessionId,
						),
					});
				}

				const liveEnforcements = await tx
					.select({
						id: schema.singleSessionEnforcements.id,
						activeSessionToken:
							schema.singleSessionEnforcements.activeSessionToken,
						clientIp: schema.singleSessionEnforcements.clientIp,
						userAgent: schema.singleSessionEnforcements.userAgent,
						lastActiveAt: schema.singleSessionEnforcements.lastActiveAt,
					})
					.from(schema.singleSessionEnforcements)
					.where(
						and(
							eq(schema.singleSessionEnforcements.userId, staffId),
							eq(schema.singleSessionEnforcements.organizationId, orgId),
						),
					);

				for (const s of liveEnforcements) {
					const sid = s.activeSessionToken || s.id;
					if (sid.startsWith("revoked-") || sid.startsWith("revoked:")) continue;
					if (seenSessionIds.has(sid)) continue;
					seenSessionIds.add(sid);
					activeSessions.push({
						sessionId: sid,
						ipAddress: s.clientIp,
						userAgent: s.userAgent,
						status: "online",
						connectedAt: s.lastActiveAt ? s.lastActiveAt.toISOString() : null,
						lastActivityAt: s.lastActiveAt ? s.lastActiveAt.toISOString() : null,
					});
				}

				const isLiveCurrentSession =
					typeof user.currentSessionId === "string" &&
					user.currentSessionId.trim().length > 0 &&
					!user.currentSessionId.startsWith("revoked-") &&
					!user.currentSessionId.startsWith("revoked:");

				if (activeSessions.length === 0 && isLiveCurrentSession && user.currentSessionId) {
					activeSessions.push({
						sessionId: user.currentSessionId,
						ipAddress: null,
						userAgent: null,
						status: "online",
						connectedAt: user.createdAt ? user.createdAt.toISOString() : null,
						lastActivityAt: null,
					});
				}
			}

			return {
				staffId: user.id,
				fullName: user.fullName,
				hasActiveSession: activeSessions.length > 0,
				sessions: activeSessions,
			};
		},
	});
}
