import type {
	MigrationQuarantineItem,
	MigrationRunSummary,
} from "@dental/shared";
import { and, asc, desc, eq, or } from "drizzle-orm";
import {
	buildAscTimestampIdKeysetCondition,
	decodeBooleanTimestampIdCursor,
} from "../../../db/keysetPagination.js";
import { withTenantReadCtx, type TenantDb } from "../../../db/rls.js";
import {
	migrationEntityLinks,
	migrationQuarantineRecords,
	migrationRuns,
	migrationStagingRecords,
} from "../../../db/schema.js";
import { LOAD_BATCH_SIZE } from "../../loader/constants.js";
import { chunkRows } from "../../loader/valueAccessors.js";
import { summaryFrom } from "./historyMappers.pure.js";
import type { HistoryEntityLinkRow, MigrationRunRow } from "./historyTypes.js";

/** Записи карантина прогона с keyset-выборкой и привязкой к строке источника. */
export async function listQuarantine(
	organizationId: string,
	runId: string,
	limit = 200,
	cursor?: string,
	externalTx?: TenantDb,
): Promise<MigrationQuarantineItem[]> {
	const parsedCursor = decodeBooleanTimestampIdCursor(cursor);
	const baseConditions = [
		eq(migrationQuarantineRecords.runId, runId),
		eq(migrationQuarantineRecords.organizationId, organizationId),
	];
	if (parsedCursor) {
		const tailCond = buildAscTimestampIdKeysetCondition(
			migrationQuarantineRecords.createdAt,
			migrationQuarantineRecords.id,
			{ ts: parsedCursor.ts, id: parsedCursor.id },
		);
		if (parsedCursor.flag && tailCond) {
			const blockOrAfter = or(
				eq(migrationQuarantineRecords.blocking, false),
				and(eq(migrationQuarantineRecords.blocking, true), tailCond),
			);
			if (blockOrAfter) baseConditions.push(blockOrAfter);
		} else if (!parsedCursor.flag && tailCond) {
			const falseTail = and(
				eq(migrationQuarantineRecords.blocking, false),
				tailCond,
			);
			if (falseTail) baseConditions.push(falseTail);
		}
	}

	const loadRows = async (tx: TenantDb) =>
		tx
			.select({
				id: migrationQuarantineRecords.id,
				stagingRecordId: migrationQuarantineRecords.stagingRecordId,
				entityKind: migrationQuarantineRecords.entityKind,
				reason: migrationQuarantineRecords.reason,
				blocking: migrationQuarantineRecords.blocking,
				fieldPath: migrationQuarantineRecords.fieldPath,
				message: migrationQuarantineRecords.message,
				suggestedFix: migrationQuarantineRecords.suggestedFix,
				resolution: migrationQuarantineRecords.resolution,
				sourceRowNumber: migrationStagingRecords.sourceRowNumber,
				sourceTable: migrationStagingRecords.sourceTable,
			})
			.from(migrationQuarantineRecords)
			.leftJoin(
				migrationStagingRecords,
				eq(
					migrationQuarantineRecords.stagingRecordId,
					migrationStagingRecords.id,
				),
			)
			.where(and(...baseConditions))
			.orderBy(
				desc(migrationQuarantineRecords.blocking),
				asc(migrationQuarantineRecords.createdAt),
				asc(migrationQuarantineRecords.id),
			)
			.limit(limit);

	const rows = externalTx
		? await loadRows(externalTx)
		: await withTenantReadCtx(organizationId, loadRows);

	return rows.map((row) => ({
		id: row.id,
		stagingRecordId: row.stagingRecordId,
		entityKind: row.entityKind,
		reason: row.reason,
		blocking: row.blocking,
		fieldPath: row.fieldPath,
		message: row.message,
		suggestedFix: row.suggestedFix,
		resolution: row.resolution,
		sourceRowNumber: row.sourceRowNumber,
		sourceTable: row.sourceTable,
	}));
}

/** Прогоны организации, свежие первыми. */
export async function listRuns(
	organizationId: string,
	limit = 50,
	externalTx?: TenantDb,
): Promise<MigrationRunSummary[]> {
	const loadRows = async (tx: TenantDb) =>
		tx
			.select()
			.from(migrationRuns)
			.where(eq(migrationRuns.organizationId, organizationId))
			.orderBy(desc(migrationRuns.createdAt))
			.limit(limit);
	const rows = externalTx
		? await loadRows(externalTx)
		: await withTenantReadCtx(organizationId, loadRows);
	return rows.map(summaryFrom);
}

/** Загружает запись прогона для проверки допустимости отката. */
export async function loadRunForRollback(
	organizationId: string,
	runId: string,
): Promise<MigrationRunRow | null> {
	const [run] = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select()
			.from(migrationRuns)
			.where(
				and(
					eq(migrationRuns.id, runId),
					eq(migrationRuns.organizationId, organizationId),
				),
			),
	);
	return run ?? null;
}

/** Загружает все ссылки сущностей, созданные указанным прогоном. */
export async function loadRunLinksForRollback(
	organizationId: string,
	runId: string,
): Promise<HistoryEntityLinkRow[]> {
	return withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select({
				id: migrationEntityLinks.id,
				entityKind: migrationEntityLinks.entityKind,
				sourceEntityId: migrationEntityLinks.sourceEntityId,
				targetEntityId: migrationEntityLinks.targetEntityId,
			})
			.from(migrationEntityLinks)
			.where(
				and(
					eq(migrationEntityLinks.createdByRunId, runId),
					eq(migrationEntityLinks.organizationId, organizationId),
				),
			),
	);
}

/** Удаляет батчами те записи, на которые нет внешних ссылок после переноса. */
export async function deleteUnreferencedBatch<TId extends string>(
	ids: TId[],
	collectReferenced: (batch: TId[]) => Promise<Array<string | null>>,
	performDelete: (deletable: TId[]) => Promise<number>,
): Promise<{ deleted: number; retained: number }> {
	if (ids.length === 0) return { deleted: 0, retained: 0 };
	let deleted = 0;
	let retained = 0;
	for (const batch of chunkRows(ids, LOAD_BATCH_SIZE)) {
		const rawRefs = await collectReferenced(batch);
		const refSet = new Set(
			rawRefs.filter((v): v is string => typeof v === "string" && v.length > 0),
		);
		const deletable = batch.filter((id) => !refSet.has(id));
		retained += batch.length - deletable.length;
		if (deletable.length > 0) {
			deleted += await performDelete(deletable);
		}
	}
	return { deleted, retained };
}

/** Пакетно удаляет простые сущности без проверки ссылочных зависимостей. */
export async function deleteBatchedIds(
	ids: readonly string[],
	deleteChunk: (batch: string[]) => Promise<number>,
): Promise<number> {
	let deleted = 0;
	for (const batch of chunkRows(ids, LOAD_BATCH_SIZE)) {
		deleted += await deleteChunk(batch);
	}
	return deleted;
}
