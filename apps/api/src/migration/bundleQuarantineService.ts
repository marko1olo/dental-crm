/**
 * apps/api/src/migration/bundleQuarantineService.ts
 *
 * Keyset quarantine listing and micro-batch retry resolution for migration bundles.
 */

import type {
	BundleQuarantineItem,
	BundleQuarantineListQuery,
	BundleQuarantineListResponse,
	BundleQuarantineResolveBody,
	BundleQuarantineResolveResponse,
	MigrationBundleStatus,
} from "@dental/shared";
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import {
	buildAscTimestampIdKeysetCondition,
	decodeBooleanTimestampIdCursor,
	encodeTimestampIdCursor,
} from "../db/keysetPagination.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	migrationBundles,
	migrationEntityLinks,
	migrationQuarantineRecords,
	migrationRuns,
	migrationStagingRecords,
} from "../db/schema.js";
import {
	MigrationBundleNotFoundError,
	getMigrationBundleDetail,
} from "./bundleEngine.js";

export class MigrationBundleValidationError extends Error {
	readonly statusCode = 400;
	readonly code = "MIGRATION_BUNDLE_VALIDATION_ERROR";

	constructor(message: string) {
		super(message);
		this.name = "MigrationBundleValidationError";
	}
}
import { executeRunPhase, finishRunPhase } from "./phases.js";
import { transformRow } from "./rowTransform.js";

const DEFAULT_CONFIDENCE_THRESHOLD = 0.55;

function buildRawPreview(
	rawJson: Record<string, string> | null,
): Record<string, string> | null {
	if (!rawJson) return null;
	const entries = Object.entries(rawJson).slice(0, 12);
	const out: Record<string, string> = {};
	for (const [k, v] of entries) {
		const text = typeof v === "string" ? v : String(v ?? "");
		out[k] = text.length > 180 ? `${text.slice(0, 177)}...` : text;
	}
	return out;
}

export async function listBundleQuarantine(input: {
	bundleId: string;
	organizationId: string;
	query: BundleQuarantineListQuery;
	tx?: TenantDb | undefined;
}): Promise<BundleQuarantineListResponse> {
	const runRead = async (tx: TenantDb): Promise<BundleQuarantineListResponse> => {
		const detail = await getMigrationBundleDetail(
			input.bundleId,
			input.organizationId,
			tx,
		);
		if (!detail) {
			throw new MigrationBundleNotFoundError("Пакет миграции не найден.");
		}
		const runIds = detail.sources
			.map((s) => s.runId)
			.filter((id): id is string => Boolean(id));
		if (runIds.length === 0) {
			return {
				bundleId: input.bundleId,
				items: [],
				nextCursor: null,
				openCount: 0,
			};
		}

		const limit = input.query.limit;
		const parsedCursor = decodeBooleanTimestampIdCursor(input.query.cursor);
		const conditions = [
			eq(migrationQuarantineRecords.organizationId, input.organizationId),
			inArray(migrationQuarantineRecords.runId, runIds),
		];
		if (input.query.onlyOpen) {
			conditions.push(eq(migrationQuarantineRecords.resolution, "open"));
		}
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
				if (blockOrAfter) conditions.push(blockOrAfter);
			} else if (!parsedCursor.flag && tailCond) {
				const falseTail = and(
					eq(migrationQuarantineRecords.blocking, false),
					tailCond,
				);
				if (falseTail) conditions.push(falseTail);
			}
		}

		const rows = await tx
			.select({
				id: migrationQuarantineRecords.id,
				runId: migrationQuarantineRecords.runId,
				stagingRecordId: migrationQuarantineRecords.stagingRecordId,
				entityKind: migrationQuarantineRecords.entityKind,
				reason: migrationQuarantineRecords.reason,
				blocking: migrationQuarantineRecords.blocking,
				fieldPath: migrationQuarantineRecords.fieldPath,
				message: migrationQuarantineRecords.message,
				suggestedFix: migrationQuarantineRecords.suggestedFix,
				resolution: migrationQuarantineRecords.resolution,
				createdAt: migrationQuarantineRecords.createdAt,
				sourceRowNumber: migrationStagingRecords.sourceRowNumber,
				sourceTable: migrationStagingRecords.sourceTable,
				rawJson: migrationStagingRecords.rawJson,
			})
			.from(migrationQuarantineRecords)
			.leftJoin(
				migrationStagingRecords,
				eq(
					migrationQuarantineRecords.stagingRecordId,
					migrationStagingRecords.id,
				),
			)
			.where(and(...conditions))
			.orderBy(
				desc(migrationQuarantineRecords.blocking),
				asc(migrationQuarantineRecords.createdAt),
				asc(migrationQuarantineRecords.id),
			)
			.limit(limit + 1);

		const openRows = await tx
			.select({ id: migrationQuarantineRecords.id })
			.from(migrationQuarantineRecords)
			.where(
				and(
					eq(migrationQuarantineRecords.organizationId, input.organizationId),
					inArray(migrationQuarantineRecords.runId, runIds),
					eq(migrationQuarantineRecords.resolution, "open"),
				),
			);

		const hasMore = rows.length > limit;
		const pageRows = hasMore ? rows.slice(0, limit) : rows;
		const lastRow = pageRows[pageRows.length - 1];
		const nextCursor =
			hasMore && lastRow
				? `${lastRow.blocking ? "1" : "0"}|${encodeTimestampIdCursor(lastRow.createdAt, lastRow.id)}`
				: null;

		const items: BundleQuarantineItem[] = pageRows.map((row) => ({
			id: row.id,
			runId: row.runId,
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
			rawPreview: buildRawPreview(row.rawJson),
		}));

		return {
			bundleId: input.bundleId,
			items,
			nextCursor,
			openCount: openRows.length,
		};
	};

	return input.tx
		? runRead(input.tx)
		: withTenantReadCtx(input.organizationId, runRead);
}

export async function resolveBundleQuarantine(input: {
	bundleId: string;
	organizationId: string;
	resolvedByUserId: string | null;
	body: BundleQuarantineResolveBody;
}): Promise<BundleQuarantineResolveResponse> {
	const detail = await getMigrationBundleDetail(
		input.bundleId,
		input.organizationId,
	);
	if (!detail) {
		throw new MigrationBundleNotFoundError("Пакет миграции не найден.");
	}
	const runIds = detail.sources
		.map((s) => s.runId)
		.filter((id): id is string => Boolean(id));
	if (runIds.length === 0) {
		throw new MigrationBundleValidationError(
			"В пакете нет таблиц с записями для разбора.",
		);
	}

	const quarantineIds = input.body.items.map((item) => item.quarantineId);
	const retryRunIds = new Set<string>();
	const retryQuarantineIds: string[] = [];
	let discardedCount = 0;
	let directResolvedCount = 0;
	const bundleSourceSystem =
		detail.bundle.detectedVendorCode ?? `bundle:${detail.bundle.id}`;

	await withTenantWriteCtx(input.organizationId, async (tx) => {
		const targetRows = await tx
			.select({
				qId: migrationQuarantineRecords.id,
				runId: migrationQuarantineRecords.runId,
				stagingRecordId: migrationQuarantineRecords.stagingRecordId,
				entityKind: migrationQuarantineRecords.entityKind,
				fieldPath: migrationQuarantineRecords.fieldPath,
				rawJson: migrationStagingRecords.rawJson,
				normalizedJson: migrationStagingRecords.normalizedJson,
				rawHash: migrationStagingRecords.rawHash,
				mappingJson: migrationRuns.mappingJson,
			})
			.from(migrationQuarantineRecords)
			.leftJoin(
				migrationStagingRecords,
				eq(
					migrationQuarantineRecords.stagingRecordId,
					migrationStagingRecords.id,
				),
			)
			.leftJoin(
				migrationRuns,
				eq(migrationQuarantineRecords.runId, migrationRuns.id),
			)
			.where(
				and(
					eq(migrationQuarantineRecords.organizationId, input.organizationId),
					inArray(migrationQuarantineRecords.runId, runIds),
					inArray(migrationQuarantineRecords.id, quarantineIds),
				),
			);

		const rowById = new Map(targetRows.map((r) => [r.qId, r]));
		const now = new Date();

		for (const actionItem of input.body.items) {
			const row = rowById.get(actionItem.quarantineId);
			if (!row) continue;

			if (actionItem.action === "discard" || actionItem.action === "keep_dente") {
				await tx
					.update(migrationQuarantineRecords)
					.set({
						resolution: "discarded",
						resolvedAt: now,
						resolvedByUserId: input.resolvedByUserId,
					})
					.where(
						and(
							eq(migrationQuarantineRecords.id, row.qId),
							eq(migrationQuarantineRecords.organizationId, input.organizationId),
						),
					);
				if (
					actionItem.action === "keep_dente" &&
					row.fieldPath === "delta_conflict" &&
					row.normalizedJson &&
					typeof row.normalizedJson.externalId === "string"
				) {
					await tx
						.update(migrationEntityLinks)
						.set({
							lastSyncedAt: now,
							...(row.rawHash ? { lastSyncedHash: row.rawHash } : {}),
							lastUpdatedByRunId: row.runId,
							updatedAt: now,
						})
						.where(
							and(
								eq(migrationEntityLinks.organizationId, input.organizationId),
								eq(migrationEntityLinks.entityKind, row.entityKind),
								eq(migrationEntityLinks.sourceSystem, bundleSourceSystem),
								eq(
									migrationEntityLinks.sourceEntityId,
									row.normalizedJson.externalId,
								),
							),
						);
				}
				discardedCount += 1;
				directResolvedCount += 1;
				continue;
			}

			if (!row.stagingRecordId) continue;

			const mergedRaw: Record<string, string> = {
				...(row.rawJson ?? {}),
				...(actionItem.patchedFields ?? {}),
			};
			let nextNormalized: Record<string, unknown> = {
				...(row.normalizedJson ?? {}),
				...(actionItem.patchedFields ?? {}),
			};
			if (row.mappingJson && row.mappingJson.columns.length > 0) {
				const cols = Object.keys(mergedRaw);
				const transformed = transformRow({
					entityKind: row.mappingJson.entityKind,
					columns: cols,
					row: cols.map((c) => mergedRaw[c] ?? ""),
					mapping: row.mappingJson.columns,
					dateHints: new Map(),
					confidenceThreshold: DEFAULT_CONFIDENCE_THRESHOLD,
				});
				nextNormalized = {
					...transformed.values,
					...(actionItem.patchedFields ?? {}),
				};
			}

			await tx
				.update(migrationStagingRecords)
				.set({
					rawJson: mergedRaw,
					normalizedJson: nextNormalized,
					status: "ready",
					updatedAt: now,
				})
				.where(
					and(
						eq(migrationStagingRecords.id, row.stagingRecordId),
						eq(migrationStagingRecords.organizationId, input.organizationId),
					),
				);

			retryRunIds.add(row.runId);
			retryQuarantineIds.push(row.qId);
		}
	});

	let importedCount = 0;

	for (const runId of retryRunIds) {
		const source = detail.sources.find((s) => s.runId === runId);
		await executeRunPhase({
			runId,
			organizationId: input.organizationId,
			sourceSystem: bundleSourceSystem,
			sourceName: source?.sourceKey ?? "quarantine_retry",
			dryRun: false,
			allowLlm: false,
			mappingOverrides: [],
			bundleEntityKind: source?.detectedEntityKind,
		});
		await finishRunPhase({
			runId,
			organizationId: input.organizationId,
			dryRun: false,
		});
	}

	if (retryQuarantineIds.length > 0) {
		importedCount = await withTenantWriteCtx(input.organizationId, async (tx) => {
			const retried = await tx
				.select({
					qId: migrationQuarantineRecords.id,
					stagingStatus: migrationStagingRecords.status,
				})
				.from(migrationQuarantineRecords)
				.leftJoin(
					migrationStagingRecords,
					eq(
						migrationQuarantineRecords.stagingRecordId,
						migrationStagingRecords.id,
					),
				)
				.where(
					and(
						eq(migrationQuarantineRecords.organizationId, input.organizationId),
						inArray(migrationQuarantineRecords.id, retryQuarantineIds),
					),
				);

			let loadedNow = 0;
			const now = new Date();
			for (const item of retried) {
				if (
					item.stagingStatus === "loaded" ||
					item.stagingStatus === "updated"
				) {
					await tx
						.update(migrationQuarantineRecords)
						.set({
							resolution: "resolved_imported",
							resolvedAt: now,
							resolvedByUserId: input.resolvedByUserId,
						})
						.where(
							and(
								eq(migrationQuarantineRecords.id, item.qId),
								eq(migrationQuarantineRecords.organizationId, input.organizationId),
							),
						);
					loadedNow += 1;
				}
			}
			return loadedNow;
		});
	}

	const remainingOpenCount = await withTenantReadCtx(
		input.organizationId,
		async (tx) => {
			const rows = await tx
				.select({ id: migrationQuarantineRecords.id })
				.from(migrationQuarantineRecords)
				.where(
					and(
						eq(migrationQuarantineRecords.organizationId, input.organizationId),
						inArray(migrationQuarantineRecords.runId, runIds),
						eq(migrationQuarantineRecords.resolution, "open"),
					),
				);
			return rows.length;
		},
	);

	const nextBundleStatus: MigrationBundleStatus =
		remainingOpenCount === 0 ? "completed" : "completed_with_quarantine";

	await withTenantWriteCtx(input.organizationId, async (tx) => {
		await tx
			.update(migrationBundles)
			.set({
				status: nextBundleStatus,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(migrationBundles.id, input.bundleId),
					eq(migrationBundles.organizationId, input.organizationId),
				),
			);
	});

	return {
		bundleId: input.bundleId,
		resolvedCount: directResolvedCount + importedCount,
		importedCount,
		discardedCount,
		remainingOpenCount,
		bundleStatus: nextBundleStatus,
	};
}
