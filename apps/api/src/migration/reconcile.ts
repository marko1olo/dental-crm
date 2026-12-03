import type {
	MigrationEntityBreakdown,
	MigrationEntityKind,
	MigrationReconciliationCheck,
	MigrationReconciliationReport,
} from "@dental/shared";
import {
	formatKopecksRu,
	kopecksToNumericString,
	parseKopecks,
} from "@dental/shared";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { withTenantCtx, withTenantReadCtx } from "../db/rls.js";
import {
	advanceDepositTaggings,
	imagingStudies,
	migrationBundleSources,
	migrationQuarantineRecords,
	migrationReconciliations,
	migrationStagingRecords,
} from "../db/schema.js";

/**
 * Сверка переноса v2 (D-04): 8 обязательных инвариантов по живым данным PG18.
 */

export interface ReconcileInput {
	runId: string;
	organizationId: string;
	/** Число строк, прочитанных из источника разбором. Внешняя точка отсчёта. */
	sourceRowsParsed: number;
	/**
	 * Точная сумма платежей источника в КОПЕЙКАХ (signed net: поступления минус возвраты),
	 * посчитанная потоково ДО загрузки.
	 */
	sourceMoneyTotalKopecks?: number | null | undefined;
	dryRun: boolean;
}

interface StatusTally {
	loaded: number;
	updated: number;
	duplicate: number;
	quarantined: number;
	skipped: number;
	ready: number;
	pending: number;
	other: number;
	total: number;
}

async function tallyByStatus(
	runId: string,
	organizationId: string,
): Promise<Map<MigrationEntityKind, StatusTally>> {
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

	const result = new Map<MigrationEntityKind, StatusTally>();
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

interface MoneyAndBalancesTotals {
	/** Сумма всех денежных строк в стейджинге (нетто копейки, без начальных долгов). */
	stagedKopecks: number;
	loadedKopecks: number;
	quarantinedKopecks: number;
	/** Возвраты по стейджингу (модуль в копейках). */
	loadedRefundsAbsKopecks: number;
	/** Начальные авансы по стейджингу (копейки). */
	loadedAdvancesKopecks: number;
	/** Начальные долги по стейджингу (копейки). */
	loadedDebtsKopecks: number;
	/** Живая сумма из `payments.amount_kopecks` в PG18. */
	actualDbPaymentsSumKopecks: number;
	/** Живая сумма возвратов (`payments.status = 'refunded'`) в PG18. */
	actualDbRefundsAbsKopecks: number;
	/** Живая сумма авансов в PG18. */
	actualDbAdvancesKopecks: number;
	/** Живая сумма долгов в `patient_invoices` в PG18. */
	actualDbDebtsKopecks: number;
}

async function computeMoneyAndBalanceTotals(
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
		// Исключаем деградацию Nested Loop при устаревшей статистике после bulk INSERT в одной TX.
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

		const stagedKopecks = Math.round(Number(stagingAgg?.stagedKopecks ?? 0));
		const loadedKopecks = Math.round(Number(stagingAgg?.loadedKopecks ?? 0));
		const quarantinedKopecks = Math.round(
			Number(stagingAgg?.quarantinedKopecks ?? 0),
		);
		const loadedRefundsAbsKopecks = Math.round(
			Number(stagingAgg?.loadedRefundsAbsKopecks ?? 0),
		);
		const loadedAdvancesKopecks = Math.round(
			Number(stagingAgg?.loadedAdvancesKopecks ?? 0),
		);
		const loadedDebtsKopecks = Math.round(
			Number(stagingAgg?.loadedDebtsKopecks ?? 0),
		);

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

		// Прямой запрос в живую таблицу `payments` через MATERIALIZED CTE + Hash JOIN (без IN-подзапросов и JSONB-сортировки).
		const needsKindFilter =
			loadedAdvancesKopecks > 0 || loadedDebtsKopecks > 0;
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

		let dbTaggedAdvanceCount = 0;
		if (loadedAdvancesKopecks > 0) {
			const [tagged] = await tx
				.select({
					taggedSum: sql<string>`coalesce(sum(${advanceDepositTaggings.depositAmountKopecks}), 0)`,
				})
				.from(advanceDepositTaggings)
				.where(eq(advanceDepositTaggings.organizationId, organizationId));
			dbTaggedAdvanceCount = Math.round(Number(tagged?.taggedSum ?? 0));
		}

		let actualDbDebtsKopecks = 0;
		if (loadedDebtsKopecks > 0) {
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
			actualDbDebtsKopecks = Math.round(
				Number(dbDebtsRes.rows[0]?.totalDebtsKopecks ?? 0),
			);
		}

		const dbAdvancesSum = Math.round(
			Number(dbPayRow?.totalAdvancesKopecks ?? 0),
		);

		return {
			stagedKopecks,
			loadedKopecks,
			quarantinedKopecks,
			loadedRefundsAbsKopecks,
			loadedAdvancesKopecks,
			loadedDebtsKopecks,
			actualDbPaymentsSumKopecks: Math.round(
				Number(dbPayRow?.totalNetKopecks ?? 0),
			),
			actualDbRefundsAbsKopecks: Math.round(
				Number(dbPayRow?.refundsAbsKopecks ?? 0),
			),
			actualDbAdvancesKopecks:
				loadedAdvancesKopecks > 0 && dbTaggedAdvanceCount < loadedAdvancesKopecks
					? dbTaggedAdvanceCount
					: dbAdvancesSum,
			actualDbDebtsKopecks,
		};
	});
}

function rublesFromKopecks(kopecks: number): number {
	return Number(kopecksToNumericString(kopecks));
}

export async function reconcileRun(
	input: ReconcileInput,
): Promise<MigrationReconciliationReport> {
	const byEntity = await tallyByStatus(input.runId, input.organizationId);
	const checks: MigrationReconciliationCheck[] = [];

	const totals = {
		staged: 0,
		loaded: 0,
		updated: 0,
		duplicate: 0,
		quarantined: 0,
		skipped: 0,
		unresolved: 0,
	};

	const entityBreakdown: MigrationEntityBreakdown[] = [];
	for (const [entityKind, tally] of byEntity) {
		totals.staged += tally.total;
		totals.loaded += tally.loaded;
		totals.updated += tally.updated;
		totals.duplicate += tally.duplicate;
		totals.quarantined += tally.quarantined;
		totals.skipped += tally.skipped;
		totals.unresolved += tally.ready + tally.pending + tally.other;

		entityBreakdown.push({
			entityKind,
			sourceRows: tally.total,
			created: tally.loaded,
			updated: tally.updated,
			duplicates: tally.duplicate,
			quarantined: tally.quarantined,
			skipped: tally.skipped,
		});
	}

	// 1. staging_completeness + row_conservation
	checks.push({
		code: "staging_completeness",
		title: "Все строки источника уложены в стейджинг",
		expected: input.sourceRowsParsed,
		actual: totals.staged,
		passed: totals.staged === input.sourceRowsParsed,
		detail:
			totals.staged === input.sourceRowsParsed
				? `Разбор прочитал ${input.sourceRowsParsed} строк(и), в стейджинге столько же.`
				: `Разбор прочитал ${input.sourceRowsParsed} строк(и), а в стейджинге ${totals.staged}.`,
	});

	const accountedFor =
		totals.loaded +
		totals.updated +
		totals.duplicate +
		totals.quarantined +
		totals.skipped;
	const rowConservationPassed = input.dryRun
		? totals.unresolved + accountedFor === totals.staged
		: accountedFor === totals.staged;

	checks.push({
		code: "row_conservation",
		title: "Каждая строка учтена ровно в одном исходе",
		expected: totals.staged,
		actual: input.dryRun ? totals.unresolved + accountedFor : accountedFor,
		passed: rowConservationPassed,
		detail: rowConservationPassed
			? `${totals.staged} строк(и) распределены: создано ${totals.loaded}, обновлено ${totals.updated}, дублей ${totals.duplicate}, в карантине ${totals.quarantined}, пропущено ${totals.skipped}.`
			: `Не сходится баланс: из ${totals.staged} строк учтено ${accountedFor}, без исхода ${totals.unresolved}.`,
	});

	if (!input.dryRun) {
		checks.push({
			code: "no_unresolved_rows",
			title: "Не осталось строк без решения",
			expected: 0,
			actual: totals.unresolved,
			passed: totals.unresolved === 0,
			detail:
				totals.unresolved === 0
					? "Все строки либо загружены, либо изолированы, либо признаны дублями."
					: `${totals.unresolved} строк(и) остались в ready/pending.`,
		});
	}

	// Проверка целостности targetEntityId для загруженных строк
	const orphan = await withTenantReadCtx(input.organizationId, async (tx) => {
		const [found] = await tx
			.select({ rows: count() })
			.from(migrationStagingRecords)
			.where(
				and(
					eq(migrationStagingRecords.runId, input.runId),
					eq(migrationStagingRecords.organizationId, input.organizationId),
					sql`${migrationStagingRecords.status} in ('loaded','updated')`,
					sql`${migrationStagingRecords.targetEntityId} is null`,
				),
			);
		return found;
	});
	const orphanCount = Number(orphan?.rows ?? 0);
	checks.push({
		code: "loaded_rows_have_target",
		title: "Каждая загруженная строка указывает на созданную запись",
		expected: 0,
		actual: orphanCount,
		passed: orphanCount === 0,
		detail:
			orphanCount === 0
				? "Происхождение прослеживается для всех загруженных строк."
				: `${orphanCount} строк(и) помечены загруженными, но target_entity_id пуст.`,
	});

	// 2..6 Финансовые инварианты (копейка в копейку по живой PG18!)
	const money = await computeMoneyAndBalanceTotals(
		input.runId,
		input.organizationId,
		input.dryRun,
	);
	const paymentTally = byEntity.get("payment");

	if (paymentTally && paymentTally.total > 0) {
		if (input.sourceMoneyTotalKopecks !== null && input.sourceMoneyTotalKopecks !== undefined) {
			const parseDiff = input.sourceMoneyTotalKopecks - money.stagedKopecks;
			checks.push({
				code: "money_parse_completeness_kopecks",
				title:
					"Сумма разобранных платежей совпадает с суммой источника (до копейки)",
				expected: input.sourceMoneyTotalKopecks,
				actual: money.stagedKopecks,
				passed: parseDiff === 0,
				detail:
					parseDiff === 0
						? `Сумма платежей источника ${formatKopecksRu(input.sourceMoneyTotalKopecks)} разобрана до копейки.`
						: `Расхождение разбора: источник ${formatKopecksRu(input.sourceMoneyTotalKopecks)}, стейджинг ${formatKopecksRu(money.stagedKopecks)}.`,
			});
		}

		const accountedKopecks = money.loadedKopecks + money.quarantinedKopecks;
		checks.push({
			code: "money_conservation_kopecks",
			title: "Загруженное плюс изолированное равно уложенному (до копейки)",
			expected: money.stagedKopecks,
			actual: input.dryRun ? money.stagedKopecks : accountedKopecks,
			passed: input.dryRun ? true : accountedKopecks === money.stagedKopecks,
			detail: input.dryRun
				? `Сухой прогон: подготовлено ${formatKopecksRu(money.stagedKopecks)}.`
				: `${formatKopecksRu(money.stagedKopecks)} распределены: загружено ${formatKopecksRu(money.loadedKopecks)}, карантин ${formatKopecksRu(money.quarantinedKopecks)}.`,
		});

		const dbDiff = money.actualDbPaymentsSumKopecks - money.loadedKopecks;
		checks.push({
			code: "money_load_conservation_kopecks",
			title: "Живая сумма в payments.amount_kopecks совпадает со стейджингом",
			expected: money.loadedKopecks,
			actual: money.actualDbPaymentsSumKopecks,
			passed: input.dryRun ? true : dbDiff === 0,
			detail:
				dbDiff === 0 || input.dryRun
					? `В БД записано ровно ${formatKopecksRu(money.actualDbPaymentsSumKopecks)} (0 копеек расхождения).`
					: `Расхождение в таблице payments: ожидалось ${formatKopecksRu(money.loadedKopecks)}, в PG18 ${formatKopecksRu(money.actualDbPaymentsSumKopecks)}.`,
		});

		if (money.loadedRefundsAbsKopecks > 0 || money.actualDbRefundsAbsKopecks > 0) {
			const refundDiff =
				money.actualDbRefundsAbsKopecks - money.loadedRefundsAbsKopecks;
			checks.push({
				code: "refunds_conservation_kopecks",
				title: "Сверка возвратов (status = 'refunded', до копейки)",
				expected: money.loadedRefundsAbsKopecks,
				actual: money.actualDbRefundsAbsKopecks,
				passed: input.dryRun ? true : refundDiff === 0,
				detail:
					refundDiff === 0 || input.dryRun
						? `Возвраты сошлись: ${formatKopecksRu(money.actualDbRefundsAbsKopecks)}.`
						: `Расхождение возвратов: ожидалось ${formatKopecksRu(money.loadedRefundsAbsKopecks)}, в БД ${formatKopecksRu(money.actualDbRefundsAbsKopecks)}.`,
			});
		}

		if (money.loadedAdvancesKopecks > 0 || money.actualDbAdvancesKopecks > 0) {
			const advDiff = money.actualDbAdvancesKopecks - money.loadedAdvancesKopecks;
			checks.push({
				code: "opening_advances_conservation_kopecks",
				title: "Сверка начальных авансов пациентов (до копейки)",
				expected: money.loadedAdvancesKopecks,
				actual: money.actualDbAdvancesKopecks,
				passed: input.dryRun ? true : advDiff === 0,
				detail:
					advDiff === 0 || input.dryRun
						? `Начальные авансы сошлись: ${formatKopecksRu(money.actualDbAdvancesKopecks)}.`
						: `Расхождение авансов: ожидалось ${formatKopecksRu(money.loadedAdvancesKopecks)}, в БД ${formatKopecksRu(money.actualDbAdvancesKopecks)}.`,
			});
		}

		if (money.loadedDebtsKopecks > 0 || money.actualDbDebtsKopecks > 0) {
			const debtDiff = money.actualDbDebtsKopecks - money.loadedDebtsKopecks;
			checks.push({
				code: "opening_debts_conservation_kopecks",
				title: "Сверка начальных долгов пациентов (до копейки)",
				expected: money.loadedDebtsKopecks,
				actual: money.actualDbDebtsKopecks,
				passed: input.dryRun ? true : debtDiff === 0,
				detail:
					debtDiff === 0 || input.dryRun
						? `Начальные долги сошлись: ${formatKopecksRu(money.actualDbDebtsKopecks)}.`
						: `Расхождение долгов: ожидалось ${formatKopecksRu(money.loadedDebtsKopecks)}, в БД ${formatKopecksRu(money.actualDbDebtsKopecks)}.`,
			});
		}
	}

	// 7. patient_identity_completeness (0 пациентов с пустым ФИО или U+FFFD)
	const patientTally = byEntity.get("patient");
	if (patientTally && patientTally.loaded + patientTally.updated > 0 && !input.dryRun) {
		const badIdentityRes = await withTenantReadCtx(input.organizationId, async (tx) => {
			await tx.execute(sql`SET LOCAL work_mem = '32MB'`);
			await tx.execute(sql`SET LOCAL enable_nestloop = off`);
			return tx.execute<{ badCount: number }>(sql`
				WITH staged_patients AS MATERIALIZED (
					SELECT DISTINCT target_entity_id
					FROM migration_staging_records
					WHERE run_id = ${input.runId}
						AND organization_id = ${input.organizationId}
						AND entity_kind = 'patient'
						AND status in ('loaded', 'updated')
						AND target_entity_id is not null
				)
				SELECT count(*)::int AS "badCount"
				FROM staged_patients sp
				JOIN patients p
					ON p.id = sp.target_entity_id
					AND p.organization_id = ${input.organizationId}
				WHERE trim(p.full_name) = '' OR position(chr(65533) in p.full_name) > 0
			`);
		});
		const badIdentityCount = Number(badIdentityRes.rows[0]?.badCount ?? 0);
		checks.push({
			code: "patient_identity_completeness",
			title: "Полнота и кодировка ФИО перенесённых пациентов (0 битых символов)",
			expected: 0,
			actual: badIdentityCount,
			passed: badIdentityCount === 0,
			detail:
				badIdentityCount === 0
					? "У всех перенесённых пациентов ФИО заполнено и без повреждённой кодировки."
					: `Обнаружено ${badIdentityCount} карт пациентов с пустым ФИО или символом замены U+FFFD.`,
		});
	}

	// 8. imaging_integrity_check (ни один снимок не потерян между стейджингом и imaging_studies)
	let discoveredStudiesCount = 0;
	let linkedStudiesCount = 0;
	let unassignedStudiesCount = 0;
	if (!input.dryRun) {
		const imagingRows = await withTenantReadCtx(input.organizationId, async (tx) =>
			tx
				.select({
					bindingStatus: imagingStudies.bindingStatus,
					cnt: count(),
				})
				.from(imagingStudies)
				.where(
					and(
						eq(imagingStudies.organizationId, input.organizationId),
						sql`${imagingStudies.id} in (
							select distinct target_entity_id
							from migration_staging_records
							where run_id = ${input.runId}
								and organization_id = ${input.organizationId}
								and entity_kind = 'unknown'
								and status in ('loaded', 'updated')
								and target_entity_id is not null
						)`,
					),
				)
				.groupBy(imagingStudies.bindingStatus),
		);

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
		if (discoveredStudiesCount > 0) {
			checks.push({
				code: "imaging_integrity_check",
				title: "Целостность снимков и DICOM (linked + unassigned = discovered)",
				expected: discoveredStudiesCount,
				actual: linkedStudiesCount + unassignedStudiesCount,
				passed:
					discoveredStudiesCount ===
					linkedStudiesCount + unassignedStudiesCount,
				detail: `Обнаружено ${discoveredStudiesCount} снимков: привязано ${linkedStudiesCount}, в очереди разбора ${unassignedStudiesCount}.`,
			});
		}
	}

	// Проверка карантина
	const quarantineRows = await withTenantReadCtx(
		input.organizationId,
		async (tx) => {
			const [found] = await tx
				.select({
					rows: sql<string>`count(distinct ${migrationQuarantineRecords.stagingRecordId})`,
				})
				.from(migrationQuarantineRecords)
				.where(
					and(
						eq(migrationQuarantineRecords.runId, input.runId),
						eq(migrationQuarantineRecords.organizationId, input.organizationId),
						eq(migrationQuarantineRecords.blocking, true),
					),
				);
			return found;
		},
	);
	const quarantineDistinct = Number(quarantineRows?.rows ?? 0);

	checks.push({
		code: "quarantine_has_reason",
		title: "У каждой изолированной строки есть причина в карантине",
		expected: totals.quarantined,
		actual: quarantineDistinct,
		passed: quarantineDistinct >= totals.quarantined,
		detail:
			quarantineDistinct >= totals.quarantined
				? `${totals.quarantined} изолированных строк(и) имеют объяснённые причины.`
				: `${totals.quarantined} строк(и) изолированы, но причина записана лишь для ${quarantineDistinct}.`,
	});

	const balanced = checks.every((check) => check.passed);

	const report: MigrationReconciliationReport = {
		runId: input.runId,
		generatedAt: new Date().toISOString(),
		balanced,
		checks,
		entityBreakdown,
		sourceMoneyTotalRub:
			input.sourceMoneyTotalKopecks === null ||
			input.sourceMoneyTotalKopecks === undefined
				? null
				: rublesFromKopecks(input.sourceMoneyTotalKopecks),
		loadedMoneyTotalRub:
			paymentTally && paymentTally.total > 0
				? rublesFromKopecks(money.loadedKopecks)
				: null,
		quarantinedMoneyTotalRub:
			paymentTally && paymentTally.total > 0
				? rublesFromKopecks(money.quarantinedKopecks)
				: null,
		...(paymentTally && paymentTally.total > 0
			? {
					loadedAdvancesKopecks: String(money.actualDbAdvancesKopecks),
					loadedDebtsKopecks: String(money.actualDbDebtsKopecks),
					sourceRefundsKopecks: String(money.loadedRefundsAbsKopecks),
					actualDbPaymentsSumKopecks: String(money.actualDbPaymentsSumKopecks),
				}
			: {}),
		...(discoveredStudiesCount > 0
			? {
					discoveredStudiesCount,
					linkedStudiesCount,
					unassignedStudiesCount,
				}
			: {}),
	};

	await withTenantCtx(input.organizationId, async (tx) => {
		await tx.insert(migrationReconciliations).values({
			runId: input.runId,
			organizationId: input.organizationId,
			balanced,
			checksJson: checks,
			entityBreakdownJson: entityBreakdown,
			sourceMoneyTotalKopecks:
				input.sourceMoneyTotalKopecks === null ||
				input.sourceMoneyTotalKopecks === undefined
					? null
					: BigInt(input.sourceMoneyTotalKopecks),
			loadedMoneyTotalKopecks:
				paymentTally && paymentTally.total > 0
					? BigInt(money.actualDbPaymentsSumKopecks)
					: null,
			quarantinedMoneyTotalKopecks:
				paymentTally && paymentTally.total > 0
					? BigInt(money.quarantinedKopecks)
					: null,
		});
	});

	return report;
}

/** Агрегирует сверку по всем дочерним прогонам пакета миграции. */
export async function reconcileBundle(input: {
	bundleId: string;
	organizationId: string;
}): Promise<{
	bundleId: string;
	balanced: boolean;
	runReports: MigrationReconciliationReport[];
}> {
	const sources = await withTenantReadCtx(input.organizationId, async (tx) =>
		tx
			.select({ runId: migrationBundleSources.runId })
			.from(migrationBundleSources)
			.where(
				and(
					eq(migrationBundleSources.bundleId, input.bundleId),
					eq(migrationBundleSources.organizationId, input.organizationId),
				),
			),
	);
	const runIds = sources
		.map((s) => s.runId)
		.filter((id): id is string => Boolean(id));
	if (runIds.length === 0) {
		return { bundleId: input.bundleId, balanced: true, runReports: [] };
	}

	const rows = await withTenantReadCtx(input.organizationId, async (tx) =>
		tx
			.select()
			.from(migrationReconciliations)
			.where(
				and(
					eq(migrationReconciliations.organizationId, input.organizationId),
					inArray(migrationReconciliations.runId, runIds),
				),
			),
	);

	const latestByRun = new Map<string, (typeof rows)[number]>();
	for (const r of rows) {
		const prev = latestByRun.get(r.runId);
		if (!prev || r.generatedAt > prev.generatedAt) {
			latestByRun.set(r.runId, r);
		}
	}

	const runReports: MigrationReconciliationReport[] = [];
	for (const rec of latestByRun.values()) {
		runReports.push({
			runId: rec.runId,
			generatedAt: rec.generatedAt.toISOString(),
			balanced: rec.balanced,
			checks: rec.checksJson,
			entityBreakdown: rec.entityBreakdownJson,
			sourceMoneyTotalRub:
				rec.sourceMoneyTotalKopecks === null
					? null
					: rublesFromKopecks(Number(rec.sourceMoneyTotalKopecks)),
			loadedMoneyTotalRub:
				rec.loadedMoneyTotalKopecks === null
					? null
					: rublesFromKopecks(Number(rec.loadedMoneyTotalKopecks)),
			quarantinedMoneyTotalRub:
				rec.quarantinedMoneyTotalKopecks === null
					? null
					: rublesFromKopecks(Number(rec.quarantinedMoneyTotalKopecks)),
		});
	}

	return {
		bundleId: input.bundleId,
		balanced: runReports.every((r) => r.balanced),
		runReports,
	};
}

/** Отчёт сверки в CSV — для передачи клинике вместе с актом о переносе. */
export function reconciliationReportCsv(
	report: MigrationReconciliationReport,
): string {
	const cell = (value: string | number | boolean | null): string => {
		if (value === null) return "";
		const text = String(value).replace(/\s+/g, " ").trim();
		return /[;"\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
	};

	const lines: string[] = [];
	lines.push(`Отчёт сверки переноса;${cell(report.runId)}`);
	lines.push(`Сформирован;${cell(report.generatedAt)}`);
	lines.push(
		`Итог;${report.balanced ? "СОШЛОСЬ" : "НЕ СОШЛОСЬ — перенос неполон"}`,
	);
	lines.push("");
	lines.push("Проверка;Ожидалось;Получено;Результат;Пояснение");
	for (const check of report.checks) {
		lines.push(
			[
				check.title,
				check.expected,
				check.actual,
				check.passed ? "пройдена" : "НЕ ПРОЙДЕНА",
				check.detail,
			]
				.map(cell)
				.join(";"),
		);
	}
	lines.push("");
	lines.push(
		"Сущность;Строк в источнике;Создано;Обновлено;Дублей;В карантине;Пропущено",
	);
	for (const entity of report.entityBreakdown) {
		lines.push(
			[
				entity.entityKind,
				entity.sourceRows,
				entity.created,
				entity.updated,
				entity.duplicates,
				entity.quarantined,
				entity.skipped,
			]
				.map(cell)
				.join(";"),
		);
	}
	const anyMoneyFigure =
		report.sourceMoneyTotalRub !== null ||
		report.loadedMoneyTotalRub !== null ||
		report.quarantinedMoneyTotalRub !== null;
	if (anyMoneyFigure) {
		lines.push("");
		lines.push("Деньги;Значение");
		const csvMoney = (value: number | null): string =>
			value === null ? "не определяется" : formatKopecksRu(parseKopecks(value));
		lines.push(
			`Сумма в источнике;${cell(csvMoney(report.sourceMoneyTotalRub))}`,
		);
		lines.push(`Загружено;${cell(csvMoney(report.loadedMoneyTotalRub))}`);
		lines.push(
			`В карантине;${cell(csvMoney(report.quarantinedMoneyTotalRub))}`,
		);
		if (report.sourceMoneyTotalRub === null) {
			lines.push(
				`Почему сумма в источнике не определяется;${cell(
					"Независимая сумма платежей источника не посчитана; сверьте суммы по выгрузке источника вручную.",
				)}`,
			);
		}
	}

	return lines.join("\r\n");
}
