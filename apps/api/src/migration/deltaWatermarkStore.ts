import type {
	DeltaSyncDecision,
	MigrationDeltaWatermarkSummary,
	MigrationEntityKind,
} from "@dental/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
	withTenantReadCtx,
	withTenantWriteCtx,
	type TenantDb,
} from "../db/rls.js";
import {
	migrationDeltaWatermarks,
	migrationEntityLinks,
} from "../db/schema.js";

const LINK_LOOKUP_BATCH_SIZE = 250;

export interface DeltaDecisionItemInput {
	readonly sourceEntityId: string;
	readonly rawHash: string;
	readonly targetModifiedAfterLastSync?: boolean | undefined;
}

export interface DeltaDecisionResult {
	readonly sourceEntityId: string;
	readonly decision: DeltaSyncDecision;
	readonly targetEntityId: string | null;
	readonly previousHash: string | null;
}

export function serializeDeltaWatermark(
	row: typeof migrationDeltaWatermarks.$inferSelect,
): MigrationDeltaWatermarkSummary {
	return {
		id: row.id,
		sourceSystem: row.sourceSystem,
		sourceTable: row.sourceTable,
		entityKind: row.entityKind,
		lastBundleId: row.lastBundleId,
		highWatermarkTs: row.highWatermarkTs?.toISOString() ?? null,
		highWatermarkId: row.highWatermarkId,
		syncedRowCount: row.syncedRowCount,
		updatedAt: row.updatedAt.toISOString(),
	};
}

export async function listDeltaWatermarks(
	organizationId: string,
	sourceSystem?: string,
	tx?: TenantDb,
): Promise<MigrationDeltaWatermarkSummary[]> {
	const runSelect = (dbTx: TenantDb) =>
		dbTx
			.select()
			.from(migrationDeltaWatermarks)
			.where(
				sourceSystem
					? and(
							eq(migrationDeltaWatermarks.organizationId, organizationId),
							eq(migrationDeltaWatermarks.sourceSystem, sourceSystem),
						)
					: eq(migrationDeltaWatermarks.organizationId, organizationId),
			)
			.orderBy(
				asc(migrationDeltaWatermarks.sourceSystem),
				asc(migrationDeltaWatermarks.sourceTable),
			);
	const rows = tx
		? await runSelect(tx)
		: await withTenantReadCtx(organizationId, runSelect);
	return rows.map(serializeDeltaWatermark);
}

export async function getDeltaWatermark(
	organizationId: string,
	sourceSystem: string,
	sourceTable: string,
): Promise<MigrationDeltaWatermarkSummary | null> {
	const row = await withTenantReadCtx(organizationId, async (tx) => {
		const [found] = await tx
			.select()
			.from(migrationDeltaWatermarks)
			.where(
				and(
					eq(migrationDeltaWatermarks.organizationId, organizationId),
					eq(migrationDeltaWatermarks.sourceSystem, sourceSystem),
					eq(migrationDeltaWatermarks.sourceTable, sourceTable),
				),
			);
		return found ?? null;
	});
	return row ? serializeDeltaWatermark(row) : null;
}

/**
 * Фиксирует новый high-watermark для пары `(organization_id, source_system, source_table)`.
 * Монотонно продвигает временную метку и накапливает счётчик перенесённых строк.
 */
export async function upsertDeltaWatermark(input: {
	organizationId: string;
	sourceSystem: string;
	sourceTable: string;
	entityKind: string;
	lastBundleId?: string | null | undefined;
	highWatermarkTs?: Date | null | undefined;
	highWatermarkId?: string | null | undefined;
	syncedRowCountDelta: number;
}): Promise<MigrationDeltaWatermarkSummary> {
	const saved = await withTenantWriteCtx(input.organizationId, async (tx) => {
		const [existing] = await tx
			.select()
			.from(migrationDeltaWatermarks)
			.where(
				and(
					eq(migrationDeltaWatermarks.organizationId, input.organizationId),
					eq(migrationDeltaWatermarks.sourceSystem, input.sourceSystem),
					eq(migrationDeltaWatermarks.sourceTable, input.sourceTable),
				),
			);

		if (!existing) {
			const [inserted] = await tx
				.insert(migrationDeltaWatermarks)
				.values({
					organizationId: input.organizationId,
					sourceSystem: input.sourceSystem,
					sourceTable: input.sourceTable,
					entityKind: input.entityKind,
					lastBundleId: input.lastBundleId ?? null,
					highWatermarkTs: input.highWatermarkTs ?? null,
					highWatermarkId: input.highWatermarkId ?? null,
					syncedRowCount: Math.max(0, input.syncedRowCountDelta),
				})
				.returning();
			if (!inserted) {
				throw new Error("Не удалось сохранить delta watermark.");
			}
			return inserted;
		}

		const nextTs = (() => {
			if (!input.highWatermarkTs) return existing.highWatermarkTs;
			if (!existing.highWatermarkTs) return input.highWatermarkTs;
			return input.highWatermarkTs > existing.highWatermarkTs
				? input.highWatermarkTs
				: existing.highWatermarkTs;
		})();

		const nextId = input.highWatermarkId ?? existing.highWatermarkId;
		const nextCount =
			existing.syncedRowCount + Math.max(0, input.syncedRowCountDelta);

		const [updated] = await tx
			.update(migrationDeltaWatermarks)
			.set({
				entityKind: input.entityKind,
				lastBundleId: input.lastBundleId ?? existing.lastBundleId,
				highWatermarkTs: nextTs,
				highWatermarkId: nextId,
				syncedRowCount: nextCount,
				updatedAt: new Date(),
			})
			.where(eq(migrationDeltaWatermarks.id, existing.id))
			.returning();

		if (!updated) {
			throw new Error("Не удалось обновить delta watermark.");
		}
		return updated;
	});

	return serializeDeltaWatermark(saved);
}

/**
 * Загружает карту ссылок вместе с `lastSyncedHash` для дельта-сверки без лишних UPDATE.
 */
export async function loadEntityLinkStates(
	organizationId: string,
	sourceSystem: string,
	entityKind: MigrationEntityKind,
): Promise<Map<string, { targetEntityId: string; lastSyncedHash: string | null }>> {
	const rows = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select({
				sourceEntityId: migrationEntityLinks.sourceEntityId,
				targetEntityId: migrationEntityLinks.targetEntityId,
				lastSyncedHash: migrationEntityLinks.lastSyncedHash,
			})
			.from(migrationEntityLinks)
			.where(
				and(
					eq(migrationEntityLinks.organizationId, organizationId),
					eq(migrationEntityLinks.sourceSystem, sourceSystem),
					eq(migrationEntityLinks.entityKind, entityKind),
				),
			),
	);

	return new Map(
		rows.map((row) => [
			row.sourceEntityId,
			{
				targetEntityId: row.targetEntityId,
				lastSyncedHash: row.lastSyncedHash,
			},
		]),
	);
}

/**
 * Классифицирует пакет строк для Delta Cutover:
 *   - нет ссылки в `migration_entity_links` -> `"insert"`
 *   - `last_synced_hash === rawHash` -> `"skip_unchanged"`
 *   - цель изменена в DENTE после `last_synced_at` -> `"delta_conflict"`
 *   - хэш отличается -> `"update"`
 */
export async function evaluateDeltaDecisions(input: {
	organizationId: string;
	sourceSystem: string;
	entityKind: MigrationEntityKind;
	items: readonly DeltaDecisionItemInput[];
}): Promise<DeltaDecisionResult[]> {
	if (input.items.length === 0) return [];

	const linkMap = new Map<
		string,
		{ targetEntityId: string; lastSyncedHash: string | null }
	>();

	await withTenantReadCtx(input.organizationId, async (tx) => {
		for (let i = 0; i < input.items.length; i += LINK_LOOKUP_BATCH_SIZE) {
			const batchIds = input.items
				.slice(i, i + LINK_LOOKUP_BATCH_SIZE)
				.map((item) => item.sourceEntityId);
			const rows = await tx
				.select({
					sourceEntityId: migrationEntityLinks.sourceEntityId,
					targetEntityId: migrationEntityLinks.targetEntityId,
					lastSyncedHash: migrationEntityLinks.lastSyncedHash,
				})
				.from(migrationEntityLinks)
				.where(
					and(
						eq(migrationEntityLinks.organizationId, input.organizationId),
						eq(migrationEntityLinks.sourceSystem, input.sourceSystem),
						eq(migrationEntityLinks.entityKind, input.entityKind),
						inArray(migrationEntityLinks.sourceEntityId, batchIds),
					),
				);
			for (const row of rows) {
				linkMap.set(row.sourceEntityId, {
					targetEntityId: row.targetEntityId,
					lastSyncedHash: row.lastSyncedHash,
				});
			}
		}
	});

	return input.items.map((item) => {
		const existing = linkMap.get(item.sourceEntityId);
		if (!existing) {
			return {
				sourceEntityId: item.sourceEntityId,
				decision: "insert",
				targetEntityId: null,
				previousHash: null,
			};
		}
		if (existing.lastSyncedHash === item.rawHash) {
			return {
				sourceEntityId: item.sourceEntityId,
				decision: "skip_unchanged",
				targetEntityId: existing.targetEntityId,
				previousHash: existing.lastSyncedHash,
			};
		}
		if (item.targetModifiedAfterLastSync) {
			return {
				sourceEntityId: item.sourceEntityId,
				decision: "delta_conflict",
				targetEntityId: existing.targetEntityId,
				previousHash: existing.lastSyncedHash,
			};
		}
		return {
			sourceEntityId: item.sourceEntityId,
			decision: "update",
			targetEntityId: existing.targetEntityId,
			previousHash: existing.lastSyncedHash,
		};
	});
}

/**
 * Идемпотентно фиксирует `last_synced_hash`, `last_synced_at` и `last_updated_by_run_id`
 * в `migration_entity_links` батчами `<= 250` строк.
 */
export async function markEntityLinksSynced(
	input: {
		organizationId: string;
		entityKind: MigrationEntityKind;
		sourceSystem: string;
		runId: string;
		syncedAt?: Date | undefined;
		links: ReadonlyArray<{
			readonly sourceEntityId: string;
			readonly targetEntityId: string;
			readonly rawHash: string;
			readonly naturalKey?: string | null | undefined;
		}>;
	},
	existingTx?: TenantDb,
): Promise<void> {
	if (input.links.length === 0) return;
	const syncedAt = input.syncedAt ?? new Date();

	const execute = async (tx: TenantDb) => {
		for (let i = 0; i < input.links.length; i += LINK_LOOKUP_BATCH_SIZE) {
			const batch = input.links.slice(i, i + LINK_LOOKUP_BATCH_SIZE);
			for (const link of batch) {
				await tx
					.insert(migrationEntityLinks)
					.values({
						organizationId: input.organizationId,
						entityKind: input.entityKind,
						sourceSystem: input.sourceSystem,
						sourceEntityId: link.sourceEntityId,
						naturalKey: link.naturalKey ?? null,
						targetEntityId: link.targetEntityId,
						createdByRunId: input.runId,
						lastSyncedHash: link.rawHash,
						lastSyncedAt: syncedAt,
						lastUpdatedByRunId: input.runId,
					})
					.onConflictDoUpdate({
						target: [
							migrationEntityLinks.organizationId,
							migrationEntityLinks.entityKind,
							migrationEntityLinks.sourceSystem,
							migrationEntityLinks.sourceEntityId,
						],
						set: {
							targetEntityId: link.targetEntityId,
							lastSyncedHash: link.rawHash,
							lastSyncedAt: syncedAt,
							lastUpdatedByRunId: input.runId,
							updatedAt: syncedAt,
						},
					});
			}
		}
	};

	if (existingTx) {
		await execute(existingTx);
		return;
	}
	await withTenantWriteCtx(input.organizationId, execute);
}
