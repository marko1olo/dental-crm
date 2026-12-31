/**
 * idempotencyStorageEngine.ts — Bounded In-Memory & Single-TX PostgreSQL Storage Engine (Layer 2).
 */

import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { safeJsonStringify } from "../../core/safeJson.js";
import type { TenantDb } from "../../db/client.js";
import {
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../../db/rls.js";
import { withCrossTenantInfra } from "../../security/publicTokenResolver.js";
import { idempotencyKeys } from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import type { IdempotencyContext, InMemoryRecord } from "./idempotencyTypes.js";

const logger = createApiLogger("idempotencyStorageEngine");

/** 60-second threshold for zombie in-flight locks (Crash Recovery) */
export const STALE_LOCK_THRESHOLD_MS = 60_000;
/** 24-hour TTL for completed in-memory and DB idempotency records */
export const IN_MEMORY_COMPLETED_TTL_MS = 24 * 60 * 60 * 1000;
export const IDEMPOTENCY_DB_TTL_MS = 24 * 60 * 60 * 1000;
/** Bounded LRU capacity to prevent unbounded memory growth */
export const MAX_IN_MEMORY_CACHE_SIZE = 10_000;
/** Maximum batch size for periodic DB TTL eviction */
export const IDEMPOTENCY_PURGE_MAX_BATCH_SIZE = 1_000;
/** Default periodic cleanup cadence in production server processes */
export const IDEMPOTENCY_PURGE_INTERVAL_MS = 15 * 60 * 1000;

export function isLockStale(
	lockedAt: Date | string | number | null | undefined,
): boolean {
	if (!lockedAt) return false;
	const lockTime = new Date(lockedAt).getTime();
	if (Number.isNaN(lockTime)) return false;
	return Date.now() - lockTime > STALE_LOCK_THRESHOLD_MS;
}

export function shouldEvictIdempotencyStatus(statusCode: number): boolean {
	return (
		statusCode >= 500 ||
		statusCode === 400 ||
		statusCode === 401 ||
		statusCode === 403 ||
		statusCode === 404 ||
		statusCode === 408 ||
		statusCode === 409 ||
		statusCode === 422 ||
		statusCode === 429
	);
}

// Bounded TTL + LRU cache for intra-process fast-path deduplication
const inMemoryIdempotencyCache = new BoundedTtlMap<string, InMemoryRecord>({
	maxEntries: MAX_IN_MEMORY_CACHE_SIZE,
	ttlMs: IN_MEMORY_COMPLETED_TTL_MS,
	touchOnGet: true,
});

export function buildIdempotencyMemKey(
	memScope: string,
	idempotencyKey: string,
): string {
	return `${memScope}:${idempotencyKey}`;
}

export function clearInMemoryIdempotencyCache(): void {
	inMemoryIdempotencyCache.clear();
}

export function getInMemoryIdempotencyCacheSize(): number {
	return inMemoryIdempotencyCache.size;
}

export function getInMemoryIdempotencyRecord(
	memKey: string,
): InMemoryRecord | undefined {
	const existing = inMemoryIdempotencyCache.get(memKey);
	if (!existing) return undefined;

	const ageMs = Date.now() - existing.createdAt;
	if (
		(existing.action === "completed" && ageMs > IN_MEMORY_COMPLETED_TTL_MS) ||
		(existing.action === "in_flight" && ageMs > STALE_LOCK_THRESHOLD_MS)
	) {
		inMemoryIdempotencyCache.delete(memKey);
		return undefined;
	}

	return existing;
}

export function setInMemoryIdempotencyRecord(
	memKey: string,
	record: InMemoryRecord,
): void {
	const ttlMs =
		record.action === "in_flight"
			? STALE_LOCK_THRESHOLD_MS
			: IN_MEMORY_COMPLETED_TTL_MS;
	inMemoryIdempotencyCache.set(memKey, record, ttlMs);
}

export function deleteInMemoryIdempotencyRecord(memKey: string): void {
	inMemoryIdempotencyCache.delete(memKey);
}

/**
 * Deletes an in-memory entry only when it still matches our temporary in_flight marker,
 * preventing a 409 collision/conflict or rollback from wiping another request's valid cache entry.
 */
export function deleteInMemoryIdempotencyRecordIfMatch(
	memKey: string,
	expected: { readonly payloadHash: string; readonly createdAt: number },
): void {
	const existing = inMemoryIdempotencyCache.get(memKey);
	if (
		existing &&
		existing.action === "in_flight" &&
		existing.payloadHash === expected.payloadHash &&
		existing.createdAt === expected.createdAt
	) {
		inMemoryIdempotencyCache.delete(memKey);
	}
}

export interface DatabaseLookupResult {
	existingIdemKey?: typeof idempotencyKeys.$inferSelect | undefined;
}

/**
 * Queries idempotency_keys under tenant RLS.
 */
export async function queryDatabaseIdempotencyRecord(
	tenantId: string,
	idempotencyKey: string,
): Promise<DatabaseLookupResult> {
	let existingIdemKey: typeof idempotencyKeys.$inferSelect | undefined;

	await withTenantReadCtx(tenantId, async (tx) => {
		const [foundKey] = await tx
			.select()
			.from(idempotencyKeys)
			.where(
				and(
					eq(idempotencyKeys.clinicId, tenantId),
					eq(idempotencyKeys.key, idempotencyKey),
				),
			)
			.limit(1);
		existingIdemKey = foundKey;
	});

	return { existingIdemKey };
}

export type SingleTxAcquireResult =
	| { readonly kind: "acquired" }
	| { readonly kind: "conflict"; readonly reason: "collision" | "in_flight" }
	| {
			readonly kind: "replay";
			readonly statusCode: number;
			readonly responseBody: unknown;
	  };

/**
 * Acquires an in-flight lock or resolves an existing replay/conflict strictly inside
 * an already-opened tenant write transaction (single ACID transaction path).
 */
export async function acquireIdempotencyLockInTx(params: {
	readonly tx: TenantDb;
	readonly organizationId: string;
	readonly idempotencyKey: string;
	readonly payloadHash: string;
}): Promise<SingleTxAcquireResult> {
	const { tx, organizationId, idempotencyKey, payloadHash } = params;

	const inserted = await tx
		.insert(idempotencyKeys)
		.values({
			clinicId: organizationId,
			key: idempotencyKey,
			status: "in_flight",
			payloadHash,
			responseCode: 0,
			responseBody: null,
			lockedAt: new Date(),
		})
		.onConflictDoNothing({
			target: [idempotencyKeys.clinicId, idempotencyKeys.key],
		})
		.returning({ id: idempotencyKeys.id });

	if (inserted.length > 0) {
		return { kind: "acquired" };
	}

	const [existing] = await tx
		.select()
		.from(idempotencyKeys)
		.where(
			and(
				eq(idempotencyKeys.clinicId, organizationId),
				eq(idempotencyKeys.key, idempotencyKey),
			),
		)
		.for("update")
		.limit(1);

	if (!existing) {
		const retried = await tx
			.insert(idempotencyKeys)
			.values({
				clinicId: organizationId,
				key: idempotencyKey,
				status: "in_flight",
				payloadHash,
				responseCode: 0,
				responseBody: null,
				lockedAt: new Date(),
			})
			.onConflictDoNothing({
				target: [idempotencyKeys.clinicId, idempotencyKeys.key],
			})
			.returning({ id: idempotencyKeys.id });
		if (retried.length > 0) {
			return { kind: "acquired" };
		}
		return { kind: "conflict", reason: "in_flight" };
	}

	if (existing.payloadHash && existing.payloadHash !== payloadHash) {
		return { kind: "conflict", reason: "collision" };
	}

	if (existing.status === "in_flight") {
		if (isLockStale(existing.lockedAt)) {
			const reclaimed = await reclaimStaleLockInTx(
				tx,
				organizationId,
				idempotencyKey,
				payloadHash,
			);
			if (reclaimed) {
				return { kind: "acquired" };
			}
			const [rechecked] = await tx
				.select()
				.from(idempotencyKeys)
				.where(
					and(
						eq(idempotencyKeys.clinicId, organizationId),
						eq(idempotencyKeys.key, idempotencyKey),
					),
				)
				.limit(1);
			if (rechecked?.payloadHash && rechecked.payloadHash !== payloadHash) {
				return { kind: "conflict", reason: "collision" };
			}
			if (rechecked && rechecked.status !== "in_flight") {
				return {
					kind: "replay",
					statusCode: rechecked.responseCode ?? 200,
					responseBody: rechecked.responseBody ?? null,
				};
			}
		}
		return { kind: "conflict", reason: "in_flight" };
	}

	return {
		kind: "replay",
		statusCode: existing.responseCode ?? 200,
		responseBody: existing.responseBody ?? null,
	};
}

function sanitizeJsonRecordForStorage(
	value: Record<string, unknown> | null,
): Record<string, unknown> | null {
	if (value === null) return null;
	const parsed: unknown = JSON.parse(safeJsonStringify(value));
	if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
		return Object.fromEntries(Object.entries(parsed));
	}
	return null;
}

/**
 * Updates idempotency_keys to completed (or deletes transient error rows) inside the same PG transaction.
 */
export async function finalizeIdempotencyInTx(params: {
	readonly tx: TenantDb;
	readonly organizationId: string;
	readonly idempotencyKey: string;
	readonly statusCode: number;
	readonly parsedJson: Record<string, unknown> | null;
}): Promise<{ readonly evicted: boolean }> {
	const { tx, organizationId, idempotencyKey, statusCode, parsedJson } = params;

	if (shouldEvictIdempotencyStatus(statusCode)) {
		await tx
			.delete(idempotencyKeys)
			.where(
				and(
					eq(idempotencyKeys.clinicId, organizationId),
					eq(idempotencyKeys.key, idempotencyKey),
				),
			);
		return { evicted: true };
	}

	const safeBody = sanitizeJsonRecordForStorage(parsedJson);
	await tx
		.update(idempotencyKeys)
		.set({
			responseCode: statusCode,
			responseBody: safeBody,
			status: "completed",
			lockedAt: new Date(),
		})
		.where(
			and(
				eq(idempotencyKeys.clinicId, organizationId),
				eq(idempotencyKeys.key, idempotencyKey),
			),
		);
	return { evicted: false };
}

export type InsertInFlightResult =
	| { success: true }
	| { success: false; isConflict: true }
	| { success: false; isConflict: false; error: unknown };

export async function reclaimStaleLockInTx(
	tx: TenantDb,
	tenantId: string,
	idempotencyKey: string,
	payloadHash: string,
): Promise<boolean> {
	const staleCutoff = new Date(Date.now() - STALE_LOCK_THRESHOLD_MS);
	const updatedRows = await tx
		.update(idempotencyKeys)
		.set({
			status: "in_flight",
			payloadHash,
			responseCode: 0,
			responseBody: null,
			lockedAt: new Date(),
		})
		.where(
			and(
				eq(idempotencyKeys.clinicId, tenantId),
				eq(idempotencyKeys.key, idempotencyKey),
				eq(idempotencyKeys.status, "in_flight"),
				lt(idempotencyKeys.lockedAt, staleCutoff),
				or(
					isNull(idempotencyKeys.payloadHash),
					eq(idempotencyKeys.payloadHash, payloadHash),
				),
			),
		)
		.returning({ id: idempotencyKeys.id });

	return Boolean(updatedRows[0]);
}

/**
 * Atomically reclaims a zombie in-flight lock (older than 60 seconds) in PostgreSQL.
 * Resets locked_at = NOW(), payload_hash, and allows execution to proceed safely.
 */
export async function reclaimStaleLock(
	tenantId: string,
	idempotencyKey: string,
	payloadHash: string,
): Promise<boolean> {
	return await withTenantWriteCtx(tenantId, (tx) =>
		reclaimStaleLockInTx(tx, tenantId, idempotencyKey, payloadHash),
	);
}

/**
 * Records in-flight row in PostgreSQL idempotency_keys for legacy non-factory routes.
 * Uses ON CONFLICT DO NOTHING so duplicate-key contention never aborts an enclosing TX.
 */
export async function recordInFlightToDatabase(
	tenantId: string,
	idempotencyKey: string,
	payloadHash: string,
): Promise<InsertInFlightResult> {
	try {
		return await withTenantWriteCtx(tenantId, async (tx) => {
			const inserted = await tx
				.insert(idempotencyKeys)
				.values({
					clinicId: tenantId,
					key: idempotencyKey,
					status: "in_flight",
					payloadHash,
					responseCode: 0,
					responseBody: null,
					lockedAt: new Date(),
				})
				.onConflictDoNothing()
				.returning({ id: idempotencyKeys.id });

			if (inserted[0]) {
				return { success: true as const };
			}

			const reclaimed = await reclaimStaleLockInTx(
				tx,
				tenantId,
				idempotencyKey,
				payloadHash,
			);
			if (reclaimed) {
				return { success: true as const };
			}
			return { success: false as const, isConflict: true as const };
		});
	} catch (insertErr: unknown) {
		logger.warn(
			{ err: safeLogError(insertErr), tenantId, idempotencyKey },
			"Failed to record in-flight idempotency key to database",
		);
		return { success: false, isConflict: false, error: insertErr };
	}
}

/**
 * Records completed response in idempotency_keys under tenant RLS (for legacy plugin-hooked routes).
 */
export async function recordCompletedToDatabase(
	organizationId: string,
	idempotencyKey: string,
	statusCode: number,
	parsedJson: Record<string, unknown> | null,
): Promise<void> {
	const safeBody = sanitizeJsonRecordForStorage(parsedJson);
	await withTenantWriteCtx(organizationId, async (tx) => {
		await tx
			.update(idempotencyKeys)
			.set({
				responseCode: statusCode,
				responseBody: safeBody,
				status: "completed",
				lockedAt: new Date(),
			})
			.where(
				and(
					eq(idempotencyKeys.clinicId, organizationId),
					eq(idempotencyKeys.key, idempotencyKey),
				),
			);
	});
}

/**
 * Removes in-flight or failed record from idempotency_keys so subsequent retries are allowed.
 */
export async function evictDatabaseIdempotencyRecord(
	organizationId: string,
	idempotencyKey: string,
): Promise<void> {
	await withTenantWriteCtx(organizationId, async (tx) => {
		await tx
			.delete(idempotencyKeys)
			.where(
				and(
					eq(idempotencyKeys.clinicId, organizationId),
					eq(idempotencyKeys.key, idempotencyKey),
				),
			);
	});
}

/**
 * Persists final HTTP response or evicts in-flight record on transient error status.
 */
export async function persistResponseOrEvictOnFailure(
	ctx: IdempotencyContext,
	statusCode: number,
	parsedJson: Record<string, unknown> | null,
	logError?: (details: Record<string, unknown>, msg: string) => void,
): Promise<void> {
	const {
		idempotencyKey,
		organizationId,
		memScope,
		payloadHash,
		useDatabase,
	} = ctx;
	const memKey = buildIdempotencyMemKey(
		memScope ?? organizationId ?? "unscoped",
		idempotencyKey,
	);
	const evict = shouldEvictIdempotencyStatus(statusCode);

	if (evict) {
		deleteInMemoryIdempotencyRecord(memKey);
	} else {
		setInMemoryIdempotencyRecord(memKey, {
			idempotencyKey,
			payloadHash,
			responseStatus: statusCode,
			responseJson: parsedJson,
			action: "completed",
			createdAt: Date.now(),
		});
	}

	if (useDatabase && organizationId) {
		try {
			if (evict) {
				await evictDatabaseIdempotencyRecord(organizationId, idempotencyKey);
			} else {
				await recordCompletedToDatabase(
					organizationId,
					idempotencyKey,
					statusCode,
					parsedJson,
				);
			}
		} catch (updateErr) {
			if (logError) {
				logError(
					{ error: updateErr, idempotencyKey },
					"[IdempotencyPlugin] Failed to save completed response to idempotency_keys",
				);
			} else {
				logger.warn(
					{ err: safeLogError(updateErr), idempotencyKey },
					"[IdempotencyPlugin] Failed to save completed response to idempotency_keys",
				);
			}
		}
	}
}

/**
 * Cleans up in-memory lock and in-flight DB row when uncaught exception happens.
 */
export async function cleanupOnUncaughtError(
	ctx: IdempotencyContext,
): Promise<void> {
	const { idempotencyKey, organizationId, memScope, useDatabase } = ctx;
	const memKey = buildIdempotencyMemKey(
		memScope ?? organizationId ?? "unscoped",
		idempotencyKey,
	);
	deleteInMemoryIdempotencyRecord(memKey);

	if (useDatabase && organizationId) {
		try {
			await evictDatabaseIdempotencyRecord(organizationId, idempotencyKey);
		} catch (cleanupErr) {
			logger.warn(
				{ err: safeLogError(cleanupErr), organizationId, idempotencyKey },
				"Failed to evict idempotency DB record during uncaught error cleanup",
			);
		}
	}
}

export interface PurgeExpiredIdempotencyKeysOptions {
	readonly ttlMs?: number | undefined;
	readonly batchSize?: number | undefined;
	readonly organizationId?: string | undefined;
	readonly now?: Date | undefined;
}

/**
 * Deletes expired idempotency_keys rows in bounded batches (<= 1,000 rows per call)
 * using SKIP LOCKED to avoid table lock contention on PostgreSQL 18.
 */
export async function purgeExpiredIdempotencyKeysBatch(
	options: PurgeExpiredIdempotencyKeysOptions = {},
): Promise<number> {
	const ttlMs = Math.max(1_000, options.ttlMs ?? IDEMPOTENCY_DB_TTL_MS);
	const batchSize = Math.min(
		IDEMPOTENCY_PURGE_MAX_BATCH_SIZE,
		Math.max(1, Math.trunc(options.batchSize ?? IDEMPOTENCY_PURGE_MAX_BATCH_SIZE)),
	);
	const nowMs = options.now ? options.now.getTime() : Date.now();
	const cutoff = new Date(nowMs - ttlMs);

	const tenantFilter = options.organizationId
		? sql` AND clinic_id = ${options.organizationId}`
		: sql``;

	const runBatchDelete = async (tx: TenantDb): Promise<number> => {
		const res = await tx.execute(sql`
			WITH expired AS (
				SELECT id
				FROM idempotency_keys
				WHERE locked_at < ${cutoff}${tenantFilter}
				ORDER BY locked_at ASC
				LIMIT ${batchSize}
				FOR UPDATE SKIP LOCKED
			)
			DELETE FROM idempotency_keys AS target
			USING expired
			WHERE target.id = expired.id
		`);
		return typeof res.rowCount === "number" ? res.rowCount : 0;
	};

	if (options.organizationId) {
		return await withTenantWriteCtx(options.organizationId, runBatchDelete);
	}
	return await withCrossTenantInfra(runBatchDelete);
}
