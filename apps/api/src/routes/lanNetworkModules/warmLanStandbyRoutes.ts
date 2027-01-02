import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
	warmStandbyHeartbeatRequestSchema,
	warmStandbyPromoteRequestSchema,
	warmStandbyRegisterRequestSchema,
} from "@dental/shared";
import type { TenantDb } from "../../db/client.js";
import {
	defineTenantQuery,
	defineWebhookRoute,
} from "../../core/routeFactories.js";
import { extractIdempotencyKey } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import {
	hasStandbyHmacHeaders,
	resolveStandbyOrganizationId,
	verifyStandbyHmacRequest,
} from "../../security/standbyHmacAuth.js";
import {
	executeIdempotentMutationTx,
	requireVerifiedPrincipal,
} from "../../security/unifiedAuthPerimeter.js";
import { createWebhookRawBodyPreParsingHook } from "../../security/webhookAuth.js";
import {
	getWarmStandbyClusterStatusInTx,
	promoteWarmStandbyInTx,
	recordWarmStandbyHeartbeatInTx,
	registerWarmStandbyNodeInTx,
	WarmStandbyError,
} from "../../services/sync/warmLanStandbyService.js";
import { isSnapshotSigningEnabled } from "../backupSnapshotRoutes.js";
import {
	lanAdminWriteAuthOptions,
	lanAuthOptions,
	lanReadPermission,
	lanWritePermission,
} from "./lanPairingStoreAndRoutes.js";

const MAX_STANDBY_BODY_BYTES = 64 * 1024;

async function handleWarmStandbyError(err: unknown, reply: FastifyReply): Promise<boolean> {
	if (err instanceof WarmStandbyError) {
		await reply.status(err.statusCode).send({
			ok: false,
			error: err.code,
			message: err.message,
		});
		return true;
	}
	return false;
}

type StandbyDualAuthContext =
	| {
			readonly mode: "hmac";
			readonly organizationId: string;
			readonly actorUserId: null;
			readonly hmacNodeId: string;
	  }
	| {
			readonly mode: "staff";
			readonly organizationId: string;
			readonly actorUserId: string | null;
			readonly hmacNodeId: null;
	  };

async function authenticateStandbyMutation(params: {
	readonly request: FastifyRequest;
	readonly reply: FastifyReply;
	readonly staffAuthOptions: typeof lanAdminWriteAuthOptions | typeof lanAuthOptions;
}): Promise<StandbyDualAuthContext | null> {
	const { request, reply, staffAuthOptions } = params;
	if (hasStandbyHmacHeaders(request)) {
		const hmacRes = verifyStandbyHmacRequest(request);
		if (!hmacRes.ok) {
			await reply.code(hmacRes.statusCode).send({
				ok: false,
				error: hmacRes.code,
				message: hmacRes.message,
			});
			return null;
		}
		const organizationId = await resolveStandbyOrganizationId(request, reply);
		if (!organizationId) return null;
		return {
			mode: "hmac",
			organizationId,
			actorUserId: null,
			hmacNodeId: hmacRes.nodeId,
		};
	}

	const principal = await requireVerifiedPrincipal(
		request,
		reply,
		lanWritePermission,
		staffAuthOptions,
	);
	if (!principal) return null;
	return {
		mode: "staff",
		organizationId: principal.organizationId,
		actorUserId: principal.userId ?? null,
		hmacNodeId: null,
	};
}

async function runStandbyMutationTx<TResult>(params: {
	readonly request: FastifyRequest;
	readonly reply: FastifyReply;
	readonly authCtx: StandbyDualAuthContext;
	readonly requireIdempotencyHeaderForStaff: boolean;
	readonly runTenantWriteTx: <T>(
		organizationId: string,
		fn: (tx: TenantDb) => Promise<T>,
	) => Promise<T>;
	readonly execute: (tx: TenantDb) => Promise<TResult>;
}): Promise<TResult | undefined> {
	const { request, reply, authCtx, requireIdempotencyHeaderForStaff, runTenantWriteTx, execute } =
		params;
	try {
		if (authCtx.mode === "hmac") {
			const hasIdemHeader = Boolean(extractIdempotencyKey(request));
			if (hasIdemHeader) {
				return await executeIdempotentMutationTx({
					request,
					reply,
					organizationId: authCtx.organizationId,
					requireHeader: false,
					execute: (tx) => execute(tx),
				});
			}
			return await runTenantWriteTx(authCtx.organizationId, execute);
		}
		return await executeIdempotentMutationTx({
			request,
			reply,
			organizationId: authCtx.organizationId,
			requireHeader: requireIdempotencyHeaderForStaff,
			execute: (tx) => execute(tx),
		});
	} catch (err) {
		if (await handleWarmStandbyError(err, reply)) {
			return undefined;
		}
		throw err;
	}
}

/**
 * Registers HYB-04 Warm LAN Standby cluster monitoring, heartbeat, and fenced failover routes.
 * Supports both UI/operator `staffToken` (`settings.write`) and machine HMAC-SHA256 auth
 * (`security/standbyHmacAuth.ts`) for autonomous standby operations.
 */
export async function registerWarmLanStandbyRoutes(app: FastifyInstance): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/network/lan-standby/status",
		permission: lanReadPermission,
		authOptions: lanAuthOptions,
		handler: async ({ tx, principal, organizationId }) => {
			const status = await getWarmStandbyClusterStatusInTx(tx, organizationId);
			const snapshotSigningEnabled = isSnapshotSigningEnabled();
			if (principal.authMode === "clinic_token") {
				return {
					ok: true,
					status: {
						organizationId: status.organizationId,
						fencingEpoch: status.fencingEpoch,
						heartbeatTimeoutSeconds: status.heartbeatTimeoutSeconds,
						currentChangeLogHeadSeq: status.currentChangeLogHeadSeq,
						primaryNode: null,
						standbyNodes: [],
						fencedNodes: [],
						healthStatus: status.healthStatus,
						canPromote: false,
						promoteBlockReason: null,
						lastFailover: null,
						evaluatedAt: status.evaluatedAt,
						snapshotSigningEnabled,
					},
				};
			}
			return {
				ok: true,
				status: {
					...status,
					snapshotSigningEnabled,
				},
			};
		},
	});

	await app.register(async (standbyScope) => {
		standbyScope.addHook(
			"preParsing",
			createWebhookRawBodyPreParsingHook(MAX_STANDBY_BODY_BYTES),
		);

		defineWebhookRoute(standbyScope, {
			method: "POST",
			path: "/api/network/lan-standby/register",
			bodyLimit: MAX_STANDBY_BODY_BYTES,
			bodySchema: warmStandbyRegisterRequestSchema,
			idempotencySelfManaged: true,
			handler: async ({ request, reply, body, runTenantWriteTx }) => {
				const authCtx = await authenticateStandbyMutation({
					request,
					reply,
					staffAuthOptions: lanAdminWriteAuthOptions,
				});
				if (!authCtx) return reply;

				if (authCtx.mode === "hmac") {
					if (body.role !== "warm_standby") {
						return reply.code(403).send({
							ok: false,
							error: "STANDBY_HMAC_ROLE_FORBIDDEN",
							message: "Автоматическая регистрация резервного узла разрешена только с ролью warm_standby.",
						});
					}
					if (body.nodeId !== authCtx.hmacNodeId) {
						return reply.code(403).send({
							ok: false,
							error: "STANDBY_NODE_MISMATCH",
							message: "Узел может регистрировать только собственный идентификатор.",
						});
					}
				}

				const result = await runStandbyMutationTx({
					request,
					reply,
					authCtx,
					requireIdempotencyHeaderForStaff: true,
					runTenantWriteTx,
					execute: async (tx) => {
						const reg = await registerWarmStandbyNodeInTx(
							tx,
							authCtx.organizationId,
							body,
							authCtx.actorUserId,
						);
						return { ok: true, ...reg };
					},
				});
				return result;
			},
		});

		defineWebhookRoute(standbyScope, {
			method: "POST",
			path: "/api/network/lan-standby/heartbeat",
			bodyLimit: MAX_STANDBY_BODY_BYTES,
			bodySchema: warmStandbyHeartbeatRequestSchema,
			idempotencySelfManaged: true,
			handler: async ({ request, reply, body, runTenantWriteTx }) => {
				const authCtx = await authenticateStandbyMutation({
					request,
					reply,
					staffAuthOptions: lanAdminWriteAuthOptions,
				});
				if (!authCtx) return reply;

				if (authCtx.mode === "hmac" && body.nodeId !== authCtx.hmacNodeId) {
					return reply.code(403).send({
						ok: false,
						error: "STANDBY_NODE_MISMATCH",
						message: "Heartbeat резервного узла разрешён только для собственного идентификатора.",
					});
				}

				const result = await runStandbyMutationTx({
					request,
					reply,
					authCtx,
					requireIdempotencyHeaderForStaff: false,
					runTenantWriteTx,
					execute: async (tx) => {
						const hb = await recordWarmStandbyHeartbeatInTx(
							tx,
							authCtx.organizationId,
							body,
							authCtx.actorUserId,
						);
						return { ok: true, ...hb };
					},
				});
				return result;
			},
		});

		defineWebhookRoute(standbyScope, {
			method: "POST",
			path: "/api/network/lan-standby/promote",
			bodyLimit: MAX_STANDBY_BODY_BYTES,
			bodySchema: warmStandbyPromoteRequestSchema,
			idempotencySelfManaged: true,
			handler: async ({ request, reply, body, runTenantWriteTx }) => {
				const authCtx = await authenticateStandbyMutation({
					request,
					reply,
					staffAuthOptions: lanAdminWriteAuthOptions,
				});
				if (!authCtx) return reply;

				if (authCtx.mode === "hmac") {
					if (body.forceEmergency) {
						return reply.code(403).send({
							ok: false,
							error: "STANDBY_EMERGENCY_REQUIRES_STAFF",
							message: "Аварийное переключение с forceEmergency требует подтверждения сотрудника.",
						});
					}
					if (body.standbyNodeId !== authCtx.hmacNodeId) {
						return reply.code(403).send({
							ok: false,
							error: "STANDBY_NODE_MISMATCH",
							message: "Резервный узел может переключать на роль главного только сам себя.",
						});
					}
				}

				const result = await runStandbyMutationTx({
					request,
					reply,
					authCtx,
					requireIdempotencyHeaderForStaff: true,
					runTenantWriteTx,
					execute: async (tx) => {
						const promoted = await promoteWarmStandbyInTx(
							tx,
							authCtx.organizationId,
							body,
							authCtx.actorUserId,
						);
						return { ok: true, ...promoted };
					},
				});
				return result;
			},
		});
	});
}
