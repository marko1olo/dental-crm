import type {
	MigrationEntityBreakdown,
	MigrationEntityKind,
	MigrationReconciliationCheck,
} from "@dental/shared";
import { and, asc, count, eq, gt, inArray, sql } from "drizzle-orm";
import {
	type TenantDb,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../../db/rls.js";
import {
	imagingStudies,
	migrationBundleSources,
	migrationQuarantineRecords,
	migrationReconciliations,
	migrationRuns,
	migrationStagingRecords,
} from "../../db/schema.js";
import type {
	BundleReconciliationRow,
	BundleRunMoneyRow,
	EntityTallyMap,
	ImagingBindingCounts,
	StatusTally,
} from "./reconcileTypes.js";

const STAGING_KEYSET_PAGE_SIZE = 1000;

export async function tallyByStatus(
	runId: string,
	organizationId: string,
): Promise<EntityTallyMap> {
	const rows = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select({
				entityKind: migrationStagingRecords.entityKind,
				status: migrationStagingRecords.status,
				rows: count(),
			})
			.from(migrationStagingRecords)
			.where(
				and(
					eq(migrationStagingRecords.runId, runId),
					eq(migrationStagingRecords.organizationId, organizationId),
				),
			)
			.groupBy(
				migrationStagingRecords.entityKind,
				migrationStagingRecords.status,
			),
	);

	const result: EntityTallyMap = new Map<MigrationEntityKind, StatusTally>();
	for (const row of rows) {
		const tally =
			result.get(row.entityKind) ??
			({
				loaded: 0,
				updated: 0,
				duplicate: 0,
				quarantined: 0,
				skipped: 0,
				ready: 0,
				pending: 0,
				other: 0,
				total: 0,
			} satisfies StatusTally);

		const amount = Number(row.rows);
		switch (row.status) {
			case "loaded":
				tally.loaded += amount;
				break;
			case "updated":
				tally.updated += amount;
				break;
			case "duplicate":
				tally.duplicate += amount;
				break;
			case "quarantined":
				tally.quarantined += amount;
				break;
			case "skipped":
				tally.skipped += amount;
				break;
			case "ready":
				tally.ready += amount;
				break;
			case "pending":
			case "normalized":
			case "mapped":
				tally.pending += amount;
				break;
			default:
				tally.other += amount;
				break;
		}
		tally.total += amount;
		result.set(row.entityKind, tally);
	}
	return result;
}

export async function countOrphanLoadedRows(
	runId: string,
	organizationId: string,
): Promise<number> {
	const orphan = await withTenantReadCtx(organizationId, async (tx) => {
		const [found] = await tx
			.select({ rows: count() })
			.from(migrationStagingRecords)
			.where(
				and(
					eq(migrationStagingRecords.runId, runId),
					eq(migrationStagingRecords.organizationId, organizationId),
					sql`${migrationStagingRecords.status} in ('loaded','updated')`,
					sql`${migrationStagingRecords.targetEntityId} is null`,
				),
			);
		return found;
	});
	return Number(orphan?.rows ?? 0);
}

export async function countBadPatientIdentities(
	runId: string,
	organizationId: string,
): Promise<number> {
	const badIdentityRes = await withTenantReadCtx(organizationId, async (tx) => {
		await tx.execute(sql`SET LOCAL work_mem = '32MB'`);
		await tx.execute(sql`SET LOCAL enable_nestloop = off`);
		return tx.execute<{ badCount: number }>(sql`
			WITH staged_patients AS MATERIALIZED (
				SELECT DISTINCT target_entity_id
				FROM migration_staging_records
				WHERE run_id = ${runId}
					AND organization_id = ${organizationId}
					AND entity_kind = 'patient'
					AND status in ('loaded', 'updated')
					AND target_entity_id is not null
			)
			SELECT count(*)::int AS "badCount"
			FROM staged_patients sp
			JOIN patients p
				ON p.id = sp.target_entity_id
				AND p.organization_id = ${organizationId}
			WHERE trim(p.full_name) = '' OR position(chr(65533) in p.full_name) > 0
		`);
	});
	return Number(badIdentityRes.rows[0]?.badCount ?? 0);
}

export async function countImagingStudiesByBinding(
	runId: string,
	organizationId: string,
): Promise<ImagingBindingCounts> {
	const imagingRows = await withTenantReadCtx(organizationId, async (tx) =>
		tx
			.select({
				bindingStatus: imagingStudies.bindingStatus,
				cnt: count(),
			})
			.from(imagingStudies)
			.where(
				and(
					eq(imagingStudies.organizationId, organizationId),
					sql`${imagingStudies.id} in (
						select distinct target_entity_id
						from migration_staging_records
						where run_id = ${runId}
							and organization_id = ${organizationId}
							and entity_kind = 'unknown'
							and status in ('loaded', 'updated')
							and target_entity_id is not null
					)`,
				),
			)
			.groupBy(imagingStudies.bindingStatus),
	);

	let discoveredStudiesCount = 0;
	let linkedStudiesCount = 0;
	let unassignedStudiesCount = 0;
	for (const r of imagingRows) {
		const c = Number(r.cnt);
		discoveredStudiesCount += c;
		if (
			r.bindingStatus === "matched" ||
			r.bindingStatus === "auto_bound" ||
			r.bindingStatus === "manual_bound"
		) {
			linkedStudiesCount += c;
		} else {
			unassignedStudiesCount += c;
		}
	}
	return {
		discoveredStudiesCount,
		linkedStudiesCount,
		unassignedStudiesCount,
	};
}

export async function countBlockingQuarantineDistinct(
	runId: string,
	organizationId: string,
): Promise<number> {
	const quarantineRows = await withTenantReadCtx(organizationId, async (tx) => {
		const [found] = await tx
			.select({
				rows: sql<string>`count(distinct ${migrationQuarantineRecords.stagingRecordId})`,
			})
			.from(migrationQuarantineRecords)
			.where(
				and(
					eq(migrationQuarantineRecords.runId, runId),
					eq(migrationQuarantineRecords.organizationId, organizationId),
					eq(migrationQuarantineRecords.blocking, true),
				),
			);
		return found;
	});
	return Number(quarantineRows?.rows ?? 0);
}

export async function insertReconciliationRecord(params: {
	runId: string;
	organizationId: string;
	balanced: boolean;
	checks: MigrationReconciliationCheck[];
	entityBreakdown: MigrationEntityBreakdown[];
	sourceMoneyTotalKopecks: bigint | null;
	loadedMoneyTotalKopecks: bigint | null;
	quarantinedMoneyTotalKopecks: bigint | null;
}): Promise<void> {
	await withTenantWriteCtx(params.organizationId, async (tx) => {
		await tx.insert(migrationReconciliations).values({
			runId: params.runId,
			organizationId: params.organizationId,
			balanced: params.balanced,
			checksJson: params.checks,
			entityBreakdownJson: params.entityBreakdown,
			sourceMoneyTotalKopecks: params.sourceMoneyTotalKopecks,
			loadedMoneyTotalKopecks: params.loadedMoneyTotalKopecks,
			quarantinedMoneyTotalKopecks: params.quarantinedMoneyTotalKopecks,
		});
	});
}

export async function loadBundleSourceRunIds(
	bundleId: string,
	organizationId: string,
	tx?: TenantDb | undefined,
): Promise<string[]> {
	const loadSources = (dbTx: TenantDb) =>
		dbTx
			.select({ runId: migrationBundleSources.runId })
			.from(migrationBundleSources)
			.where(
				and(
					eq(migrationBundleSources.bundleId, bundleId),
					eq(migrationBundleSources.organizationId, organizationId),
				),
			);
	const sources = tx
		? await loadSources(tx)
		: await withTenantReadCtx(organizationId, loadSources);
	return sources.map((s) => s.runId).filter((id): id is string => Boolean(id));
}

export async function loadBundleReportRows(
	organizationId: string,
	runIds: readonly string[],
	tx?: TenantDb | undefined,
): Promise<{
	rows: BundleReconciliationRow[];
	runMoneyRows: BundleRunMoneyRow[];
	stagedPaymentRows: Array<{ normalizedJson: Record<string, unknown> | null }>;
}> {
	const runQuery = async (dbTx: TenantDb) => {
		const reconciliations = await dbTx
			.select()
			.from(migrationReconciliations)
			.where(
				and(
					eq(migrationReconciliations.organizationId, organizationId),
					inArray(migrationReconciliations.runId, [...runIds]),
				),
			);
		const runs = await dbTx
			.select({
				id: migrationRuns.id,
				sourceAdvancesKopecks: migrationRuns.sourceAdvancesKopecks,
				sourceDebtsKopecks: migrationRuns.sourceDebtsKopecks,
			})
			.from(migrationRuns)
			.where(
				and(
					eq(migrationRuns.organizationId, organizationId),
					inArray(migrationRuns.id, [...runIds]),
				),
			);

		const stagedPaymentRows: Array<{
			normalizedJson: Record<string, unknown> | null;
		}> = [];
		let lastId: string | null = null;
		for (;;) {
			const page: Array<{
				id: string;
				normalizedJson: Record<string, unknown> | null;
			}> = await dbTx
				.select({
					id: migrationStagingRecords.id,
					normalizedJson: migrationStagingRecords.normalizedJson,
				})
				.from(migrationStagingRecords)
				.where(
					and(
						eq(migrationStagingRecords.organizationId, organizationId),
						inArray(migrationStagingRecords.runId, [...runIds]),
						eq(migrationStagingRecords.entityKind, "payment"),
						inArray(migrationStagingRecords.status, ["loaded", "updated"]),
						sql`coalesce(${migrationStagingRecords.normalizedJson} ->> 'paymentKind', '') in ('advance_deposit', 'opening_advance', 'opening_debt', 'debt')`,
						...(lastId ? [gt(migrationStagingRecords.id, lastId)] : []),
					),
				)
				.orderBy(asc(migrationStagingRecords.id))
				.limit(STAGING_KEYSET_PAGE_SIZE);

			for (const item of page) {
				stagedPaymentRows.push({ normalizedJson: item.normalizedJson });
			}
			const tail = page[page.length - 1];
			if (!tail || page.length < STAGING_KEYSET_PAGE_SIZE) break;
			lastId = tail.id;
		}

		return { rows: reconciliations, runMoneyRows: runs, stagedPaymentRows };
	};

	return tx ? runQuery(tx) : withTenantReadCtx(organizationId, runQuery);
}
