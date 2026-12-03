/**
 * Изоляция транзакций строк, перевод ошибок PostgreSQL, оптимистичные батчи и ссылки сущностей.
 * Layer 2: Batch Pipeline & Savepoint Runner.
 */

import type { MigrationEntityKind } from "@dental/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { transactionStorage } from "../../db/client.js";
import type { TenantDb } from "../../db/rls.js";
import { withTenantCtx, withTenantReadCtx } from "../../db/rls.js";
import {
	migrationEntityLinks,
	migrationQuarantineRecords,
	migrationStagingRecords,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import type {
	DbTransaction,
	LoadOutcome,
	PostgresErrorFields,
	StagedRow,
} from "./types.js";

const logger = createApiLogger("migrationBatchPipeline");

function readStringProperty(
	record: object,
	key: "code" | "constraint" | "column" | "detail" | "table",
): string | undefined {
	if (!(key in record)) return undefined;
	const value = Reflect.get(record, key);
	return typeof value === "string" ? value : undefined;
}

/**
 * Извлекает поля ошибки PostgreSQL из исключения Drizzle.
 * Проверка идёт через unknown без приведения к any/Record.
 */
export function postgresErrorFields(error: unknown): PostgresErrorFields {
	const candidates: unknown[] = [error];
	if (error !== null && typeof error === "object" && "cause" in error) {
		candidates.push(Reflect.get(error, "cause"));
	}

	for (const candidate of candidates) {
		if (candidate === null || typeof candidate !== "object") continue;
		const code = readStringProperty(candidate, "code");
		if (code !== undefined) {
			return {
				code,
				constraint: readStringProperty(candidate, "constraint"),
				column: readStringProperty(candidate, "column"),
				detail: readStringProperty(candidate, "detail"),
				table: readStringProperty(candidate, "table"),
			};
		}
	}
	return {};
}

/**
 * Переводит отказ базы в объяснение для оператора клиники.
 */
export function explainDatabaseError(error: unknown): {
	message: string;
	suggestedFix: string;
	fieldPath: string | null;
} {
	const fields = postgresErrorFields(error);
	const column = fields.column ?? null;

	switch (fields.code) {
		case "23503":
			return {
				message:
					"ссылка на запись, которой нет в базе. Обычно связанная сущность была удалена или не перенесена.",
				suggestedFix:
					"Проверьте, существует ли связанный пациент, врач или приём, и перенесите сначала его.",
				fieldPath: column,
			};
		case "23505":
			return {
				message: `нарушена уникальность${fields.constraint ? ` (${fields.constraint})` : ""}: такая запись уже есть.`,
				suggestedFix:
					"Это дубль. Либо пропустите строку, либо исправьте отличающее её значение.",
				fieldPath: column,
			};
		case "23P01":
			return {
				message: `пересечение интервала расписания${fields.constraint ? ` (${fields.constraint})` : ""}.`,
				suggestedFix:
					"Исторические приёмы загружаются с флагом наложения (overbooking); для будущих проверьте время и кресло.",
				fieldPath: "startsAt",
			};
		case "23502":
			return {
				message: `обязательное поле${column ? ` «${column}»` : ""} пустое, а база не принимает пустое значение.`,
				suggestedFix:
					"Сопоставьте колонку источника с этим полем либо заполните значение вручную.",
				fieldPath: column,
			};
		case "23514":
			return {
				message: `значение не проходит проверку базы${fields.constraint ? ` (${fields.constraint})` : ""}.`,
				suggestedFix:
					"Значение вне допустимого диапазона. Исправьте его в источнике.",
				fieldPath: column,
			};
		case "22001":
			return {
				message: "значение длиннее, чем допускает колонка.",
				suggestedFix:
					"Сократите значение в источнике либо перенесите его в поле примечания.",
				fieldPath: column,
			};
		case "22P02":
		case "22007":
		case "22008":
			return {
				message:
					"значение не приводится к типу колонки (число, дата или перечисление).",
				suggestedFix: "Проверьте, та ли колонка сопоставлена этому полю.",
				fieldPath: column,
			};
		case "22021":
		case "22P05":
			return {
				message:
					"в значении есть байты, недопустимые для базы (например, нулевой символ).",
				suggestedFix:
					"Источник повреждён на уровне байт. Перевыгрузите файл из старой системы.",
				fieldPath: column,
			};
		case "40001":
		case "40P01":
			return {
				message: "конфликт одновременного доступа к базе.",
				suggestedFix:
					"Повторите загрузку: строка не записана и не продублируется.",
				fieldPath: null,
			};
		default: {
			const raw = error instanceof Error ? error.message : String(error);
			const withoutQuery = raw.split(/\n|Failed query:/)[0]?.trim() ?? raw;
			return {
				message: `${withoutQuery.slice(0, 200)}${fields.code ? ` (код ${fields.code})` : ""}`,
				suggestedFix:
					"Причина не распознана автоматически. Строка сохранена целиком и доступна для разбора.",
				fieldPath: column,
			};
		}
	}
}

/**
 * Изоляция ОДНОЙ строки внутри транзакции партии через SAVEPOINT (`sp`).
 */
export async function loadRowInSavepoint(
	tx: TenantDb,
	row: StagedRow,
	outcome: LoadOutcome,
	entityTitle: string,
	work: (savepoint: DbTransaction) => Promise<void>,
): Promise<void> {
	try {
		await tx.transaction(async (savepoint) => {
			await work(savepoint);
		});
	} catch (error) {
		outcome.failed += 1;
		const explained = explainDatabaseError(error);
		const issue = {
			reason: "target_write_failed" as const,
			blocking: true,
			fieldPath: explained.fieldPath,
			message: `Строка ${row.sourceRowNumber} (${entityTitle}) не записана: ${explained.message}`,
			suggestedFix: `${explained.suggestedFix} Остальные строки партии загружены, эта ждёт в карантине.`,
		};
		outcome.issuesByStagingId.set(row.stagingId, issue);
		try {
			await tx
				.update(migrationStagingRecords)
				.set({ status: "quarantined", updatedAt: new Date() })
				.where(eq(migrationStagingRecords.id, row.stagingId));
		} catch (quarantineUpdateErr) {
			logger.warn(
				{
					err: safeLogError(quarantineUpdateErr),
					stagingId: row.stagingId,
				},
				"migration.batchPipeline.mark_quarantined_failed",
			);
		}
	}
}

/**
 * Оптимистичное выполнение батча (`<= 250` строк) в одном SAVEPOINT `sp`
 * с мгновенным fallback на построчные SAVEPOINT'ы при любой ошибке БД в партии.
 * Внутри `batchWork` и `rowWork` писать ТОЛЬКО через переданный `sp`!
 */
export async function executeOptimisticBatch<T extends StagedRow>(
	tx: TenantDb,
	rows: T[],
	outcome: LoadOutcome,
	entityTitle: string,
	batchWork: (sp: DbTransaction, batch: T[]) => Promise<void>,
	rowWork: (sp: DbTransaction, row: T) => Promise<void>,
): Promise<{ fallbackUsed: boolean }> {
	if (rows.length === 0) return { fallbackUsed: false };
	try {
		await tx.transaction(async (sp) => {
			await batchWork(sp, rows);
		});
		return { fallbackUsed: false };
	} catch (batchError) {
		logger.warn(
			{
				err: safeLogError(batchError),
				entityTitle,
				batchSize: rows.length,
			},
			"migration.batchPipeline.optimistic_batch_fallback_to_row_savepoints",
		);
		for (const row of rows) {
			await loadRowInSavepoint(tx, row, outcome, entityTitle, (sp) =>
				rowWork(sp, row),
			);
		}
		return { fallbackUsed: true };
	}
}

/** Фиксирует heartbeat прогресса вне транзакции батча через `transactionStorage.exit`. */
export async function commitHeartbeatOutsideTx(
	onHeartbeat: ((processedInPhase: number) => Promise<void>) | undefined,
	processedInPhase: number,
): Promise<void> {
	if (!onHeartbeat) return;
	await transactionStorage.exit(async () => {
		await onHeartbeat(processedInPhase);
	});
}

/** Пакетная отметка статусов стейджинга без target_entity_id (`quarantined`/`skipped`). */
export async function markStagingBatchStatus(
	dbOrSp: DbTransaction | TenantDb,
	stagingIds: string[],
	status: "quarantined" | "skipped" | "duplicate",
): Promise<void> {
	if (stagingIds.length === 0) return;
	await dbOrSp
		.update(migrationStagingRecords)
		.set({ status, updatedAt: new Date() })
		.where(inArray(migrationStagingRecords.id, stagingIds));
}

/**
 * Пакетная фиксация `loaded` / `updated` / `duplicate` с обязательным `target_entity_id`
 * в одном SQL UPDATE (удовлетворяет CHECK `migration_staging_loaded_has_target`).
 */
export async function markStagingLoadedPairs(
	dbOrSp: DbTransaction | TenantDb,
	pairs: ReadonlyArray<{ stagingId: string; targetEntityId: string }>,
	status: "loaded" | "updated" | "duplicate",
): Promise<void> {
	if (pairs.length === 0) return;
	const idsCsv = pairs.map((p) => p.stagingId).join(",");
	const targetsCsv = pairs.map((p) => p.targetEntityId).join(",");
	await dbOrSp.execute(sql`
		UPDATE "migration_staging_records" AS m
		SET "status" = ${status},
			"target_entity_id" = v."target_id",
			"updated_at" = now()
		FROM unnest(
			string_to_array(${idsCsv}, ',')::uuid[],
			string_to_array(${targetsCsv}, ',')::uuid[]
		) AS v("staging_id", "target_id")
		WHERE m."id" = v."staging_id"
	`);
}

export interface EntityLinkUpsertInput {
	organizationId: string;
	runId: string;
	sourceSystem: string;
	entityKind: MigrationEntityKind;
	sourceEntityId: string;
	targetEntityId: string;
	naturalKey?: string | null | undefined;
	lastSyncedHash?: string | null | undefined;
	lastSyncedAt?: Date | null | undefined;
}

/** Пакетный upsert `migration_entity_links` внутри `sp`/`tx` (до 250 строк). */
export async function upsertEntityLinksBatch(
	dbOrSp: DbTransaction | TenantDb,
	items: EntityLinkUpsertInput[],
): Promise<void> {
	if (items.length === 0) return;
	const now = new Date();
	await dbOrSp
		.insert(migrationEntityLinks)
		.values(
			items.map((item) => ({
				organizationId: item.organizationId,
				entityKind: item.entityKind,
				sourceSystem: item.sourceSystem,
				sourceEntityId: item.sourceEntityId,
				naturalKey: item.naturalKey ?? null,
				targetEntityId: item.targetEntityId,
				createdByRunId: item.runId,
				lastSyncedHash: item.lastSyncedHash ?? null,
				lastSyncedAt: item.lastSyncedAt ?? now,
				lastUpdatedByRunId: item.runId,
			})),
		)
		.onConflictDoUpdate({
			target: [
				migrationEntityLinks.organizationId,
				migrationEntityLinks.entityKind,
				migrationEntityLinks.sourceSystem,
				migrationEntityLinks.sourceEntityId,
			],
			set: {
				targetEntityId: sql`excluded.target_entity_id`,
				naturalKey: sql`coalesce(excluded.natural_key, ${migrationEntityLinks.naturalKey})`,
				lastSyncedHash: sql`coalesce(excluded.last_synced_hash, ${migrationEntityLinks.lastSyncedHash})`,
				lastSyncedAt: sql`coalesce(excluded.last_synced_at, ${migrationEntityLinks.lastSyncedAt})`,
				lastUpdatedByRunId: sql`excluded.last_updated_by_run_id`,
				updatedAt: now,
			},
		});
}

/** Пакетно записывает строки карантина (например `delta_conflict` или предупреждения) внутри `tx`/`sp`. */
export async function recordQuarantineIssues(
	dbOrSp: DbTransaction | TenantDb,
	runId: string,
	organizationId: string,
	entityKind: MigrationEntityKind,
	issues: Array<{
		stagingId: string;
		reason:
			| "missing_required_field"
			| "unparsable_value"
			| "encoding_damage"
			| "broken_reference"
			| "duplicate_conflict"
			| "validation_failed"
			| "ambiguous_mapping"
			| "low_confidence"
			| "target_write_failed"
			| "row_too_large";
		blocking: boolean;
		fieldPath: string | null;
		message: string;
		suggestedFix: string | null;
	}>,
): Promise<void> {
	if (issues.length === 0) return;
	await dbOrSp.insert(migrationQuarantineRecords).values(
		issues.map((issue) => ({
			runId,
			organizationId,
			stagingRecordId: issue.stagingId,
			entityKind,
			reason: issue.reason,
			blocking: issue.blocking,
			fieldPath: issue.fieldPath,
			message: issue.message,
			suggestedFix: issue.suggestedFix,
		})),
	);
}

/** Префикс для 5 дополнительных сущностей, хранящихся в `migration_entity_links` под `entityKind = 'unknown'`. */
export type ExtendedLinkPrefix =
	| "clinic"
	| "branch"
	| "family_group"
	| "invoice"
	| "inventory_item"
	| "imaging_study";

export function prefixedLinkKey(
	prefix: ExtendedLinkPrefix,
	rawKey: string,
): string {
	const trimmed = rawKey.trim();
	const token = `${prefix}:`;
	return trimmed.startsWith(token) ? trimmed : `${token}${trimmed}`;
}

export function stripLinkPrefix(
	prefix: ExtendedLinkPrefix,
	storedKey: string,
): string {
	const token = `${prefix}:`;
	return storedKey.startsWith(token) ? storedKey.slice(token.length) : storedKey;
}

/** Существующие ссылки «ключ старой системы → наш uuid» для этой организации. */
export async function loadEntityLinks(
	organizationId: string,
	sourceSystem: string,
	entityKind: MigrationEntityKind,
	prefix?: ExtendedLinkPrefix,
): Promise<Map<string, string>> {
	const rows = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select({
				sourceEntityId: migrationEntityLinks.sourceEntityId,
				targetEntityId: migrationEntityLinks.targetEntityId,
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
	const result = new Map<string, string>();
	for (const row of rows) {
		if (prefix) {
			const token = `${prefix}:`;
			if (!row.sourceEntityId.startsWith(token)) continue;
			result.set(row.sourceEntityId.slice(token.length), row.targetEntityId);
		} else {
			result.set(row.sourceEntityId, row.targetEntityId);
		}
	}
	return result;
}
