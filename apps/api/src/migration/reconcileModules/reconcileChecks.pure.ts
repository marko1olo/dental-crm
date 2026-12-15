import type {
	MigrationEntityBreakdown,
	MigrationReconciliationCheck,
} from "@dental/shared";
import { formatKopecksRu } from "@dental/shared";
import type {
	EntityTallyMap,
	ImagingBindingCounts,
	MoneyAndBalancesTotals,
	ReconcileInput,
	RunReconciliationTotals,
} from "./reconcileTypes.js";

export function summarizeEntityBreakdown(byEntity: EntityTallyMap): {
	totals: RunReconciliationTotals;
	entityBreakdown: MigrationEntityBreakdown[];
} {
	const totals: RunReconciliationTotals = {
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

	return { totals, entityBreakdown };
}

export function buildRunReconciliationChecks(params: {
	input: ReconcileInput;
	byEntity: EntityTallyMap;
	totals: RunReconciliationTotals;
	orphanCount: number;
	money: MoneyAndBalancesTotals;
	badIdentityCount: number | null;
	imaging: ImagingBindingCounts;
	quarantineDistinct: number;
}): MigrationReconciliationCheck[] {
	const {
		input,
		byEntity,
		totals,
		orphanCount,
		money,
		badIdentityCount,
		imaging,
		quarantineDistinct,
	} = params;
	const checks: MigrationReconciliationCheck[] = [];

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

	const paymentTally = byEntity.get("payment");
	if (paymentTally && paymentTally.total > 0) {
		if (
			input.sourceMoneyTotalKopecks !== null &&
			input.sourceMoneyTotalKopecks !== undefined
		) {
			const sourceMoneyKop = BigInt(Math.round(input.sourceMoneyTotalKopecks));
			const parseDiff = sourceMoneyKop - money.stagedKopecks;
			checks.push({
				code: "money_parse_completeness_kopecks",
				title:
					"Сумма разобранных платежей совпадает с суммой источника (до копейки)",
				expected: input.sourceMoneyTotalKopecks,
				actual: Number(money.stagedKopecks),
				passed: parseDiff === 0n,
				detail:
					parseDiff === 0n
						? `Сумма платежей источника ${formatKopecksRu(sourceMoneyKop)} разобрана до копейки.`
						: `Расхождение разбора: источник ${formatKopecksRu(sourceMoneyKop)}, стейджинг ${formatKopecksRu(money.stagedKopecks)}.`,
			});
		}

		const accountedKopecks = money.loadedKopecks + money.quarantinedKopecks;
		checks.push({
			code: "money_conservation_kopecks",
			title: "Загруженное плюс изолированное равно уложенному (до копейки)",
			expected: Number(money.stagedKopecks),
			actual: Number(input.dryRun ? money.stagedKopecks : accountedKopecks),
			passed: input.dryRun ? true : accountedKopecks === money.stagedKopecks,
			detail: input.dryRun
				? `Сухой прогон: подготовлено ${formatKopecksRu(money.stagedKopecks)}.`
				: `${formatKopecksRu(money.stagedKopecks)} распределены: загружено ${formatKopecksRu(money.loadedKopecks)}, карантин ${formatKopecksRu(money.quarantinedKopecks)}.`,
		});

		const dbDiff = money.actualDbPaymentsSumKopecks - money.loadedKopecks;
		checks.push({
			code: "money_load_conservation_kopecks",
			title: "Живая сумма в payments.amount_kopecks совпадает со стейджингом",
			expected: Number(money.loadedKopecks),
			actual: Number(money.actualDbPaymentsSumKopecks),
			passed: input.dryRun ? true : dbDiff === 0n,
			detail:
				dbDiff === 0n || input.dryRun
					? `В БД записано ровно ${formatKopecksRu(money.actualDbPaymentsSumKopecks)} (0 копеек расхождения).`
					: `Расхождение в таблице payments: ожидалось ${formatKopecksRu(money.loadedKopecks)}, в PG18 ${formatKopecksRu(money.actualDbPaymentsSumKopecks)}.`,
		});

		if (
			money.loadedRefundsAbsKopecks > 0n ||
			money.actualDbRefundsAbsKopecks > 0n
		) {
			const refundDiff =
				money.actualDbRefundsAbsKopecks - money.loadedRefundsAbsKopecks;
			checks.push({
				code: "refunds_conservation_kopecks",
				title: "Сверка возвратов (status = 'refunded', до копейки)",
				expected: Number(money.loadedRefundsAbsKopecks),
				actual: Number(money.actualDbRefundsAbsKopecks),
				passed: input.dryRun ? true : refundDiff === 0n,
				detail:
					refundDiff === 0n || input.dryRun
						? `Возвраты сошлись: ${formatKopecksRu(money.actualDbRefundsAbsKopecks)}.`
						: `Расхождение возвратов: ожидалось ${formatKopecksRu(money.loadedRefundsAbsKopecks)}, в БД ${formatKopecksRu(money.actualDbRefundsAbsKopecks)}.`,
			});
		}

		if (money.loadedAdvancesKopecks > 0n || money.actualDbAdvancesKopecks > 0n) {
			const advDiff =
				money.actualDbAdvancesKopecks - money.loadedAdvancesKopecks;
			checks.push({
				code: "opening_advances_conservation_kopecks",
				title: "Сверка начальных авансов пациентов (до копейки)",
				expected: Number(money.loadedAdvancesKopecks),
				actual: Number(money.actualDbAdvancesKopecks),
				passed: input.dryRun ? true : advDiff === 0n,
				detail:
					advDiff === 0n || input.dryRun
						? `Начальные авансы сошлись: ${formatKopecksRu(money.actualDbAdvancesKopecks)}.`
						: `Расхождение авансов: ожидалось ${formatKopecksRu(money.loadedAdvancesKopecks)}, в БД ${formatKopecksRu(money.actualDbAdvancesKopecks)}.`,
			});
		}

		if (money.loadedDebtsKopecks > 0n || money.actualDbDebtsKopecks > 0n) {
			const debtDiff = money.actualDbDebtsKopecks - money.loadedDebtsKopecks;
			checks.push({
				code: "opening_debts_conservation_kopecks",
				title: "Сверка начальных долгов пациентов (до копейки)",
				expected: Number(money.loadedDebtsKopecks),
				actual: Number(money.actualDbDebtsKopecks),
				passed: input.dryRun ? true : debtDiff === 0n,
				detail:
					debtDiff === 0n || input.dryRun
						? `Начальные долги сошлись: ${formatKopecksRu(money.actualDbDebtsKopecks)}.`
						: `Расхождение долгов: ожидалось ${formatKopecksRu(money.loadedDebtsKopecks)}, в БД ${formatKopecksRu(money.actualDbDebtsKopecks)}.`,
			});
		}
	}

	if (badIdentityCount !== null) {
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

	if (imaging.discoveredStudiesCount > 0) {
		checks.push({
			code: "imaging_integrity_check",
			title: "Целостность снимков и DICOM (linked + unassigned = discovered)",
			expected: imaging.discoveredStudiesCount,
			actual: imaging.linkedStudiesCount + imaging.unassignedStudiesCount,
			passed:
				imaging.discoveredStudiesCount ===
				imaging.linkedStudiesCount + imaging.unassignedStudiesCount,
			detail: `Обнаружено ${imaging.discoveredStudiesCount} снимков: привязано ${imaging.linkedStudiesCount}, в очереди разбора ${imaging.unassignedStudiesCount}.`,
		});
	}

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

	return checks;
}
