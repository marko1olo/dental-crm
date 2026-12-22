import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	definePublicRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { users } from "../../db/schema.js";
import {
	isStaffSessionActive,
	verifyActiveStaffSession,
} from "../../security/identity.js";
import { verifyTokenWithKeyRing } from "../../security/keyRing.js";
import {
	listStaffSessionsForUser,
	revokeAllStaffSessionsForUser,
	revokeStaffSession,
} from "../../security/staffSessionService.js";
import {
	DEMO_ADMIN_ID,
	DEMO_DOCTOR_1_ID,
	DEMO_DOCTOR_2_ID,
	DEMO_DOCTOR_ORTHOPEDIST_ID,
	DEMO_DOCTOR_SURGEON_ID,
	DEMO_OWNER_ID,
	DEMO_SHOWCASE_ORG_ID,
} from "../../services/demo/deepDemoSeeder.js";
import { demoLoginAllowed, readUnderBypass, replyPreTenantPolicyFailure } from "./tokenHelpers.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const sessionRoutesLog = createApiLogger("sessionRoutes");

const revokeAllBodySchema = z
	.object({
		includeCurrent: z.boolean().optional(),
	})
	.strict();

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

function parseDemoStaffPayload(
	staffToken: string | null | undefined,
): { userId: string; organizationId: string } | null {
	if (!demoLoginAllowed()) return null;
	if (!staffToken || typeof staffToken !== "string") return null;
	const isDemoStaff =
		staffToken.startsWith("demo-showcase-staff-token") ||
		staffToken.startsWith("demo-token-");
	if (!isDemoStaff) return null;

	const roleHint = staffToken
		.replace("demo-showcase-staff-token-", "")
		.replace("demo-token-", "")
		.toLowerCase()
		.trim();

	let userId = DEMO_DOCTOR_1_ID;
	if (roleHint.includes("orthopedist")) {
		userId = DEMO_DOCTOR_ORTHOPEDIST_ID;
	} else if (roleHint.includes("orthodontist")) {
		userId = DEMO_DOCTOR_2_ID;
	} else if (roleHint.includes("surgeon")) {
		userId = DEMO_DOCTOR_SURGEON_ID;
	} else if (roleHint.includes("owner")) {
		userId = DEMO_OWNER_ID;
	} else if (roleHint.includes("admin")) {
		userId = DEMO_ADMIN_ID;
	}

	return {
		userId,
		organizationId: DEMO_SHOWCASE_ORG_ID,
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

			const clinicPayload =
				demoLoginAllowed() &&
				clinicToken &&
				(clinicToken.startsWith("demo-showcase-token") ||
					clinicToken.startsWith("demo-showcase-clinic-token"))
					? { organizationId: DEMO_SHOWCASE_ORG_ID }
					: safeVerifyWithKeyRing(clinicToken);

			const demoStaffPayload = parseDemoStaffPayload(staffToken);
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
							.select({ id: users.id, fullName: users.fullName, role: users.role })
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
				}
			}

			return reply.send({
				clinicUnlocked: !!clinicPayload,
				staffUnlocked: !!staffPayload,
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
			const demoStaffPayload = parseDemoStaffPayload(staffToken);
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
				if (
					demoLoginAllowed() &&
					staffToken &&
					staffToken.startsWith("demo-showcase-staff-token")
				) {
					return reply.send({
						ok: true,
						user: {
							id: payload.userId,
							fullName: staffToken.includes("owner")
								? "Доктор Романов И. В. (Владелец)"
								: staffToken.includes("admin")
									? "Смирнова А. К. (Администратор)"
									: "Д-р Иванов П. С. (Терапевт)",
							role: staffToken.includes("owner")
								? "owner"
								: staffToken.includes("admin")
									? "administrator"
									: "doctor",
							email: "demo@dente.pro",
							organizationId: DEMO_SHOWCASE_ORG_ID,
							isActive: true,
							yandexCalendarId: null,
							hasYandexCalendar: false,
						},
					});
				}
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
			return { ok: true, sessions };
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
}
