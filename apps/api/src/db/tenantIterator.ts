import { asc, sql } from "drizzle-orm";
import { getHddDbPoolConfig } from "../lib/hddPerformanceConfig.js";
import type { TenantDb } from "./client.js";
import { withCrossTenantInfra } from "../security/publicTokenResolver.js";
import {
	withTenantReadBatchCtx,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "./rls.js";
import { organizations } from "./schema.js";

const DEFAULT_LIST_BATCH_SIZE = 1000;
const DEFAULT_ITERATOR_BATCH_SIZE = 500;
const MAX_ITERATOR_BATCH_SIZE = 2000;
const MAX_SAFE_CONCURRENCY = 8;

type OrganizationKeysetCursor = {
	readonly createdAtText: string;
	readonly id: string;
};

export interface ForEachActiveOrganizationOptions {
	mode?: "read_only" | "read_write" | undefined;
	limit?: number | undefined;
	batchSize?: number | undefined;
	concurrency?: number | undefined;
	continueOnError?: boolean | undefined;
	onError?: ((organizationId: string, error: unknown) => void) | undefined;
	shouldStop?: (() => boolean) | undefined;
}

export interface OrganizationIterationResult<T> {
	readonly organizationId: string;
	readonly result: T;
}

function normalizeLimit(limit: number | undefined): number | undefined {
	if (limit === undefined) return undefined;
	if (!Number.isFinite(limit)) return 0;
	return Math.max(0, Math.trunc(limit));
}

function normalizeBatchSize(batchSize: number | undefined, fallback: number): number {
	if (batchSize === undefined || !Number.isFinite(batchSize)) return fallback;
	return Math.max(1, Math.min(MAX_ITERATOR_BATCH_SIZE, Math.trunc(batchSize)));
}

function normalizeConcurrency(concurrency: number | undefined): number {
	if (concurrency === undefined || !Number.isFinite(concurrency)) return 1;
	const poolMax = getHddDbPoolConfig().max;
	const safeCeiling = Math.min(MAX_SAFE_CONCURRENCY, Math.max(1, poolMax - 2));
	return Math.max(1, Math.min(safeCeiling, Math.trunc(concurrency)));
}

/**
 * Fetches one keyset-paginated slice of active organizations ordered by
 * `(created_at ASC, id ASC)` using lossless microsecond UTC timestamp text so
 * sub-millisecond ties never duplicate or skip rows across batches.
 */
async function fetchActiveOrganizationBatch(
	cursor: OrganizationKeysetCursor | null,
	batchLimit: number,
): Promise<Array<{ readonly id: string; readonly createdAtText: string }>> {
	if (batchLimit <= 0) return [];
	return withCrossTenantInfra(async (tx) => {
		const baseQuery = tx
			.select({
				id: organizations.id,
				createdAtText: sql<string>`to_char(${organizations.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
			})
			.from(organizations);

		const scopedQuery = cursor
			? baseQuery.where(
					sql`(${organizations.createdAt}, ${organizations.id}) > (${cursor.createdAtText}::timestamptz, ${cursor.id}::uuid)`,
				)
			: baseQuery;

		return scopedQuery
			.orderBy(asc(organizations.createdAt), asc(organizations.id))
			.limit(batchLimit);
	});
}

/**
 * Single centralized catalog lookup of active organization IDs (`organizations`
 * is the non-tenant root catalog). Uses streaming keyset pagination over
 * `(created_at, id)` with no silent 5000-row truncation when `limit` is omitted.
 */
export async function listActiveOrganizationIds(
	limit?: number,
): Promise<string[]> {
	const maxTotal = normalizeLimit(limit);
	if (maxTotal === 0) return [];

	const ids: string[] = [];
	let cursor: OrganizationKeysetCursor | null = null;

	while (true) {
		const remaining = maxTotal !== undefined ? maxTotal - ids.length : DEFAULT_LIST_BATCH_SIZE;
		const take = maxTotal !== undefined ? Math.min(DEFAULT_LIST_BATCH_SIZE, remaining) : DEFAULT_LIST_BATCH_SIZE;
		if (take <= 0) break;

		const batch = await fetchActiveOrganizationBatch(cursor, take);
		if (batch.length === 0) break;

		for (const row of batch) {
			ids.push(row.id);
		}

		const last = batch[batch.length - 1];
		if (!last || batch.length < take) break;
		cursor = { createdAtText: last.createdAtText, id: last.id };
	}

	return ids;
}

/**
 * Streams active organizations via keyset pagination `(created_at, id)` and
 * runs `callback` once per organization inside an RLS-scoped transaction
 * (`withTenantReadCtx` / `withTenantReadBatchCtx` when `mode === "read_only"`,
 * otherwise `withTenantWriteCtx`).
 */
export async function forEachActiveOrganization<T>(
	callback: (organizationId: string, tx: TenantDb) => Promise<T>,
	options: ForEachActiveOrganizationOptions = {},
): Promise<OrganizationIterationResult<T>[]> {
	const maxTotal = normalizeLimit(options.limit);
	if (maxTotal === 0) return [];

	const batchSize = normalizeBatchSize(options.batchSize, DEFAULT_ITERATOR_BATCH_SIZE);
	const concurrency = normalizeConcurrency(options.concurrency);
	const results: OrganizationIterationResult<T>[] = [];
	const runner =
		options.mode === "read_only" ? withTenantReadCtx : withTenantWriteCtx;

	let cursor: OrganizationKeysetCursor | null = null;
	let yieldedCount = 0;

	while (!options.shouldStop?.()) {
		const remaining = maxTotal !== undefined ? maxTotal - yieldedCount : batchSize;
		const take = maxTotal !== undefined ? Math.min(batchSize, remaining) : batchSize;
		if (take <= 0) break;

		const batch = await fetchActiveOrganizationBatch(cursor, take);
		if (batch.length === 0) break;

		yieldedCount += batch.length;
		const batchIds = batch.map((row) => row.id);

		if (options.mode === "read_only" && !options.continueOnError) {
			if (concurrency === 1) {
				const batchResults = await withTenantReadBatchCtx(batchIds, callback, {
					shouldStop: options.shouldStop,
				});
				results.push(...batchResults);
			} else {
				const sliceSize = Math.max(1, Math.ceil(batchIds.length / concurrency));
				const slices: string[][] = [];
				for (let i = 0; i < batchIds.length; i += sliceSize) {
					slices.push(batchIds.slice(i, i + sliceSize));
				}
				const sliceResults = await Promise.all(
					slices.map((slice) =>
						withTenantReadBatchCtx(slice, callback, {
							shouldStop: options.shouldStop,
						}),
					),
				);
				for (const entryList of sliceResults) {
					results.push(...entryList);
				}
			}
		} else if (concurrency === 1) {
			for (const organizationId of batchIds) {
				if (options.shouldStop?.()) break;
				try {
					const result = await runner(organizationId, (tx) =>
						callback(organizationId, tx),
					);
					results.push({ organizationId, result });
				} catch (error) {
					if (!options.continueOnError) {
						throw error;
					}
					options.onError?.(organizationId, error);
				}
			}
		} else {
			const orderedSlots: Array<OrganizationIterationResult<T> | undefined> = new Array(
				batchIds.length,
			);
			let nextIdx = 0;
			const workerCount = Math.min(concurrency, batchIds.length);
			await Promise.all(
				Array.from({ length: workerCount }, async () => {
					while (!options.shouldStop?.()) {
						const idx = nextIdx;
						nextIdx += 1;
						const organizationId = batchIds[idx];
						if (!organizationId) break;
						try {
							const result = await runner(organizationId, (tx) =>
								callback(organizationId, tx),
							);
							orderedSlots[idx] = { organizationId, result };
						} catch (error) {
							if (!options.continueOnError) {
								throw error;
							}
							options.onError?.(organizationId, error);
						}
					}
				}),
			);
			for (const slot of orderedSlots) {
				if (slot) results.push(slot);
			}
		}

		const last = batch[batch.length - 1];
		if (!last || batch.length < take) break;
		cursor = { createdAtText: last.createdAtText, id: last.id };
	}

	return results;
}

/**
 * Probes active organizations via keyset streaming inside RLS-scoped read
 * transactions and stops immediately on the first non-nullish match.
 */
export async function findInActiveOrganizations<T>(
	probe: (organizationId: string, tx: TenantDb) => Promise<T | null | undefined>,
	limit?: number,
): Promise<T | null> {
	const maxTotal = normalizeLimit(limit);
	if (maxTotal === 0) return null;

	let hasMatch = false;
	let matched: T | null = null;
	await forEachActiveOrganization(
		async (organizationId, tx) => {
			if (hasMatch) return null;
			const found = await probe(organizationId, tx);
			if (found !== null && found !== undefined) {
				hasMatch = true;
				matched = found;
			}
			return null;
		},
		{
			mode: "read_only",
			limit: maxTotal,
			batchSize: 200,
			shouldStop: () => hasMatch,
		},
	);
	return matched;
}
