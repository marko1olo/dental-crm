/**
 * calendarSyncRoutes.ts — Bidirectional Google / Apple CalDAV & Zero-PHI ICS Routes (W52 / H-26).
 *
 * Exposes:
 * - GET  /api/integrations/calendar-sync/config
 * - POST /api/integrations/calendar-sync/config          (SSRF-checked CalDAV URL -> 403)
 * - GET  /api/integrations/calendar-sync/feed-url        (HMAC-signed Zero-PHI webcal/ics URL)
 * - POST /api/integrations/calendar-sync/feed-url/rotate
 * - POST /api/integrations/calendar-sync/push            (TX-split outbound CalDAV PUT/PROPFIND)
 * - POST /api/integrations/calendar-sync/pull            (TX-split inbound CalDAV REPORT busy blocks)
 * - POST /api/integrations/calendar-sync/probe           (real CalDAV PROPFIND connectivity check)
 * - GET  /api/schedule/caldav/feed/:token                (public signed Zero-PHI RFC 5545 .ics feed)
 */

import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { buildWebcalUrl } from "@dental/shared";
import { validateExternalHttpUrl } from "../../ai/c1c4/ssrfEgressGuard.js";
import {
	definePublicRoute,
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { resolveSafePublicOrigin } from "../../lib/publicOrigin.js";
import {
	CaldavGatewayError,
	type CalendarSyncServiceDeps,
	createSignedCalendarFeedToken,
	generateDoctorZeroPhiFeedInTx,
	loadDoctorCaldavContextInTx,
	probeDoctorCaldavHealth,
	rotateDoctorCalendarFeedTokenInTx,
	saveDoctorCaldavConfigInTx,
	syncDoctorCaldavInbound,
	syncDoctorCaldavOutbound,
	verifySignedCalendarFeedToken,
} from "../../services/calendar/index.js";
import { maskIntegrationSecret } from "./integrationAuthHealth.js";

const CALENDAR_AUTH_OPTIONS = {
	requireStaffToken: true,
	// n8n-нода Dente шлёт Bearer dnt_live_... на push/pull: доступ по скоупу
	// ключа (schedule:write), а не по персональной роли.
	allowOpenApiKey: true,
} as const;

const doctorQuerySchema = z
	.object({
		doctorUserId: z.string().uuid().optional(),
	})
	.strict();

const saveCaldavConfigBodySchema = z
	.object({
		doctorUserId: z.string().uuid().optional(),
		provider: z.enum([
			"google_caldav",
			"apple_icloud",
			"yandex_caldav",
			"generic_caldav",
		]),
		calendarUrl: z.string().trim().url().max(1000),
		username: z.string().trim().max(240).optional(),
		passwordOrToken: z.string().trim().min(1).max(2048).optional(),
		tokenExpiresAt: z.string().datetime({ offset: true }).nullable().optional(),
		zeroPhiMode: z.boolean().default(true),
		syncEnabled: z.boolean().default(true),
	})
	.strict();

const syncTriggerBodySchema = z
	.object({
		doctorUserId: z.string().uuid().optional(),
	})
	.strict()
	.optional();

const feedTokenParamsSchema = z
	.object({
		token: z.string().trim().min(10).max(2048),
	})
	.strict();

function buildSafeWebcalUrl(
	request: FastifyRequest,
	feedPath: string,
): string | null {
	const safeOrigin = resolveSafePublicOrigin(request, {
		allowLocalhostFallback: false,
	});
	if (!safeOrigin) return null;
	const webcal = buildWebcalUrl(feedPath, safeOrigin);
	return webcal || null;
}

function resolveTargetDoctorId(
	requestedDoctorId: string | undefined,
	principalUserId: string | null,
	principalRole: string,
): { readonly ok: true; readonly doctorUserId: string } | { readonly ok: false; readonly message: string } {
	const actorId = principalUserId ?? "";
	const target = requestedDoctorId ?? actorId;
	if (!target) {
		return { ok: false, message: "Не указан идентификатор врача." };
	}
	if (requestedDoctorId && requestedDoctorId !== actorId) {
		const isPrivileged =
			principalRole === "owner" ||
			principalRole === "admin" ||
			principalRole === "administrator" ||
			principalRole === "head_doctor" ||
			// Scoped-ключ Open API (dnt_live_) не имеет персональной сессии:
			// его допуск на календари клиники уже проверен по скоупу
			// schedule:write на периметре, API-ключ управляет календарями
			// организации программно (n8n).
			principalRole === "api_key";
		if (!isPrivileged) {
			return {
				ok: false,
				message: "Недостаточно прав для управления календарём другого врача.",
			};
		}
	}
	return { ok: true, doctorUserId: target };
}

export async function registerCalendarSyncRoutes(
	app: FastifyInstance,
	deps: CalendarSyncServiceDeps = {},
): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/integrations/calendar-sync/config",
		permission: "schedule.read",
		authOptions: CALENDAR_AUTH_OPTIONS,
		querySchema: doctorQuerySchema,
		handler: async ({ tx, organizationId, principal, query, reply }) => {
			const target = resolveTargetDoctorId(
				query.doctorUserId,
				principal.userId,
				principal.role,
			);
			if (!target.ok) {
				return reply.code(403).send({ error: "Forbidden", message: target.message });
			}
			const loaded = await loadDoctorCaldavContextInTx(
				tx,
				organizationId,
				target.doctorUserId,
			);
			return {
				doctorUserId: target.doctorUserId,
				clinicTimezone: loaded.clinicTimezone,
				hasCredential: Boolean(loaded.credential),
				credentialMasked: maskIntegrationSecret(loaded.credential),
				connectionStatus: loaded.config.connectionStatus,
				needsReauth: loaded.config.needsReauth,
				tokenExpiresAt: loaded.config.tokenExpiresAt ?? null,
				statusMessageRu: loaded.config.statusMessageRu,
				config: loaded.config,
			};
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/integrations/calendar-sync/config",
		permission: { anyOf: ["schedule.write", "settings.write"] },
		authOptions: CALENDAR_AUTH_OPTIONS,
		bodySchema: saveCaldavConfigBodySchema,
		handler: async ({
			organizationId,
			principal,
			body,
			runWriteTx,
			reply,
		}) => {
			const target = resolveTargetDoctorId(
				body.doctorUserId,
				principal.userId,
				principal.role,
			);
			if (!target.ok) {
				return reply.code(403).send({ error: "Forbidden", message: target.message });
			}

			const urlCheck = await validateExternalHttpUrl(body.calendarUrl, {
				allowTestLoopback: deps.transport?.allowTestLoopback === true,
				explicitAllowedHosts: deps.transport?.explicitAllowedHosts,
			});
			if (!urlCheck.valid) {
				return reply.code(403).send({
					error: "CALDAV_SSRF_BLOCKED",
					message:
						urlCheck.error ??
						"Адрес CalDAV-сервера заблокирован политикой сетевой безопасности.",
				});
			}

			const config = await runWriteTx((tx) =>
				saveDoctorCaldavConfigInTx(tx, {
					organizationId,
					doctorUserId: target.doctorUserId,
					actorUserId: principal.userId ?? target.doctorUserId,
					provider: body.provider,
					calendarUrl: body.calendarUrl,
					username: body.username,
					passwordOrToken: body.passwordOrToken,
					tokenExpiresAt: body.tokenExpiresAt,
					zeroPhiMode: body.zeroPhiMode,
					syncEnabled: body.syncEnabled,
				}),
			);

			return {
				success: true,
				doctorUserId: target.doctorUserId,
				config,
			};
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/integrations/calendar-sync/feed-url",
		permission: "schedule.read",
		authOptions: CALENDAR_AUTH_OPTIONS,
		querySchema: doctorQuerySchema,
		handler: async ({ tx, organizationId, principal, query, request, reply }) => {
			const target = resolveTargetDoctorId(
				query.doctorUserId,
				principal.userId,
				principal.role,
			);
			if (!target.ok) {
				return reply.code(403).send({ error: "Forbidden", message: target.message });
			}
			const loaded = await loadDoctorCaldavContextInTx(
				tx,
				organizationId,
				target.doctorUserId,
			);
			const token = createSignedCalendarFeedToken({
				doctorId: target.doctorUserId,
				organizationId,
				tokenVersion: loaded.config.tokenVersion,
				zeroPhiMode: loaded.config.zeroPhiMode,
			});
			const feedPath = `/api/schedule/caldav/feed/${token}.ics`;
			const webcalUrl = buildSafeWebcalUrl(request, feedPath);
			return {
				doctorUserId: target.doctorUserId,
				zeroPhiMode: loaded.config.zeroPhiMode,
				clinicTimezone: loaded.clinicTimezone,
				tokenVersion: loaded.config.tokenVersion,
				feedUrl: feedPath,
				webcalUrl,
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/integrations/calendar-sync/feed-url/rotate",
		permission: { anyOf: ["schedule.write", "settings.write", "schedule.read"] },
		authOptions: CALENDAR_AUTH_OPTIONS,
		idempotency: "optional_header",
		bodySchema: syncTriggerBodySchema,
		handler: async ({ tx, organizationId, principal, body, request, reply }) => {
			const target = resolveTargetDoctorId(
				body?.doctorUserId,
				principal.userId,
				principal.role,
			);
			if (!target.ok) {
				return reply.code(403).send({ error: "Forbidden", message: target.message });
			}
			const rotated = await rotateDoctorCalendarFeedTokenInTx(
				tx,
				organizationId,
				target.doctorUserId,
				principal.userId ?? target.doctorUserId,
			);
			const feedPath = `/api/schedule/caldav/feed/${rotated.token}.ics`;
			const webcalUrl = buildSafeWebcalUrl(request, feedPath);
			return {
				success: true,
				doctorUserId: target.doctorUserId,
				tokenVersion: rotated.tokenVersion,
				feedUrl: feedPath,
				webcalUrl,
			};
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/integrations/calendar-sync/push",
		permission: { anyOf: ["schedule.write", "settings.write"] },
		authOptions: CALENDAR_AUTH_OPTIONS,
		bodySchema: syncTriggerBodySchema,
		handler: async ({ organizationId, principal, body, reply }) => {
			const target = resolveTargetDoctorId(
				body?.doctorUserId,
				principal.userId,
				principal.role,
			);
			if (!target.ok) {
				return reply.code(403).send({ error: "Forbidden", message: target.message });
			}
			try {
				const result = await syncDoctorCaldavOutbound(
					{
						runReadTx: (fn) => withTenantReadCtx(organizationId, fn),
						runWriteTx: (fn) => withTenantWriteCtx(organizationId, fn),
					},
					{
						organizationId,
						doctorUserId: target.doctorUserId,
						actorUserId: principal.userId ?? target.doctorUserId,
					},
					deps,
				);
				return { success: true, ...result };
			} catch (err: unknown) {
				if (err instanceof CaldavGatewayError) {
					return reply.code(err.statusCode).send({
						error: err.code,
						needsReauth: err.code === "CALDAV_AUTH_FAILED",
						status:
							err.code === "CALDAV_AUTH_FAILED"
								? "reauth_required"
								: err.code === "CALDAV_TIMEOUT"
									? "network_error"
									: "error",
						retryable:
							err.code !== "CALDAV_SECRET_DECRYPT_FAILED" &&
							(err.code === "CALDAV_TIMEOUT" || err.statusCode >= 500),
						message: err.message,
					});
				}
				throw err;
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/integrations/calendar-sync/pull",
		permission: { anyOf: ["schedule.write", "settings.write"] },
		authOptions: CALENDAR_AUTH_OPTIONS,
		bodySchema: syncTriggerBodySchema,
		handler: async ({ organizationId, principal, body, reply }) => {
			const target = resolveTargetDoctorId(
				body?.doctorUserId,
				principal.userId,
				principal.role,
			);
			if (!target.ok) {
				return reply.code(403).send({ error: "Forbidden", message: target.message });
			}
			try {
				const result = await syncDoctorCaldavInbound(
					{
						runReadTx: (fn) => withTenantReadCtx(organizationId, fn),
						runWriteTx: (fn) => withTenantWriteCtx(organizationId, fn),
					},
					{
						organizationId,
						doctorUserId: target.doctorUserId,
						actorUserId: principal.userId ?? target.doctorUserId,
					},
					deps,
				);
				return { success: true, ...result };
			} catch (err: unknown) {
				if (err instanceof CaldavGatewayError) {
					return reply.code(err.statusCode).send({
						error: err.code,
						needsReauth: err.code === "CALDAV_AUTH_FAILED",
						status:
							err.code === "CALDAV_AUTH_FAILED"
								? "reauth_required"
								: err.code === "CALDAV_TIMEOUT"
									? "network_error"
									: "error",
						retryable:
							err.code !== "CALDAV_SECRET_DECRYPT_FAILED" &&
							(err.code === "CALDAV_TIMEOUT" || err.statusCode >= 500),
						message: err.message,
					});
				}
				throw err;
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/integrations/calendar-sync/probe",
		permission: { anyOf: ["schedule.read", "settings.write"] },
		authOptions: CALENDAR_AUTH_OPTIONS,
		bodySchema: syncTriggerBodySchema,
		handler: async ({ organizationId, principal, body, reply }) => {
			const target = resolveTargetDoctorId(
				body?.doctorUserId,
				principal.userId,
				principal.role,
			);
			if (!target.ok) {
				return reply.code(403).send({ error: "Forbidden", message: target.message });
			}
			return probeDoctorCaldavHealth(
				{
					runReadTx: (fn) => withTenantReadCtx(organizationId, fn),
					runWriteTx: (fn) => withTenantWriteCtx(organizationId, fn),
				},
				organizationId,
				target.doctorUserId,
				deps,
			);
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/schedule/caldav/feed/:token",
		reason: "Публичный HMAC-подписанный Zero-PHI iCalendar (.ics) фид врача",
		paramsSchema: feedTokenParamsSchema,
		handler: async ({ params, reply }) => {
			const verified = verifySignedCalendarFeedToken(params.token);
			if (!verified) {
				return reply.code(401).send({
					error: "InvalidCalendarFeedToken",
					message: "Недействительная или просроченная ссылка подписки календаря.",
				});
			}

			const out = await withTenantReadCtx(verified.organizationId, async (tx) => {
				const ctx = await loadDoctorCaldavContextInTx(
					tx,
					verified.organizationId,
					verified.doctorId,
				);
				if (verified.v < ctx.config.tokenVersion) {
					return null;
				}
				return generateDoctorZeroPhiFeedInTx(tx, {
					organizationId: verified.organizationId,
					doctorUserId: verified.doctorId,
				});
			});

			if (!out) {
				return reply.code(401).send({
					error: "RevokedCalendarFeedToken",
					message: "Ссылка подписки была отозвана после ротации токена.",
				});
			}

			return reply
				.code(200)
				.header("Content-Type", "text/calendar; charset=utf-8")
				.header(
					"Content-Disposition",
					`inline; filename="dente-schedule-${verified.doctorId}.ics"`,
				)
				.header(
					"Cache-Control",
					"no-cache, no-store, max-age=0, must-revalidate",
				)
				.send(out.ics);
		},
	});
}
