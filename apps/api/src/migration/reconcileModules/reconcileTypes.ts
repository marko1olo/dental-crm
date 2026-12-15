import type { MigrationEntityKind } from "@dental/shared";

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

export interface StatusTally {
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

export interface MoneyAndBalancesTotals {
	/** Сумма всех денежных строк в стейджинге (нетто копейки, без начальных долгов). */
	stagedKopecks: bigint;
	loadedKopecks: bigint;
	quarantinedKopecks: bigint;
	/** Возвраты по стейджингу (модуль в копейках). */
	loadedRefundsAbsKopecks: bigint;
	/** Начальные авансы по стейджингу (копейки). */
	loadedAdvancesKopecks: bigint;
	/** Начальные долги по стейджингу (копейки). */
	loadedDebtsKopecks: bigint;
	/** Живая сумма из `payments.amount_kopecks` в PG18. */
	actualDbPaymentsSumKopecks: bigint;
	/** Живая сумма возвратов (`payments.status = 'refunded'`) в PG18. */
	actualDbRefundsAbsKopecks: bigint;
	/** Живая сумма авансов в PG18. */
	actualDbAdvancesKopecks: bigint;
	/** Живая сумма долгов в `patient_invoices` в PG18. */
	actualDbDebtsKopecks: bigint;
}

export interface RunReconciliationTotals {
	staged: number;
	loaded: number;
	updated: number;
	duplicate: number;
	quarantined: number;
	skipped: number;
	unresolved: number;
}

export interface ImagingBindingCounts {
	discoveredStudiesCount: number;
	linkedStudiesCount: number;
	unassignedStudiesCount: number;
}

export interface BundleRunMoneyRow {
	id: string;
	sourceAdvancesKopecks: bigint | null;
	sourceDebtsKopecks: bigint | null;
}

export interface BundleReconciliationRow {
	runId: string;
	generatedAt: Date;
	balanced: boolean;
	checksJson: import("@dental/shared").MigrationReconciliationCheck[];
	entityBreakdownJson: import("@dental/shared").MigrationEntityBreakdown[];
	sourceMoneyTotalKopecks: bigint | null;
	loadedMoneyTotalKopecks: bigint | null;
	quarantinedMoneyTotalKopecks: bigint | null;
}

export type EntityTallyMap = Map<MigrationEntityKind, StatusTally>;
