import {
	type CisCurrencyCode,
	cisCurrencyCodeSchema,
	type ConsolidateMultiCurrencyInput,
	convertMinorUnitsByRateMicros,
	findCurrencySpec,
	formatMinorUnits,
	getCisCurrencyConfig,
	type RegulatoryProfile,
	type UpdateClinicCurrencyInput,
	type UpsertCurrencyExchangeSnapshotInput,
} from "@dental/shared";
import { and, desc, eq, lte } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	currencyExchangeSnapshots,
	organizations,
	payments,
} from "../../db/schema.js";
import { toBigIntKopecks } from "../../lib/moneyBigint.js";

export class CurrencyImmutableAfterTransactionsError extends Error {
	readonly statusCode = 409;
	readonly errorCode = "CurrencyImmutableAfterTransactions";

	constructor(currentCurrency: string, requestedCurrency: string) {
		super(
			`Нельзя изменить валюту клиники (${currentCurrency} -> ${requestedCurrency}) после проведения хотя бы одного платежа в леджере.`,
		);
		this.name = "CurrencyImmutableAfterTransactionsError";
	}
}

export class MissingExchangeSnapshotError extends Error {
	readonly statusCode = 422;
	readonly errorCode = "CurrencyExchangeRateMissing";

	constructor(baseCurrency: string, quoteCurrency: string, effectiveDate: string) {
		super(
			`Отсутствует курс конвертации ${baseCurrency}/${quoteCurrency} на дату ${effectiveDate}.`,
		);
		this.name = "MissingExchangeSnapshotError";
	}
}

export async function getClinicCurrencySettingsInTx(
	tx: TenantDb,
	organizationId: string,
) {
	const [org] = await tx
		.select({
			id: organizations.id,
			currencyCode: organizations.currencyCode,
			minorUnitDigits: organizations.minorUnitDigits,
			displayFractionDigits: organizations.displayFractionDigits,
			regulatoryProfile: organizations.regulatoryProfile,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	if (!org) {
		throw new Error("Организация не найдена.");
	}

	const [firstPayment] = await tx
		.select({ id: payments.id })
		.from(payments)
		.where(eq(payments.organizationId, organizationId))
		.limit(1);

	const parsedCis = cisCurrencyCodeSchema.safeParse(org.currencyCode);
	const cisCfg = parsedCis.success ? getCisCurrencyConfig(parsedCis.data) : null;
	const worldSpec = cisCfg ? null : findCurrencySpec(org.currencyCode);
	return {
		organizationId: org.id,
		currencyCode: org.currencyCode,
		minorUnitDigits: org.minorUnitDigits,
		displayFractionDigits: org.displayFractionDigits,
		regulatoryProfile: org.regulatoryProfile,
		currencyLocked: Boolean(firstPayment),
		symbol: cisCfg?.symbol ?? worldSpec?.symbol ?? org.currencyCode,
		fiscalProviderHint: cisCfg?.fiscalProviderHint ?? "Локальная фискализация / счёт",
		usesRfEgiszAndMdlp: cisCfg?.usesRfEgiszAndMdlp ?? false,
	};
}

export async function assertCurrencyChangeAllowedInTx(
	tx: TenantDb,
	organizationId: string,
	nextCurrencyCode: CisCurrencyCode,
): Promise<{ currentCurrencyCode: string; changed: boolean }> {
	const [org] = await tx
		.select({ currencyCode: organizations.currencyCode })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	if (!org) {
		throw new Error("Организация не найдена.");
	}

	if (org.currencyCode === nextCurrencyCode) {
		return { currentCurrencyCode: org.currencyCode, changed: false };
	}

	const [existingPayment] = await tx
		.select({ id: payments.id })
		.from(payments)
		.where(eq(payments.organizationId, organizationId))
		.limit(1);

	if (existingPayment) {
		throw new CurrencyImmutableAfterTransactionsError(
			org.currencyCode,
			nextCurrencyCode,
		);
	}

	return { currentCurrencyCode: org.currencyCode, changed: true };
}

export async function updateClinicCurrencyInTx(
	tx: TenantDb,
	organizationId: string,
	input: UpdateClinicCurrencyInput,
) {
	await assertCurrencyChangeAllowedInTx(tx, organizationId, input.currencyCode);
	const cfg = getCisCurrencyConfig(input.currencyCode);
	const minorUnitDigits = input.minorUnitDigits ?? cfg.minorUnitDigits;
	const displayFractionDigits =
		input.displayFractionDigits ?? cfg.displayFractionDigits;
	const regulatoryProfile: RegulatoryProfile =
		input.regulatoryProfile ?? cfg.defaultRegulatoryProfile;

	await tx
		.update(organizations)
		.set({
			currencyCode: input.currencyCode,
			minorUnitDigits,
			displayFractionDigits,
			regulatoryProfile,
			updatedAt: new Date(),
		})
		.where(eq(organizations.id, organizationId));

	return getClinicCurrencySettingsInTx(tx, organizationId);
}

export async function upsertCurrencyExchangeSnapshotInTx(
	tx: TenantDb,
	organizationId: string,
	input: UpsertCurrencyExchangeSnapshotInput,
) {
	const rateMicrosBig = toBigIntKopecks(input.rateMicros);
	const [saved] = await tx
		.insert(currencyExchangeSnapshots)
		.values({
			organizationId,
			baseCurrency: input.baseCurrency,
			quoteCurrency: input.quoteCurrency,
			rateMicros: rateMicrosBig,
			effectiveDate: input.effectiveDate,
			sourceCode: input.sourceCode,
		})
		.onConflictDoUpdate({
			target: [
				currencyExchangeSnapshots.organizationId,
				currencyExchangeSnapshots.baseCurrency,
				currencyExchangeSnapshots.quoteCurrency,
				currencyExchangeSnapshots.effectiveDate,
			],
			set: {
				rateMicros: rateMicrosBig,
				sourceCode: input.sourceCode,
			},
		})
		.returning();

	return saved;
}

export async function listCurrencyExchangeSnapshotsInTx(
	tx: TenantDb,
	organizationId: string,
) {
	return tx
		.select()
		.from(currencyExchangeSnapshots)
		.where(eq(currencyExchangeSnapshots.organizationId, organizationId))
		.orderBy(desc(currencyExchangeSnapshots.effectiveDate));
}

async function resolveRateMicrosInTx(
	tx: TenantDb,
	organizationId: string,
	fromCurrency: CisCurrencyCode,
	toCurrency: CisCurrencyCode,
	effectiveDate: string,
): Promise<bigint> {
	if (fromCurrency === toCurrency) {
		return 1_000_000n;
	}

	const [direct] = await tx
		.select({ rateMicros: currencyExchangeSnapshots.rateMicros })
		.from(currencyExchangeSnapshots)
		.where(
			and(
				eq(currencyExchangeSnapshots.organizationId, organizationId),
				eq(currencyExchangeSnapshots.baseCurrency, fromCurrency),
				eq(currencyExchangeSnapshots.quoteCurrency, toCurrency),
				lte(currencyExchangeSnapshots.effectiveDate, effectiveDate),
			),
		)
		.orderBy(desc(currencyExchangeSnapshots.effectiveDate))
		.limit(1);

	if (direct && direct.rateMicros > 0n) {
		return direct.rateMicros;
	}

	const [reverse] = await tx
		.select({ rateMicros: currencyExchangeSnapshots.rateMicros })
		.from(currencyExchangeSnapshots)
		.where(
			and(
				eq(currencyExchangeSnapshots.organizationId, organizationId),
				eq(currencyExchangeSnapshots.baseCurrency, toCurrency),
				eq(currencyExchangeSnapshots.quoteCurrency, fromCurrency),
				lte(currencyExchangeSnapshots.effectiveDate, effectiveDate),
			),
		)
		.orderBy(desc(currencyExchangeSnapshots.effectiveDate))
		.limit(1);

	if (reverse && reverse.rateMicros > 0n) {
		const rev = reverse.rateMicros;
		return (1_000_000_000_000n + rev / 2n) / rev;
	}

	throw new MissingExchangeSnapshotError(
		fromCurrency,
		toCurrency,
		effectiveDate,
	);
}

/**
 * Консолидирует выручку разнородных филиалов СНГ (например RUB + KZT + UZS)
 * в целевую валюту отчёта строго через `currency_exchange_snapshots.rate_micros` (без float-арифметики).
 */
export async function consolidateMultiCurrencyInTx(
	tx: TenantDb,
	organizationId: string,
	input: ConsolidateMultiCurrencyInput,
) {
	let totalTargetMinor = 0n;
	const lines: Array<{
		branchLabel: string;
		sourceCurrency: CisCurrencyCode;
		sourceAmountMinor: number;
		rateMicros: number;
		targetAmountMinor: number;
		formattedSource: string;
		formattedTarget: string;
	}> = [];

	for (const entry of input.entries) {
		const rateMicros = await resolveRateMicrosInTx(
			tx,
			organizationId,
			entry.currencyCode,
			input.targetCurrency,
			input.effectiveDate,
		);
		const convertedMinor = convertMinorUnitsByRateMicros(
			entry.amountMinor,
			rateMicros,
		);
		totalTargetMinor += convertedMinor;
		lines.push({
			branchLabel: entry.branchLabel,
			sourceCurrency: entry.currencyCode,
			sourceAmountMinor: entry.amountMinor,
			rateMicros: Number(rateMicros),
			targetAmountMinor: Number(convertedMinor),
			formattedSource: formatMinorUnits(entry.amountMinor, entry.currencyCode),
			formattedTarget: formatMinorUnits(convertedMinor, input.targetCurrency),
		});
	}

	return {
		targetCurrency: input.targetCurrency,
		effectiveDate: input.effectiveDate,
		totalTargetMinor: Number(totalTargetMinor),
		formattedTotalTarget: formatMinorUnits(
			totalTargetMinor,
			input.targetCurrency,
		),
		lines,
	};
}
