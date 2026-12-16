/**
 * @file syncAdminRoutes.ts
 * @description Administrative HTTP endpoints for Sync Gateway & Task Queue in DENTE CRM.
 * Covers queue health inspection, dead-letter queue (DLQ) audits, deterministic replay triggers,
 * CRDT entity vector version audits, and stale task crash recovery.
 * S16-F2: класс переименован из SyncAdministrativeHandlers в SyncAdminRoutes —
 * тёзка-класс офлайн-мутаций перенесён в services/sync/syncGateway/syncAdminMutationHandlers/.
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	syncEntityVectors,
	syncIdempotencyRecords,
} from "../../db/schema.js";
import { RouteSyncQueueManager } from "./syncQueueManager.js";
import { syncMutationEntityKindSchema } from "@dental/shared";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const replayJobSchema = z
	.object({
		jobId: z.string().regex(UUID_REGEX, "jobId must be a valid UUID"),
	})
	.strict();

const listDlqQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(200).optional(),
		cursor: z.string().trim().max(120).optional(),
	})
	.strict();

const vectorAuditQuerySchema = z
	.object({
		entityKind: syncMutationEntityKindSchema.optional(),
		entityId: z.string().min(1).optional(),
		limit: z.coerce.number().int().min(1).max(200).optional(),
		cursor: z.string().trim().max(120).optional(),
	})
	.strict();

const recoverStaleSchema = z
	.object({
		staleThresholdMs: z.number().int().min(1000).max(86400000).optional(),
	})
	.strict();

export class SyncAdminRoutes {
	/**
	 * GET /api/sync/admin/queue/stats
	 * Returns comprehensive sync queue telemetry, memory buffer counts, and persistent job status.
	 */
	public static async getQueueStats(
		organizationId: string,
		reply: FastifyReply,
	): Promise<void> {
		const health = await RouteSyncQueueManager.getDetailedSyncQueueHealth(organizationId);
		return reply.code(200).send(health);
	}

	/**
	 * GET /api/sync/admin/dlq
	 * Returns failed / dead-letter queue items and rejected sync records for this organization.
	 */
	public static async getDeadLetterQueue(
		organizationId: string,
		request: FastifyRequest,
		reply: FastifyReply,
	): Promise<void> {
		const orgId = organizationId;

		const queryParsed = listDlqQuerySchema.safeParse(request.query);
		if (!queryParsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Invalid DLQ query parameters",
				issues: queryParsed.error.issues,
			});
		}
		const limit = queryParsed.data.limit ?? 50;
		const cursor = queryParsed.data.cursor;

		const deadLetterJobs = await RouteSyncQueueManager.getDeadLetterSyncJobs({
			organizationId: orgId,
			limit,
			cursor,
		});

		const rejectedCursorCond = buildDescTimestampIdKeysetCondition(
			syncIdempotencyRecords.createdAt,
			syncIdempotencyRecords.id,
			decodeTimestampIdCursor(cursor),
		);
		// Also fetch recent rejected idempotency records for complete audit
		const rejectedRecords = await withTenantReadCtx(orgId, async (tx) => {
			const conditions = [
				eq(syncIdempotencyRecords.organizationId, orgId),
				eq(syncIdempotencyRecords.action, "rejected"),
			];
			if (rejectedCursorCond) conditions.push(rejectedCursorCond);
			return await tx
				.select()
				.from(syncIdempotencyRecords)
				.where(and(...conditions))
				.orderBy(desc(syncIdempotencyRecords.createdAt), desc(syncIdempotencyRecords.id))
				.limit(limit);
		});

		return reply.code(200).send({
			organizationId: orgId,
			deadLetterJobs,
			rejectedIdempotencyRecords: rejectedRecords,
			totalDeadLetterCount: deadLetterJobs.length,
		});
	}

	/**
	 * POST /api/sync/admin/replay
	 * Manually triggers retry of a dead-lettered or failed sync task.
	 */
	public static async replaySyncJob(
		organizationId: string,
		request: FastifyRequest,
		reply: FastifyReply,
	): Promise<void> {
		const orgId = organizationId;

		const parsed = replayJobSchema.safeParse(request.body);
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Invalid replay request: jobId must be a valid UUID",
				issues: parsed.error.issues,
			});
		}

		try {
			const result = await RouteSyncQueueManager.replaySyncJob(
				orgId,
				parsed.data.jobId,
			);
			return reply.code(200).send(result);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			return reply.code(404).send({
				error: "JobNotFoundError",
				message: msg,
			});
		}
	}

	/**
	 * GET /api/sync/admin/vectors
	 * Audits CRDT vector clocks and idempotency logs for clinical and financial entities.
	 */
	public static async getEntityVectorsAudit(
		organizationId: string,
		request: FastifyRequest,
		reply: FastifyReply,
	): Promise<void> {
		const orgId = organizationId;

		const queryParsed = vectorAuditQuerySchema.safeParse(request.query);
		if (!queryParsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Invalid vector audit query parameters",
				issues: queryParsed.error.issues,
			});
		}
		const limit = queryParsed.data.limit ?? 50;
		const cursor = decodeTimestampIdCursor(queryParsed.data.cursor);
		const entityKind = queryParsed.data.entityKind;
		const entityId = queryParsed.data.entityId;

		const vectors = await withTenantReadCtx(orgId, async (tx) => {
			const conditions = [eq(syncEntityVectors.organizationId, orgId)];
			if (entityKind) {
				conditions.push(eq(syncEntityVectors.entityKind, entityKind));
			}
			if (entityId) {
				conditions.push(eq(syncEntityVectors.entityId, entityId));
			}
			const cursorCond = buildDescTimestampIdKeysetCondition(
				syncEntityVectors.updatedAt,
				syncEntityVectors.id,
				cursor,
			);
			if (cursorCond) {
				conditions.push(cursorCond);
			}

			return await tx
				.select()
				.from(syncEntityVectors)
				.where(and(...conditions))
				.orderBy(desc(syncEntityVectors.updatedAt), desc(syncEntityVectors.id))
				.limit(limit);
		});

		return reply.code(200).send({
			organizationId: orgId,
			vectors,
			count: vectors.length,
		});
	}

	/**
	 * POST /api/sync/admin/recover-stale
	 * Forces immediate recovery scan for tasks stuck in 'processing' status.
	 */
	public static async recoverStaleTasks(
		organizationId: string,
		request: FastifyRequest,
		reply: FastifyReply,
	): Promise<void> {
		const orgId = organizationId;

		const parsed = recoverStaleSchema.safeParse(request.body ?? {});
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Invalid recover-stale payload",
				issues: parsed.error.issues,
			});
		}
		const staleThresholdMs = parsed.data.staleThresholdMs;

		const result = await RouteSyncQueueManager.recoverStaleSyncTasks(
			orgId,
			staleThresholdMs,
		);

		return reply.code(200).send({
			organizationId: orgId,
			...result,
			message: `Stale task recovery completed: ${result.recovered} returned to pending, ${result.deadLettered} sent to DLQ.`,
		});
	}
}
