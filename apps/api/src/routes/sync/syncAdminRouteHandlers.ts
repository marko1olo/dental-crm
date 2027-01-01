/**
 * @file syncAdminRouteHandlers.ts
 * @description Administrative HTTP route handlers for Sync Gateway & Task Queue in DENTE CRM.
 * Covers queue health inspection, dead-letter queue (DLQ) audits, deterministic replay triggers,
 * CRDT entity vector version audits, and stale task crash recovery.
 *
 * Strictly reuses caller-provided tenant transaction (`tx: TenantDb`) from `routeFactories`
 * to prevent nested `pg.Pool` checkout deadlocks under `LOW_SPEC` (`max: 5`).
 */

import { isValidUuid, syncMutationEntityKindSchema } from "@dental/shared";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import type { TenantDb } from "../../db/rls.js";
import {
	syncEntityVectors,
	syncIdempotencyRecords,
	systemBackgroundJobs,
} from "../../db/schema.js";
import { SYNC_QUEUE_NAME, SyncQueueManager } from "../../services/sync/syncGateway/syncQueueManager.js";

function isStrictPgUuid(value: string): boolean {
	return value.trim() === value && isValidUuid(value);
}

const replayJobSchema = z
	.object({
		jobId: z.string().refine(isStrictPgUuid, "jobId must be a valid UUID"),
	})
	.strict();

const listDlqQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(200).optional(),
		cursor: z.string().trim().max(120).optional(),
		action: z.enum(["rejected", "quarantined", "all"]).optional(),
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

export class SyncAdminRouteHandlers {
	/**
	 * GET /api/sync/admin/queue/stats
	 * Returns comprehensive sync queue telemetry, memory buffer counts, and persistent job status.
	 */
	public static async getQueueStats(
		organizationId: string,
		reply: FastifyReply,
		tx: TenantDb,
	): Promise<void> {
		const health = await SyncQueueManager.getDetailedSyncQueueHealth(organizationId, tx);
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
		tx: TenantDb,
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
		const actionFilter = queryParsed.data.action ?? "all";

		const deadLetterJobs = await SyncQueueManager.getDeadLetterSyncJobs({
			organizationId: orgId,
			limit,
			cursor,
			tx,
		});

		const rejectedCursorCond = buildDescTimestampIdKeysetCondition(
			syncIdempotencyRecords.createdAt,
			syncIdempotencyRecords.id,
			decodeTimestampIdCursor(cursor),
		);
		const actionCondition =
			actionFilter === "all"
				? inArray(syncIdempotencyRecords.action, ["rejected", "quarantined"])
				: eq(syncIdempotencyRecords.action, actionFilter);
		const conditions = [
			eq(syncIdempotencyRecords.organizationId, orgId),
			actionCondition,
		];
		if (rejectedCursorCond) conditions.push(rejectedCursorCond);

		const rejectedRecords = await tx
			.select()
			.from(syncIdempotencyRecords)
			.where(and(...conditions))
			.orderBy(desc(syncIdempotencyRecords.createdAt), desc(syncIdempotencyRecords.id))
			.limit(limit);
		const quarantinedRecords = rejectedRecords.filter(
			(row) => row.action === "quarantined",
		);

		const [deadLetterCountRow] = await tx
			.select({ count: sql<number>`count(*)::int` })
			.from(systemBackgroundJobs)
			.where(
				and(
					eq(systemBackgroundJobs.organizationId, orgId),
					eq(systemBackgroundJobs.queueName, SYNC_QUEUE_NAME),
					eq(systemBackgroundJobs.status, "dead_letter"),
				),
			);

		let quarantinedCount = 0;
		if (actionFilter !== "rejected") {
			const [quarantinedCountRow] = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(syncIdempotencyRecords)
				.where(
					and(
						eq(syncIdempotencyRecords.organizationId, orgId),
						eq(syncIdempotencyRecords.action, "quarantined"),
					),
				);
			quarantinedCount = Number(quarantinedCountRow?.count ?? 0);
		}

		return reply.code(200).send({
			organizationId: orgId,
			deadLetterJobs,
			rejectedIdempotencyRecords: rejectedRecords,
			quarantinedIdempotencyRecords: quarantinedRecords,
			quarantinedCount,
			totalDeadLetterCount: Number(deadLetterCountRow?.count ?? 0),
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
		tx: TenantDb,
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
			const result = await SyncQueueManager.replaySyncJob(
				orgId,
				parsed.data.jobId,
				tx,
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
		tx: TenantDb,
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

		const vectors = await tx
			.select()
			.from(syncEntityVectors)
			.where(and(...conditions))
			.orderBy(desc(syncEntityVectors.updatedAt), desc(syncEntityVectors.id))
			.limit(limit);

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
		tx: TenantDb,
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

		const result = await SyncQueueManager.recoverStaleSyncTasks(
			orgId,
			staleThresholdMs,
			tx,
		);

		return reply.code(200).send({
			organizationId: orgId,
			...result,
			message: `Stale task recovery completed: ${result.recovered} returned to pending, ${result.deadLettered} sent to DLQ.`,
		});
	}
}
