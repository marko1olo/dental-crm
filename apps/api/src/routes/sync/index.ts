import {
	SERVER_TIME_HEADER,
	syncPushBatchRequestSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { verifyClinicBridgeAccess } from "../../security/scopedBridgeAuth.js";
import { OfflineMergeReconcilerService } from "../../services/sync/offlineMergeReconcilerService.js";
import { PgOfflineReconcilerStore } from "../../services/sync/pgOfflineReconcilerStore.js";
import { SyncQueueManager } from "../../services/sync/syncGateway/syncQueueManager.js";
import { SyncSecurityEnforcer } from "../../services/sync/syncGateway/syncSecurityEnforcer.js";
import { SyncStreamTransport } from "../../services/sync/syncGateway/syncStreamTransport.js";
import { SyncGatewayService } from "../../services/sync/syncGatewayService.js";
import { SyncAdminRouteHandlers } from "./syncAdminRouteHandlers.js";

function findCrossTenantPayloadOrgId(
	authenticatedOrgId: string,
	mutations: readonly { readonly payload: Record<string, unknown> }[],
): string | null {
	for (const mut of mutations) {
		const rawOrgId =
			mut.payload &&
			typeof mut.payload === "object" &&
			"organizationId" in mut.payload &&
			mut.payload.organizationId !== undefined &&
			mut.payload.organizationId !== null
				? String(mut.payload.organizationId).trim()
				: undefined;
		if (rawOrgId && !SyncSecurityEnforcer.enforceTenantBoundary(authenticatedOrgId, rawOrgId)) {
			return rawOrgId;
		}
	}
	return null;
}

const syncReconcileMutationSchema = z
	.object({
		mutationId: z.string().min(1).max(128),
		idempotencyKey: z.string().min(1).max(256),
		entityKind: z.enum([
			"patient",
			"visit",
			"visit_diary",
			"odontogram_state",
			"treatment_plan",
			"patient_invoice",
			"payment",
			"refund",
		]),
		entityId: z.string().min(1).max(128),
		action: z.enum(["create", "update", "delete", "upsert"]),
		payload: z.record(z.string(), z.unknown()),
		baseSnapshot: z.record(z.string(), z.unknown()).optional(),
		createdTempId: z.string().min(1).max(128).optional(),
		dependsOnTempIds: z.array(z.string().min(1).max(128)).optional(),
		clientTimestampLabel: z.string().min(1).max(64).optional(),
	})
	.strict();

const syncReconcileBatchRequestSchema = z
	.object({
		mutations: z.array(syncReconcileMutationSchema).min(1).max(200),
	})
	.strict();

const syncPullQuerySchema = z
	.object({
		since: z.string().optional(),
		cursor: z.string().optional(),
		sinceSeq: z.coerce.number().int().nonnegative().optional(),
		limit: z.coerce.number().int().min(1).max(1000).optional(),
	})
	.strict();

// GET /api/sync/pull requires either an active staff session OR a signed branch replication token
// (`tokenScope: "sync_replicate"` / `DENTE_SYNC_REPLICATION_SECRET`). Bare pre-PIN `clinic_token` is denied.
const SYNC_PULL_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
} as const;

const SYNC_REPLICATION_BRIDGE_AUTH_CONFIG = {
	secretEnvVar: "DENTE_SYNC_REPLICATION_SECRET",
	secretHeaderName: "x-dente-sync-replication-secret",
	allowedScopes: ["sync_replicate"],
	allowPairedDeviceClaim: false,
	allowNodeIdClaim: false,
	secretErrorCode: "SyncReplicationSecretRequired",
	secretErrorMessage:
		"Для репликации данных филиала требуется корректный ключ межсерверного шлюза.",
	claimErrorCode: "SyncReplicationAuthRequired",
	claimErrorMessage:
		"Для выгрузки данных синхронизации нужен вход сотрудника или подписанный токен репликации узла.",
} as const;

const SYNC_STAFF_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const SYNC_WRITE_PERMISSION = {
	anyOf: ["clinical.write" as const, "schedule.write" as const, "patients.write" as const],
};

const SYNC_READ_PERMISSION = {
	anyOf: ["clinical.read" as const, "schedule.read" as const, "patients.read" as const],
};

export async function registerSyncRoutes(app: FastifyInstance) {
	/**
	 * Главный шлюз синхронизации офлайн-очереди (Push Batch).
	 * Принимает пачку изменений с клиентскими Idempotency-Key и векторами мутаций.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sync/gateway",
		permission: SYNC_WRITE_PERMISSION,
		authOptions: SYNC_STAFF_AUTH_OPTIONS,
		idempotency: "domain_managed",
		bodyLimit: 16 * 1024 * 1024,
		handler: async ({ tx, principal, organizationId, request, reply }) => {
			const parsed = syncPushBatchRequestSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "SyncBatchValidationError",
					message:
						"Пакет синхронизации не прошел проверку: проверьте структуру очередей, idempotencyKey и payloadHash.",
					issues: parsed.error.issues,
				});
			}

			const spoofedOrgId = findCrossTenantPayloadOrgId(organizationId, parsed.data.mutations);
			if (spoofedOrgId) {
				request.log.warn(
					{ organizationId, spoofedOrgId, path: "/api/sync/gateway" },
					"[SyncRoutes] Blocked cross-tenant BOLA sync push batch",
				);
				return reply.code(403).send({
					error: "TenantBoundaryViolation",
					message: "Доступ запрещён: организация в пакете синхронизации не совпадает с текущей клиникой.",
				});
			}

			const result = await SyncGatewayService.processPushBatch(
				organizationId,
				parsed.data,
				principal?.userId || undefined,
				{ logger: request.log, tx },
			);

			reply.header(SERVER_TIME_HEADER, String(Date.now()));
			return reply.code(200).send(result);
		},
	});

	/**
	 * Детерминированный 3-Way Merge + TempIdChainCoordinator реконсилятор (W21 / MINE-39).
	 * Использует реальный PgOfflineReconcilerStore поверх tenant-транзакции PG18 (FORCE RLS).
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sync/reconcile",
		permission: SYNC_WRITE_PERMISSION,
		authOptions: SYNC_STAFF_AUTH_OPTIONS,
		idempotency: "domain_managed",
		bodyLimit: 16 * 1024 * 1024,
		handler: async ({ tx, principal, organizationId, request, reply }) => {
			const parsed = syncReconcileBatchRequestSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "SyncReconcileValidationError",
					message: "Пакет 3-Way реконсиляции не прошёл валидацию схемы.",
					issues: parsed.error.issues,
				});
			}

			const spoofedOrgId = findCrossTenantPayloadOrgId(organizationId, parsed.data.mutations);
			if (spoofedOrgId) {
				request.log.warn(
					{ organizationId, spoofedOrgId, path: "/api/sync/reconcile" },
					"[SyncRoutes] Blocked cross-tenant BOLA sync reconcile batch",
				);
				return reply.code(403).send({
					error: "TenantBoundaryViolation",
					message: "Доступ запрещён: организация в пакете реконсиляции не совпадает с текущей клиникой.",
				});
			}

			const store = new PgOfflineReconcilerStore(tx, principal?.userId || undefined);
			const reconciler = new OfflineMergeReconcilerService(store, request.log);
			const report = await reconciler.reconcileBatch(organizationId, parsed.data.mutations);

			reply.header(SERVER_TIME_HEADER, String(Date.now()));
			return reply.code(200).send(report);
		},
	});

	/**
	 * Получение серверных изменений для догоняющей синхронизации офлайн-клиента (Pull).
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sync/pull",
		permission: SYNC_READ_PERMISSION,
		authOptions: SYNC_PULL_AUTH_OPTIONS,
		handler: async ({ tx, principal, organizationId, request, reply }) => {
			const bridgeAuth = verifyClinicBridgeAccess(
				request,
				principal,
				SYNC_REPLICATION_BRIDGE_AUTH_CONFIG,
			);
			if (!bridgeAuth.ok) {
				request.log.warn(
					{ organizationId, authMode: principal.authMode, error: bridgeAuth.error },
					"[SyncRoutes] Blocked unauthorized /api/sync/pull with bare clinic token",
				);
				return reply.code(bridgeAuth.statusCode).send({
					error: bridgeAuth.error,
					message: bridgeAuth.message,
				});
			}

			const parsed = syncPullQuerySchema.safeParse(request.query ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса синхронизации.",
					issues: parsed.error.issues,
				});
			}

			const result = await SyncStreamTransport.pullChanges(organizationId, parsed.data.since, {
				limit: parsed.data.limit,
				cursor: parsed.data.cursor,
				sinceSeq: parsed.data.sinceSeq,
				tx,
			});
			reply.header(SERVER_TIME_HEADER, String(result.serverTimeMs ?? Date.now()));
			return reply.code(200).send(result);
		},
	});

	/**
	 * Административные маршруты управления очередью синхронизации и аудита коллизий.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sync/admin/queue/stats",
		permission: "settings.read",
		authOptions: SYNC_STAFF_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, reply }) =>
			SyncAdminRouteHandlers.getQueueStats(organizationId, reply, tx),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sync/admin/dlq",
		permission: "settings.read",
		authOptions: SYNC_STAFF_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, request, reply }) =>
			SyncAdminRouteHandlers.getDeadLetterQueue(organizationId, request, reply, tx),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sync/admin/replay",
		permission: "settings.write",
		authOptions: SYNC_STAFF_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) =>
			SyncAdminRouteHandlers.replaySyncJob(organizationId, request, reply, tx),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sync/admin/vectors",
		permission: "settings.read",
		authOptions: SYNC_STAFF_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, request, reply }) =>
			SyncAdminRouteHandlers.getEntityVectorsAudit(organizationId, request, reply, tx),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sync/admin/recover-stale",
		permission: "settings.write",
		authOptions: SYNC_STAFF_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) =>
			SyncAdminRouteHandlers.recoverStaleTasks(organizationId, request, reply, tx),
	});
}

export { SyncAdminRouteHandlers } from "./syncAdminRouteHandlers.js";
export { SyncQueueManager };
export default registerSyncRoutes;
