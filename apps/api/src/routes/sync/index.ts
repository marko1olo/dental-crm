import {
	SERVER_TIME_HEADER,
	syncPushBatchRequestSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { OfflineMergeReconcilerService } from "../../services/sync/offlineMergeReconcilerService.js";
import { PgOfflineReconcilerStore } from "../../services/sync/pgOfflineReconcilerStore.js";
import { SyncStreamTransport } from "../../services/sync/syncGateway/syncStreamTransport.js";
import { SyncGatewayService } from "../../services/sync/syncGatewayService.js";
import { SyncAdministrativeHandlers } from "./syncAdministrativeHandlers.js";
import { RouteSyncQueueManager } from "./syncQueueManager.js";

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

const SYNC_AUTH_OPTIONS = {
	allowAdminSecretBypass: true,
	allowClinicTokenWithoutStaff: true,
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
		authOptions: SYNC_AUTH_OPTIONS,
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
	 * Альтернативный алиас для push синхронизации (/api/sync/push).
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sync/push",
		permission: SYNC_WRITE_PERMISSION,
		authOptions: SYNC_AUTH_OPTIONS,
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
		authOptions: SYNC_AUTH_OPTIONS,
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
		authOptions: SYNC_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) => {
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
			});
			reply.header(SERVER_TIME_HEADER, String(result.serverTimeMs ?? Date.now()));
			return reply.code(200).send(result);
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/sync/pull",
		permission: SYNC_READ_PERMISSION,
		authOptions: SYNC_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) => {
			const parsed = syncPullQuerySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректное тело запроса синхронизации.",
					issues: parsed.error.issues,
				});
			}
			const result = await SyncStreamTransport.pullChanges(organizationId, parsed.data.since, {
				limit: parsed.data.limit,
				cursor: parsed.data.cursor,
				sinceSeq: parsed.data.sinceSeq,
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
		authOptions: SYNC_AUTH_OPTIONS,
		handler: async ({ organizationId, reply }) =>
			SyncAdministrativeHandlers.getQueueStats(organizationId, reply),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sync/admin/dlq",
		permission: "settings.read",
		authOptions: SYNC_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) =>
			SyncAdministrativeHandlers.getDeadLetterQueue(organizationId, request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sync/admin/replay",
		permission: "settings.write",
		authOptions: SYNC_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ organizationId, request, reply }) =>
			SyncAdministrativeHandlers.replaySyncJob(organizationId, request, reply),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/sync/admin/vectors",
		permission: "settings.read",
		authOptions: SYNC_AUTH_OPTIONS,
		handler: async ({ organizationId, request, reply }) =>
			SyncAdministrativeHandlers.getEntityVectorsAudit(organizationId, request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/sync/admin/recover-stale",
		permission: "settings.write",
		authOptions: SYNC_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ organizationId, request, reply }) =>
			SyncAdministrativeHandlers.recoverStaleTasks(organizationId, request, reply),
	});
}

export { SyncAdministrativeHandlers } from "./syncAdministrativeHandlers.js";
export { RouteSyncQueueManager } from "./syncQueueManager.js";
export default registerSyncRoutes;
