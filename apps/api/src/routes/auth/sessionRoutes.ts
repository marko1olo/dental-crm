import { and, asc, eq, or } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	definePublicRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { staffSessions, users } from "../../db/schema.js";
import {
	isStaffSessionActive,
	verifyActiveStaffSession,
} from "../../security/identity.js";
import { roleHasPermissionWithOverrides } from "../../security/permissions.js";
import { fetchRoleMatrixOverrides } from "../../security/permissionsModules/permissionGuards.js";
import { isDevelopmentDemoClinicToken } from "../../security/bypass.js";
import { resolveDemoTokenIdentity } from "../../security/identityModules/tokenSignerAndVerifier.js";
import { verifyTokenWithKeyRing } from "../../security/keyRing.js";
import {
	listStaffSessionsForUser,
	revokeAllStaffSessionsForUser,
	revokeStaffSession,
} from "../../security/staffSessionService.js";
import { DEMO_SHOWCASE_ORG_ID } from "../../services/demo/deepDemoSeeder.js";
import { readUnderBypass, replyPreTenantPolicyFailure } from "./tokenHelpers.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const sessionRoutesLog = createApiLogger("sessionRoutes");

const revokeAllBodySchema = z
	.object({
		includeCurrent: z.boolean().optional(),
	})
	.strict();

const sessionIdParamsSchema = z.object({
	sessionId: z.string().trim().min(1).max(160),
});

const UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readHeaderToken(request: FastifyRequest, headerName: string): string | null {
	const raw = request.headers[headerName];
	const val = Array.isArray(raw) ? raw[0] : raw;
	return typeof val === "string" && val.trim() ? val.trim() : null;
}

function readBearerToken(request: FastifyRequest): string | null {
	const auth = readHeaderToken(request, "authorization");
	if (!auth || !auth.toLowerCase().startsWith("bearer ")) return null;
	const token = auth.slice(7).trim();
	return token || null;
}

function resolveDemoStaffPayload(
	staffToken: string | null | undefined,
): { userId: string; organizationId: string } | null {
	const demoIdentity = resolveDemoTokenIdentity(null, staffToken ?? null);
	if (!demoIdentity?.userId || !demoIdentity.organizationId) {
		return null;
	}
	return {
		userId: demoIdentity.userId,
		organizationId: demoIdentity.organizationId,
	};
}

function safeVerifyWithKeyRing(token: string | null): Record<string, unknown> | null {
	if (!token) return null;
	try {
		return verifyTokenWithKeyRing(token);
	} catch (err: unknown) {
		sessionRoutesLog.warn(
			{ err: safeLogError(err) },
			"Failed to verify token with KeyRing",
		);
		return null;
	}
}

export function registerSessionRoutes(app: FastifyInstance): void {
	// ─── Session Status Check ─────────────────────────────────────────────────────
	definePublicRoute(app, {
		method: "GET",
		path: "/api/auth/status",
		handler: async ({ request, reply }) => {
			const bearer = readBearerToken(request);
			const bearerVerified = safeVerifyWithKeyRing(bearer);
			const bearerIsStaff = Boolean(
				bearerVerified && typeof bearerVerified.userId === "string",
			);
			const clinicToken =
				readHeaderToken(request, "x-dente-clinic-token") ??
				(!bearerIsStaff ? bearer : null);
			const staffToken =
				readHeaderToken(request, "x-dente-staff-token") ??
				(bearerIsStaff ? bearer : null);

			const clinicPayload = isDevelopmentDemoClinicToken(clinicToken)
				? { organizationId: DEMO_SHOWCASE_ORG_ID }
				: safeVerifyWithKeyRing(clinicToken);

			const demoStaffPayload = resolveDemoStaffPayload(staffToken);
			let staffPayload: Record<string, unknown> | null =
				demoStaffPayload ?? safeVerifyWithKeyRing(staffToken);

			// AUTH-P1-9: staff-токен другой организации не считается валидным в статусе текущей клиники
			if (
				staffPayload &&
				clinicPayload &&
				typeof clinicPayload.organizationId === "string" &&
				staffPayload.organizationId !== clinicPayload.organizationId
			) {
				staffPayload = null;
			}

			interface ActiveUserSummary {
				id: string;
				fullName: string;
				role: string;
				mustChangePassword: boolean;
			}
			let activeUser: ActiveUserSummary | null = null;
			if (
				staffPayload &&
				typeof staffPayload.userId === "string" &&
				clinicPayload &&
				typeof clinicPayload.organizationId === "string"
			) {
				const clinicOrgId = clinicPayload.organizationId;
				const staffUserId = staffPayload.userId;
				const tokenSessionId =
					typeof staffPayload.sessionId === "string" ? staffPayload.sessionId : null;

				if (!demoStaffPayload) {
					const sessionActive = await isStaffSessionActive(
						request,
						clinicOrgId,
						staffUserId,
						tokenSessionId,
					);
					if (!sessionActive) {
						staffPayload = null;
					}
				}

				if (staffPayload) {
					activeUser = await withTenantReadCtx(clinicOrgId, async (tx) => {
						const [user] = await tx
							.select({
								id: users.id,
								fullName: users.fullName,
								role: users.role,
								mustChangePassword: users.mustChangePassword,
							})
							.from(users)
							.where(
								and(
									eq(users.id, staffUserId),
									eq(users.organizationId, clinicOrgId),
									eq(users.isActive, true),
								),
							)
							.limit(1);
						return user ?? null;
					});
					if (!activeUser) {
						staffPayload = null;
					}
				}
			}

			return reply.send({
				clinicUnlocked: !!clinicPayload,
				staffUnlocked: Boolean(staffPayload && activeUser),
				organizationId:
					clinicPayload && typeof clinicPayload.organizationId === "string"
						? clinicPayload.organizationId
						: null,
				activeUser,
			});
		},
	});

	// ─── SaaS User Profile: Get Current User ──────────────────────────────────────
	definePublicRoute(app, {
		method: "GET",
		path: "/api/auth/user/me",
		handler: async ({ request, reply }) => {
			const staffToken =
				readHeaderToken(request, "x-dente-staff-token") ?? readBearerToken(request);
			const demoStaffPayload = resolveDemoStaffPayload(staffToken);
			const payload = demoStaffPayload ?? safeVerifyWithKeyRing(staffToken);

			if (!payload || typeof payload.userId !== "string") {
				return reply
					.code(401)
					.send({ error: "AuthRequired", message: "Требуется авторизация." });
			}
			const payloadUserId = payload.userId;

			const payloadOrgId =
				"organizationId" in payload && typeof payload.organizationId === "string"
					? payload.organizationId
					: null;
			const payloadSessionId =
				"sessionId" in payload && typeof payload.sessionId === "string"
					? payload.sessionId
					: null;

			if (!demoStaffPayload) {
				const sessionOk = await verifyActiveStaffSession(
					request,
					reply,
					payloadOrgId,
					payload.userId,
					payloadSessionId,
				);
				if (!sessionOk) return;
			}

			let user: {
				id: string;
				fullName: string;
				role: string;
				email: string | null;
				organizationId: string;
				isActive: boolean;
				mustChangePassword: boolean;
				yandexCalendarId: string | null;
				yandexCalendarToken: unknown;
			} | null = null;
			if (payloadOrgId) {
				user = await withTenantReadCtx(payloadOrgId, async (tx) => {
					const [found] = await tx
						.select({
							id: users.id,
							fullName: users.fullName,
							role: users.role,
							email: users.email,
							organizationId: users.organizationId,
							isActive: users.isActive,
							mustChangePassword: users.mustChangePassword,
							yandexCalendarId: users.yandexCalendarId,
							yandexCalendarToken: users.yandexCalendarToken,
						})
						.from(users)
						.where(
							and(
								eq(users.id, payloadUserId),
								eq(users.organizationId, payloadOrgId),
								eq(users.isActive, true),
							),
						)
						.limit(1);
					return found ?? null;
				});
			} else {
				const lookup = await readUnderBypass((tx) =>
					tx
						.select({
							id: users.id,
							fullName: users.fullName,
							role: users.role,
							email: users.email,
							organizationId: users.organizationId,
							isActive: users.isActive,
							mustChangePassword: users.mustChangePassword,
							yandexCalendarId: users.yandexCalendarId,
							yandexCalendarToken: users.yandexCalendarToken,
						})
						.from(users)
						.where(
							and(eq(users.id, payloadUserId), eq(users.isActive, true)),
						)
						.limit(1),
				);
				if (!lookup.row && !lookup.bypassActive) {
					return replyPreTenantPolicyFailure(
						request,
						reply,
						"user-me:lookup-user",
					);
				}
				user = lookup.row ?? null;
			}

			if (!user) {
				return reply
					.code(404)
					.send({ error: "NotFound", message: "Пользователь не найден." });
			}

			const { yandexCalendarToken: rawYandexCalendarToken, ...safeUser } = user;
			return reply.send({
				ok: true,
				user: {
					...safeUser,
					hasYandexCalendar: Boolean(rawYandexCalendarToken),
				},
			});
		},
	});

	// ─── Staff Session Logout (staff_sessions revocation + cache + WS disconnect) ─
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/logout",
		handler: async ({ request, reply }) => {
			const staffToken =
				readHeaderToken(request, "x-dente-staff-token") ?? readBearerToken(request);
			const payload = safeVerifyWithKeyRing(staffToken);

			if (
				!payload ||
				typeof payload.userId !== "string" ||
				typeof payload.organizationId !== "string"
			) {
				return reply.send({ ok: true, revoked: false });
			}

			const sessionId =
				typeof payload.sessionId === "string" ? payload.sessionId : null;

			const result = await revokeStaffSession({
				organizationId: payload.organizationId,
				userId: payload.userId,
				token: staffToken,
				sessionId,
				reason: "logout",
			});

			return reply.send({
				ok: true,
				revoked: true,
				revokedCount: result.revokedCount,
				wsDisconnected: result.wsDisconnected,
			});
		},
	});

	// ─── List Current Staff Member Sessions ──────────────────────────────────────
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/auth/sessions",
		permission: {
			customCheck: async (principal) => Boolean(principal.userId),
		},
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ tx, principal, organizationId }) => {
			if (!principal.userId) {
				return { ok: true, sessions: [] };
			}
			const sessions = await listStaffSessionsForUser(
				organizationId,
				principal.userId,
				tx,
			);
			return {
				ok: true,
				sessions: sessions.map((session) => ({
					...session,
					isCurrent: Boolean(
						principal.sessionId && session.sessionKey === principal.sessionId,
					),
				})),
			};
		},
	});

	// ─── Revoke Specific Staff Session (08W-A) ───────────────────────────────────
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/auth/sessions/:sessionId",
		permission: {
			customCheck: async (principal) => Boolean(principal.userId),
		},
		authOptions: {
			requireStaffToken: true,
		},
		paramsSchema: sessionIdParamsSchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректный идентификатор сессии.",
		idempotency: "optional_header",
		handler: async ({ tx, principal, organizationId, params, reply }) => {
			if (!principal.userId) {
				reply.code(401);
				return {
					error: "AuthRequired",
					message: "Требуется авторизация сотрудника.",
				};
			}

			const sessionMatchCond = UUID_PATTERN.test(params.sessionId)
				? or(
						eq(staffSessions.sessionKey, params.sessionId),
						eq(staffSessions.id, params.sessionId),
					)
				: eq(staffSessions.sessionKey, params.sessionId);

			const [targetSession] = await tx
				.select({
					id: staffSessions.id,
					userId: staffSessions.userId,
					sessionKey: staffSessions.sessionKey,
					revokedAt: staffSessions.revokedAt,
				})
				.from(staffSessions)
				.where(
					and(
						eq(staffSessions.organizationId, organizationId),
						sessionMatchCond,
					),
				)
				.limit(1);

			if (!targetSession) {
				reply.code(404);
				return {
					error: "SessionNotFound",
					message: "Сессия не найдена.",
				};
			}

			const isOwnSession = targetSession.userId === principal.userId;
			if (!isOwnSession) {
				const callerRole = (principal.role ?? "").toLowerCase();
				const roleMatrixOverrides =
					callerRole === "owner"
						? null
						: await fetchRoleMatrixOverrides(organizationId, tx);
				const canManageStaffSessions =
					callerRole === "owner" ||
					roleHasPermissionWithOverrides(
						principal.role,
						"settings.write",
						roleMatrixOverrides,
					);
				if (!canManageStaffSessions) {
					reply.code(403);
					return {
						error: "Forbidden",
						message: "Завершать сессии других сотрудников может только руководство клиники.",
					};
				}

				const [targetUser] = await tx
					.select({ id: users.id, role: users.role })
					.from(users)
					.where(
						and(
							eq(users.id, targetSession.userId),
							eq(users.organizationId, organizationId),
						),
					)
					.limit(1);

				if (
					targetUser &&
					targetUser.role === "owner" &&
					callerRole !== "owner"
				) {
					reply.code(403);
					return {
						error: "Forbidden",
						message: "Завершать сессию владельца клиники может только владелец.",
					};
				}
			}

			if (targetSession.revokedAt !== null) {
				return {
					ok: true,
					revokedCount: 0,
					wsDisconnected: 0,
					alreadyRevoked: true,
				};
			}

			const result = await revokeStaffSession({
				organizationId,
				userId: targetSession.userId,
				sessionId: targetSession.sessionKey,
				reason: isOwnSession ? "user_revoke_single" : "admin_revoke_single",
				tx,
			});

			return {
				ok: true,
				revokedCount: result.revokedCount,
				wsDisconnected: result.wsDisconnected,
			};
		},
	});

	// ─── Revoke All Active Staff Sessions ────────────────────────────────────────
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/auth/sessions/revoke-all",
		permission: {
			customCheck: async (principal) => Boolean(principal.userId),
		},
		authOptions: {
			requireStaffToken: true,
		},
		idempotency: "optional_header",
		bodySchema: revokeAllBodySchema,
		handler: async ({ tx, principal, organizationId, body }) => {
			if (!principal.userId) {
				return { ok: false, revokedCount: 0, wsDisconnected: 0 };
			}
			const result = await revokeAllStaffSessionsForUser({
				organizationId,
				userId: principal.userId,
				reason: "user_revoke_all",
				exceptSessionId: body.includeCurrent ? undefined : principal.sessionId,
				actorUserId: principal.userId,
				tx,
			});
			return {
				ok: true,
				revokedCount: result.revokedCount,
				wsDisconnected: result.wsDisconnected,
			};
		},
	});

	// ─── Minimal Pre-PIN Staff Directory (zero INN/chairs/contacts/PII) ──────────
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/auth/staff-directory",
		permission: {
			customCheck: async (principal) => Boolean(principal.organizationId),
		},
		authOptions: {
			allowClinicTokenWithoutStaff: true,
		},
		handler: async ({ tx, organizationId }) => {
			const rows = await tx
				.select({
					id: users.id,
					fullName: users.fullName,
					role: users.role,
					isActive: users.isActive,
				})
				.from(users)
				.where(
					and(
						eq(users.organizationId, organizationId),
						eq(users.isActive, true),
					),
				)
				.orderBy(asc(users.fullName), asc(users.id))
				.limit(200);
			return {
				staff: rows.map((row) => ({
					id: row.id,
					fullName: row.fullName,
					role: row.role,
					active: row.isActive,
				})),
			};
		},
	});
}
