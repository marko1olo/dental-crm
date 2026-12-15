import { and, eq, sql } from "drizzle-orm";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	advanceDepositTaggings,
	migrationStagingRecords,
} from "../../db/schema.js";
import { parseBigIntText } from "./reconcileBundleAgg.pure.js";
import type { MoneyAndBalancesTotals } from "./reconcileTypes.js";

export async function computeMoneyAndBalanceTotals(
	runId: string,
	organizationId: string,
	dryRun: boolean,
): Promise<MoneyAndBalancesTotals> {
	const signedKopExpr = sql`coalesce(
		(${migrationStagingRecords.normalizedJson} ->> 'signedAmountKopecks')::numeric,
		case
			when (${migrationStagingRecords.normalizedJson} ->> 'paymentKind') = 'refund'
				or (${migrationStagingRecords.normalizedJson} ->> 'status') = 'refunded'
			then -abs((${migrationStagingRecords.normalizedJson} ->> 'amountKopecks')::numeric)
			else (${migrationStagingRecords.normalizedJson} ->> 'amountKopecks')::numeric
		end,
		0
	)`;
	const absKopExpr = sql`abs(${signedKopExpr})`;
	const kindExpr = sql`coalesce(${migrationStagingRecords.normalizedJson} ->> 'paymentKind', '')`;
	const statusExpr = sql`coalesce(${migrationStagingRecords.normalizedJson} ->> 'status', '')`;

	const loadedCond = sql`${migrationStagingRecords.status} in ('loaded','updated')`;
	const quarantinedCond = sql`${migrationStagingRecords.status} = 'quarantined'`;
	const debtCond = sql`${kindExpr} in ('opening_debt', 'debt')`;
	const advanceCond = sql`${kindExpr} in ('opening_advance', 'advance_writeoff')`;
	const refundCond = sql`not (${debtCond}) and not (${advanceCond}) and (${kindExpr} = 'refund' or ${statusExpr} = 'refunded' or (${signedKopExpr}) < 0)`;
	const paymentStreamCond = sql`not (${debtCond})`;

	return withTenantReadCtx(organizationId, async (tx) => {
		await tx.execute(sql`SET LOCAL work_mem = '32MB'`);
		await tx.execute(sql`SET LOCAL enable_nestloop = off`);
		const [stagingAgg] = await tx
			.select({
				stagedKopecks: sql<string>`coalesce(sum(case when ${paymentStreamCond} then ${signedKopExpr} else 0 end), 0)`,
				loadedKopecks: sql<string>`coalesce(sum(case when ${loadedCond} and ${paymentStreamCond} then ${signedKopExpr} else 0 end), 0)`,
				quarantinedKopecks: sql<string>`coalesce(sum(case when ${quarantinedCond} and ${paymentStreamCond} then ${signedKopExpr} else 0 end), 0)`,
				loadedRefundsAbsKopecks: sql<string>`coalesce(sum(case when ${loadedCond} and ${refundCond} then ${absKopExpr} else 0 end), 0)`,
				loadedAdvancesKopecks: sql<string>`coalesce(sum(case when ${loadedCond} and ${advanceCond} then ${absKopExpr} else 0 end), 0)`,
				loadedDebtsKopecks: sql<string>`coalesce(sum(case when ${loadedCond} and ${debtCond} then ${absKopExpr} else 0 end), 0)`,
			})
			.from(migrationStagingRecords)
			.where(
				and(
					eq(migrationStagingRecords.runId, runId),
					eq(migrationStagingRecords.organizationId, organizationId),
					eq(migrationStagingRecords.entityKind, "payment"),
				),
			);

		const stagedKopecks = parseBigIntText(stagingAgg?.stagedKopecks);
		const loadedKopecks = parseBigIntText(stagingAgg?.loadedKopecks);
		const quarantinedKopecks = parseBigIntText(stagingAgg?.quarantinedKopecks);
		const loadedRefundsAbsKopecks = parseBigIntText(
			stagingAgg?.loadedRefundsAbsKopecks,
		);
		const loadedAdvancesKopecks = parseBigIntText(
			stagingAgg?.loadedAdvancesKopecks,
		);
		const loadedDebtsKopecks = parseBigIntText(stagingAgg?.loadedDebtsKopecks);

		if (dryRun) {
			return {
				stagedKopecks,
				loadedKopecks,
				quarantinedKopecks,
				loadedRefundsAbsKopecks,
				loadedAdvancesKopecks,
				loadedDebtsKopecks,
				actualDbPaymentsSumKopecks: loadedKopecks,
				actualDbRefundsAbsKopecks: loadedRefundsAbsKopecks,
				actualDbAdvancesKopecks: loadedAdvancesKopecks,
				actualDbDebtsKopecks: loadedDebtsKopecks,
			};
		}

		const needsKindFilter =
			loadedAdvancesKopecks > 0n || loadedDebtsKopecks > 0n;
		const dbPaymentsRes = await tx.execute<{
			totalNetKopecks: string;
			refundsAbsKopecks: string;
			totalAdvancesKopecks: string;
		}>(
			needsKindFilter
				? sql`
					WITH staged AS MATERIALIZED (
						SELECT
							target_entity_id,
							max(coalesce(normalized_json ->> 'paymentKind', '')) AS payment_kind
						FROM migration_staging_records
						WHERE run_id = ${runId}
							AND organization_id = ${organizationId}
							AND entity_kind = 'payment'
							AND status in ('loaded', 'updated')
							AND target_entity_id is not null
						GROUP BY target_entity_id
					)
					SELECT
						coalesce(sum(case when s.payment_kind not in ('opening_debt', 'debt') then p.amount_kopecks else 0 end), 0)::text AS "totalNetKopecks",
						coalesce(sum(case when s.payment_kind not in ('opening_debt', 'debt') and p.status = 'refunded' then abs(p.amount_kopecks) else 0 end), 0)::text AS "refundsAbsKopecks",
						coalesce(sum(case when s.payment_kind in ('opening_advance', 'advance_writeoff') then p.amount_kopecks else 0 end), 0)::text AS "totalAdvancesKopecks"
					FROM staged s
					JOIN payments p
						ON p.id = s.target_entity_id
						AND p.organization_id = ${organizationId}
				`
				: sql`
					WITH staged AS MATERIALIZED (
						SELECT DISTINCT target_entity_id
						FROM migration_staging_records
						WHERE run_id = ${runId}
							AND organization_id = ${organizationId}
							AND entity_kind = 'payment'
							AND status in ('loaded', 'updated')
							AND target_entity_id is not null
					)
					SELECT
						coalesce(sum(p.amount_kopecks), 0)::text AS "totalNetKopecks",
						coalesce(sum(case when p.status = 'refunded' then abs(p.amount_kopecks) else 0 end), 0)::text AS "refundsAbsKopecks",
						'0'::text AS "totalAdvancesKopecks"
					FROM staged s
					JOIN payments p
						ON p.id = s.target_entity_id
						AND p.organization_id = ${organizationId}
				`,
		);
		const dbPayRow = dbPaymentsRes.rows[0];

		let dbTaggedAdvanceCount = 0n;
		if (loadedAdvancesKopecks > 0n) {
			const [tagged] = await tx
				.select({
					taggedSum: sql<string>`coalesce(sum(${advanceDepositTaggings.depositAmountKopecks}), 0)`,
				})
				.from(advanceDepositTaggings)
				.where(eq(advanceDepositTaggings.organizationId, organizationId));
			dbTaggedAdvanceCount = parseBigIntText(tagged?.taggedSum);
		}

		let actualDbDebtsKopecks = 0n;
		if (loadedDebtsKopecks > 0n) {
			const dbDebtsRes = await tx.execute<{ totalDebtsKopecks: string }>(sql`
				WITH staged_debts AS MATERIALIZED (
					SELECT DISTINCT target_entity_id
					FROM migration_staging_records
					WHERE run_id = ${runId}
						AND organization_id = ${organizationId}
						AND entity_kind = 'payment'
						AND status in ('loaded', 'updated')
						AND target_entity_id is not null
						AND coalesce(normalized_json ->> 'paymentKind', '') in ('opening_debt', 'debt')
				)
				SELECT coalesce(sum(pi.total_price_kopecks), 0)::text AS "totalDebtsKopecks"
				FROM staged_debts sd
				JOIN patient_invoices pi
					ON pi.id = sd.target_entity_id
					AND pi.organization_id = ${organizationId}
					AND pi.status = 'unpaid'
			`);
			actualDbDebtsKopecks = parseBigIntText(
				dbDebtsRes.rows[0]?.totalDebtsKopecks,
			);
		}

		const dbAdvancesSum = parseBigIntText(dbPayRow?.totalAdvancesKopecks);

		return {
			stagedKopecks,
			loadedKopecks,
			quarantinedKopecks,
			loadedRefundsAbsKopecks,
			loadedAdvancesKopecks,
			loadedDebtsKopecks,
			actualDbPaymentsSumKopecks: parseBigIntText(dbPayRow?.totalNetKopecks),
			actualDbRefundsAbsKopecks: parseBigIntText(dbPayRow?.refundsAbsKopecks),
			actualDbAdvancesKopecks:
				loadedAdvancesKopecks > 0n &&
				dbTaggedAdvanceCount < loadedAdvancesKopecks
					? dbTaggedAdvanceCount
					: dbAdvancesSum,
			actualDbDebtsKopecks,
		};
	});
}
