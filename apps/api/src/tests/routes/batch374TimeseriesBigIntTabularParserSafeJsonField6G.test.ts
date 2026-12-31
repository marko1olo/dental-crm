/**
 * batch374TimeseriesBigIntTabularParserSafeJsonField6G.test.ts
 *
 * Real PG18 + FORCE RLS (NOSUPERUSER NOBYPASSRLS) verification for Batch374:
 * 1. safeJson.ts: requireSafeKopecksNumber keeps the exact batch346 prefix and appends
 *    `(field: <name>)` on bigint overflow, while leaving toSafeKopecksNumber backward-compatible.
 * 2. documentTabularParser.ts: extractPriceAndTitleFromLine uses SSOT kopecksToRubles
 *    with exact kopek/boundary fidelity (Regex 1/2/3, 50 RUB / 10M RUB limits).
 * 3. financialTimeseriesBuilder.ts:
 *    - Day 1 empty clinic (0 rows) returns all-zero buckets (no NaN/null crashes).
 *    - Exact BigInt accumulators across revenue, cashInflow, depositRealized, expenses,
 *      netProfit, and previousPeriod reject ±(2^53+1) with exact RangeError field names.
 *    - Paired positive refunded candidate at 9007199254740993n + -2n counter-entry nets
 *      to exact 9007199254740991 (kills Number() pre-BigInt rounding drift).
 *    - Mixed bucket (paid + deposit + advance topup + paired refund + partial refund +
 *      expense + stornoed expense) computes exact numbers under NOSUPERUSER NOBYPASSRLS.
 *    - Cross-tenant FORCE RLS probe returns zero rows/amounts.
 *    - 3-timezone midnight boundary (Europe/Moscow, Europe/Samara, Asia/Vladivostok)
 *      for both payments and ISO `metadata.expenseDate` (Z / offset vs pure YYYY-MM-DD).
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { requireSafeKopecksNumber, toSafeKopecksNumber } from "../../core/safeJson.js";
import { endPool } from "../../db/client.js";
import {
	cashBoxes,
	cashOperations,
	organizations,
	patients,
	payments,
} from "../../db/schema.js";
import { extractPriceAndTitleFromLine } from "../../services/ai/pricelistIngest/documentTabularParser.js";
import { buildFinancialTimeseries } from "../../services/reports/managerReports/financialTimeseriesBuilder.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "batch374TimeseriesTabularSafeJson";
const ORG_EMPTY = fixtureUuid(NS, 1);
const ORG_MIXED = fixtureUuid(NS, 2);
const ORG_FOREIGN = fixtureUuid(NS, 3);
const ORG_REV_OVER = fixtureUuid(NS, 4);
const ORG_PAIRED_EXACT = fixtureUuid(NS, 5);
const ORG_EXP_OVER = fixtureUuid(NS, 6);
const ORG_INFLOW_OVER = fixtureUuid(NS, 7);
const ORG_PREV_OVER = fixtureUuid(NS, 8);
const ORG_NET_OVER = fixtureUuid(NS, 9);
const ORG_TZ = fixtureUuid(NS, 10);

const ALL_ORGS = [
	ORG_EMPTY,
	ORG_MIXED,
	ORG_FOREIGN,
	ORG_REV_OVER,
	ORG_PAIRED_EXACT,
	ORG_EXP_OVER,
	ORG_INFLOW_OVER,
	ORG_PREV_OVER,
	ORG_NET_OVER,
	ORG_TZ,
] as const;

const MAX_SAFE_BIG = BigInt(Number.MAX_SAFE_INTEGER); // 9007199254740991n
const OVER_SAFE_POS = MAX_SAFE_BIG + 2n; // 9007199254740993n
const OVER_SAFE_NEG = -OVER_SAFE_POS; // -9007199254740993n

async function seedClinicWithPatient(
	orgId: string,
	name: string,
	slotBase: number,
): Promise<{ patientId: string; boxId: string }> {
	const patientId = fixtureUuid(NS, slotBase + 1);
	const boxId = fixtureUuid(NS, slotBase + 2);
	await withFixtureTenant(orgId, async (tx) => {
		await tx.insert(organizations).values({ id: orgId, name });
		await tx.insert(patients).values({
			id: patientId,
			organizationId: orgId,
			fullName: `Пациент ${name}`,
		});
		await tx.insert(cashBoxes).values({
			id: boxId,
			organizationId: orgId,
			name: `Касса ${name}`,
			type: "main",
			balanceKopecks: 0n,
		});
	});
	return { patientId, boxId };
}

describe("Batch374: financialTimeseries BigInt, tabular parser SSOT, safeJson field (PG18 + FORCE RLS)", () => {
	before(async () => {
		await purgeFixtureOrganizations([...ALL_ORGS]);
		await withFixtureTenant(ORG_EMPTY, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_EMPTY, name: "B374 Empty Day 1" });
		});
		await withFixtureTenant(ORG_FOREIGN, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_FOREIGN, name: "B374 Foreign" });
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([...ALL_ORGS]);
		await endPool();
	});

	it("1. safeJson preserves batch346 prefix and appends (field: <name>) in requireSafeKopecksNumber only", () => {
		assert.equal(requireSafeKopecksNumber(null, "nullable"), 0);
		assert.equal(requireSafeKopecksNumber(undefined, "undef"), 0);
		assert.equal(requireSafeKopecksNumber(MAX_SAFE_BIG, "maxSafe"), Number.MAX_SAFE_INTEGER);
		assert.equal(requireSafeKopecksNumber(-MAX_SAFE_BIG, "minSafe"), Number.MIN_SAFE_INTEGER);

		assert.throws(
			() => requireSafeKopecksNumber(OVER_SAFE_POS, "timeseries.revenueKopecks"),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message ===
					`Kopecks bigint out of safe integer range: ${OVER_SAFE_POS} (field: timeseries.revenueKopecks)`,
		);
		assert.throws(
			() => requireSafeKopecksNumber(OVER_SAFE_NEG, "timeseries.netProfitKopecks"),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message ===
					`Kopecks bigint out of safe integer range: ${OVER_SAFE_NEG} (field: timeseries.netProfitKopecks)`,
		);
		assert.throws(
			() => requireSafeKopecksNumber(Number.NaN, "timeseries.cashInflowKopecks"),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message.includes("timeseries.cashInflowKopecks"),
		);
		assert.throws(
			() => requireSafeKopecksNumber(12.34, "timeseries.expensesKopecks"),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message.includes("timeseries.expensesKopecks"),
		);
		assert.throws(
			() => requireSafeKopecksNumber(Number.MAX_SAFE_INTEGER + 1, "timeseries.previousPeriodKopecks"),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message.includes("timeseries.previousPeriodKopecks"),
		);

		// toSafeKopecksNumber stays untouched for backward compatibility
		assert.throws(
			() => toSafeKopecksNumber(OVER_SAFE_POS),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message === `Kopecks bigint out of safe integer range: ${OVER_SAFE_POS}`,
		);
	});

	it("2. documentTabularParser uses kopecksToRubles with exact kopeks and boundary limits", () => {
		const r1 = extractPriceAndTitleFromLine("Лечение кариеса 4 500,50 руб");
		assert.equal(r1.priceKopecks, 450050);
		assert.equal(r1.priceRub, 4500.5);
		assert.equal(r1.cleanTitleWithoutPrice, "Лечение кариеса");

		const r1Small = extractPriceAndTitleFromLine("Анестезия 49.99 руб");
		assert.equal(r1Small.priceKopecks, 4999);
		assert.equal(r1Small.priceRub, 49.99);

		const r1Max = extractPriceAndTitleFromLine("Комплекс 10 000 000.00 руб");
		assert.equal(r1Max.priceKopecks, 1_000_000_000);
		assert.equal(r1Max.priceRub, 10_000_000);

		const r1Over = extractPriceAndTitleFromLine("Комплекс 10 000 000.01 руб");
		assert.equal(r1Over.priceKopecks, 0);
		assert.equal(r1Over.priceRub, 0);

		const r2 = extractPriceAndTitleFromLine("Осмотр врача 1 500 р");
		assert.equal(r2.priceKopecks, 150000);
		assert.equal(r2.priceRub, 1500);

		const r3 = extractPriceAndTitleFromLine("Коронка\t18 000.75");
		assert.equal(r3.priceKopecks, 1_800_075);
		assert.equal(r3.priceRub, 18000.75);

		// Regex 3 integer without currency rejects < MIN_VALID_PRICE_KOPECKS (50 RUB)
		const r3IntTooLow = extractPriceAndTitleFromLine("Шприц\t49");
		assert.equal(r3IntTooLow.priceKopecks, 0);
		assert.equal(r3IntTooLow.priceRub, 0);

		const r3IntOk = extractPriceAndTitleFromLine("Коронка\t18 000");
		assert.equal(r3IntOk.priceKopecks, 1_800_000);
		assert.equal(r3IntOk.priceRub, 18000);
	});

	it("3. Day 1 empty clinic returns zero buckets without errors under FORCE RLS", async () => {
		const res = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_EMPTY },
			(tx) =>
				buildFinancialTimeseries(tx, {
					organizationId: ORG_EMPTY,
					from: new Date("2026-10-01T00:00:00.000+03:00"),
					to: new Date("2026-10-03T23:59:59.999+03:00"),
					timeZone: "Europe/Moscow",
					granularity: "day",
				}),
		);
		assert.equal(res.granularity, "day");
		assert.equal(res.timeseries.length, 3);
		for (const pt of res.timeseries) {
			assert.equal(pt.revenueKopecks, 0);
			assert.equal(pt.cashInflowKopecks, 0);
			assert.equal(pt.depositRealizedKopecks, 0);
			assert.equal(pt.expensesKopecks, 0);
			assert.equal(pt.netProfitKopecks, 0);
			assert.equal(pt.previousPeriodKopecks, 0);
			assert.equal(pt.paymentsCount, 0);
		}
	});

	it("4. Mixed paid, deposit, advance, paired refund, partial refund, expense, and storno match under FORCE RLS", async () => {
		const { patientId, boxId } = await seedClinicWithPatient(ORG_MIXED, "Mixed", 100);
		const dayTs = new Date("2026-11-10T10:00:00.000Z");
		const pairedOrigId = fixtureUuid(NS, 110);
		const stornoOrigId = fixtureUuid(NS, 111);

		await withFixtureTenant(ORG_MIXED, async (tx) => {
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 112),
					organizationId: ORG_MIXED,
					patientId,
					amountKopecks: 150_000n,
					method: "card",
					status: "paid",
					paidAt: dayTs,
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 113),
					organizationId: ORG_MIXED,
					patientId,
					amountKopecks: 50_000n,
					method: "family_wallet",
					status: "paid",
					paidAt: dayTs,
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 114),
					organizationId: ORG_MIXED,
					patientId,
					amountKopecks: 30_000n,
					method: "cash",
					status: "paid",
					paidAt: dayTs,
					fiscalReceipt: { isPersonalAdvanceTopup: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: pairedOrigId,
					organizationId: ORG_MIXED,
					patientId,
					amountKopecks: 80_000n,
					method: "cash",
					status: "refunded",
					paidAt: dayTs,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 115),
					organizationId: ORG_MIXED,
					patientId,
					parentPaymentId: pairedOrigId,
					amountKopecks: -80_000n,
					method: "cash",
					status: "refunded",
					paidAt: dayTs,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 116),
					organizationId: ORG_MIXED,
					patientId,
					amountKopecks: -25_000n,
					method: "card",
					status: "refunded",
					paidAt: dayTs,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
			]);

			await tx.insert(cashOperations).values([
				{
					id: fixtureUuid(NS, 117),
					organizationId: ORG_MIXED,
					cashBoxId: boxId,
					operationType: "expense",
					amountKopecks: 40_000n,
					createdAt: dayTs,
					metadata: { expenseDate: "2026-11-10" },
				},
				{
					id: stornoOrigId,
					organizationId: ORG_MIXED,
					cashBoxId: boxId,
					operationType: "expense",
					amountKopecks: 99_999n,
					createdAt: dayTs,
					metadata: { expenseDate: "2026-11-10" },
				},
				{
					id: fixtureUuid(NS, 118),
					organizationId: ORG_MIXED,
					cashBoxId: boxId,
					operationType: "expense",
					amountKopecks: 99_999n,
					createdAt: dayTs,
					metadata: {
						expenseDate: "2026-11-10",
						isStorno: true,
						originalCashOperationId: stornoOrigId,
					},
				},
			]);
		});

		const ownRes = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_MIXED },
			(tx) =>
				buildFinancialTimeseries(tx, {
					organizationId: ORG_MIXED,
					from: new Date("2026-11-10T00:00:00.000+03:00"),
					to: new Date("2026-11-10T23:59:59.999+03:00"),
					timeZone: "Europe/Moscow",
					granularity: "day",
				}),
		);
		assert.equal(ownRes.timeseries.length, 1);
		const pt = ownRes.timeseries[0];
		assert.ok(pt);
		assert.equal(pt.bucketKey, "2026-11-10");
		assert.equal(pt.revenueKopecks, 175_000);
		assert.equal(pt.depositRealizedKopecks, 50_000);
		assert.equal(pt.cashInflowKopecks, 155_000);
		assert.equal(pt.expensesKopecks, 40_000);
		assert.equal(pt.netProfitKopecks, 135_000);
		assert.equal(pt.paymentsCount, 4);

		const foreignRes = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_FOREIGN },
			(tx) =>
				buildFinancialTimeseries(tx, {
					organizationId: ORG_MIXED,
					from: new Date("2026-11-10T00:00:00.000+03:00"),
					to: new Date("2026-11-10T23:59:59.999+03:00"),
					timeZone: "Europe/Moscow",
					granularity: "day",
				}),
		);
		assert.equal(foreignRes.timeseries[0]?.revenueKopecks, 0);
		assert.equal(foreignRes.timeseries[0]?.cashInflowKopecks, 0);
		assert.equal(foreignRes.timeseries[0]?.expensesKopecks, 0);
	});

	it("5. BigInt accumulators avoid Number() rounding on paired 9007199254740993n and throw exact RangeError field names", async () => {
		const dayTs = new Date("2026-11-15T10:00:00.000Z");
		const prevTs = new Date("2026-11-14T10:00:00.000Z");
		const range = {
			from: new Date("2026-11-15T00:00:00.000Z"),
			to: new Date("2026-11-15T23:59:59.999Z"),
			timeZone: "Europe/Moscow",
			granularity: "day" as const,
		};

		// A. Paired positive refunded candidate 9007199254740993n + -2n => exact 9007199254740991
		// (With raw Number(), 9007199254740993n rounds to 9007199254740992 -> 9007199254740990!)
		const pairedSeed = await seedClinicWithPatient(ORG_PAIRED_EXACT, "PairedExact", 200);
		const pairedOrigId = fixtureUuid(NS, 210);
		await withFixtureTenant(ORG_PAIRED_EXACT, async (tx) => {
			await tx.insert(payments).values([
				{
					id: pairedOrigId,
					organizationId: ORG_PAIRED_EXACT,
					patientId: pairedSeed.patientId,
					amountKopecks: OVER_SAFE_POS,
					method: "card",
					status: "refunded",
					paidAt: dayTs,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 211),
					organizationId: ORG_PAIRED_EXACT,
					patientId: pairedSeed.patientId,
					parentPaymentId: pairedOrigId,
					amountKopecks: -2n,
					method: "card",
					status: "refunded",
					paidAt: dayTs,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
			]);
		});
		const pairedRes = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_PAIRED_EXACT },
			(tx) => buildFinancialTimeseries(tx, { organizationId: ORG_PAIRED_EXACT, ...range }),
		);
		assert.equal(pairedRes.timeseries[0]?.revenueKopecks, Number.MAX_SAFE_INTEGER);
		assert.equal(pairedRes.timeseries[0]?.cashInflowKopecks, Number.MAX_SAFE_INTEGER);

		// B. Revenue overflow: MAX_SAFE + 2n
		const revSeed = await seedClinicWithPatient(ORG_REV_OVER, "RevOver", 220);
		await withFixtureTenant(ORG_REV_OVER, async (tx) => {
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 230),
					organizationId: ORG_REV_OVER,
					patientId: revSeed.patientId,
					amountKopecks: MAX_SAFE_BIG,
					method: "card",
					status: "paid",
					paidAt: dayTs,
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 231),
					organizationId: ORG_REV_OVER,
					patientId: revSeed.patientId,
					amountKopecks: 2n,
					method: "card",
					status: "paid",
					paidAt: dayTs,
					clientMutationId: generateUuidV7(),
				},
			]);
		});
		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole({ tenantId: ORG_REV_OVER }, (tx) =>
					buildFinancialTimeseries(tx, { organizationId: ORG_REV_OVER, ...range }),
				),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message ===
					`Kopecks bigint out of safe integer range: ${OVER_SAFE_POS} (field: timeseries.revenueKopecks)`,
		);

		// C. Advance top-up cashInflow overflow (revenue stays 0n)
		const inflowSeed = await seedClinicWithPatient(ORG_INFLOW_OVER, "InflowOver", 240);
		await withFixtureTenant(ORG_INFLOW_OVER, async (tx) => {
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 250),
					organizationId: ORG_INFLOW_OVER,
					patientId: inflowSeed.patientId,
					amountKopecks: MAX_SAFE_BIG,
					method: "cash",
					status: "paid",
					paidAt: dayTs,
					fiscalReceipt: { isPersonalAdvanceTopup: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 251),
					organizationId: ORG_INFLOW_OVER,
					patientId: inflowSeed.patientId,
					amountKopecks: 2n,
					method: "cash",
					status: "paid",
					paidAt: dayTs,
					fiscalReceipt: { isPersonalAdvanceTopup: true },
					clientMutationId: generateUuidV7(),
				},
			]);
		});
		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole({ tenantId: ORG_INFLOW_OVER }, (tx) =>
					buildFinancialTimeseries(tx, { organizationId: ORG_INFLOW_OVER, ...range }),
				),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message ===
					`Kopecks bigint out of safe integer range: ${OVER_SAFE_POS} (field: timeseries.cashInflowKopecks)`,
		);

		// D. Expenses overflow
		const expSeed = await seedClinicWithPatient(ORG_EXP_OVER, "ExpOver", 260);
		await withFixtureTenant(ORG_EXP_OVER, async (tx) => {
			await tx.insert(cashOperations).values([
				{
					id: fixtureUuid(NS, 270),
					organizationId: ORG_EXP_OVER,
					cashBoxId: expSeed.boxId,
					operationType: "expense",
					amountKopecks: MAX_SAFE_BIG,
					createdAt: dayTs,
					metadata: { expenseDate: "2026-11-15" },
				},
				{
					id: fixtureUuid(NS, 271),
					organizationId: ORG_EXP_OVER,
					cashBoxId: expSeed.boxId,
					operationType: "expense",
					amountKopecks: 2n,
					createdAt: dayTs,
					metadata: { expenseDate: "2026-11-15" },
				},
			]);
		});
		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole({ tenantId: ORG_EXP_OVER }, (tx) =>
					buildFinancialTimeseries(tx, { organizationId: ORG_EXP_OVER, ...range }),
				),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message ===
					`Kopecks bigint out of safe integer range: ${OVER_SAFE_POS} (field: timeseries.expensesKopecks)`,
		);

		// E. Previous period overflow
		const prevSeed = await seedClinicWithPatient(ORG_PREV_OVER, "PrevOver", 280);
		await withFixtureTenant(ORG_PREV_OVER, async (tx) => {
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 290),
					organizationId: ORG_PREV_OVER,
					patientId: prevSeed.patientId,
					amountKopecks: MAX_SAFE_BIG,
					method: "cash",
					status: "paid",
					paidAt: prevTs,
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 291),
					organizationId: ORG_PREV_OVER,
					patientId: prevSeed.patientId,
					amountKopecks: 2n,
					method: "cash",
					status: "paid",
					paidAt: prevTs,
					clientMutationId: generateUuidV7(),
				},
			]);
		});
		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole({ tenantId: ORG_PREV_OVER }, (tx) =>
					buildFinancialTimeseries(tx, { organizationId: ORG_PREV_OVER, ...range }),
				),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message ===
					`Kopecks bigint out of safe integer range: ${OVER_SAFE_POS} (field: timeseries.previousPeriodKopecks)`,
		);

		// F. Net profit overflow (safe negative revenue -500n, safe expense 9007199254740990n => -9007199254741490n)
		const netSeed = await seedClinicWithPatient(ORG_NET_OVER, "NetOver", 300);
		await withFixtureTenant(ORG_NET_OVER, async (tx) => {
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 310),
				organizationId: ORG_NET_OVER,
				patientId: netSeed.patientId,
				amountKopecks: -500n,
				method: "cash",
				status: "refunded",
				paidAt: dayTs,
				fiscalReceipt: { operationType: "income_return" },
				clientMutationId: generateUuidV7(),
			});
			await tx.insert(cashOperations).values({
				id: fixtureUuid(NS, 311),
				organizationId: ORG_NET_OVER,
				cashBoxId: netSeed.boxId,
				operationType: "expense",
				amountKopecks: MAX_SAFE_BIG - 1n,
				createdAt: dayTs,
				metadata: { expenseDate: "2026-11-15" },
			});
		});
		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole({ tenantId: ORG_NET_OVER }, (tx) =>
					buildFinancialTimeseries(tx, { organizationId: ORG_NET_OVER, ...range }),
				),
			(err: unknown) =>
				err instanceof RangeError &&
				err.message ===
					`Kopecks bigint out of safe integer range: ${-500n - (MAX_SAFE_BIG - 1n)} (field: timeseries.netProfitKopecks)`,
		);
	});

	it("6. ISO metadata.expenseDate (Z/offset) and pure YYYY-MM-DD respect midnight across 3 timezones", async () => {
		const { patientId, boxId } = await seedClinicWithPatient(ORG_TZ, "ThreeTz", 400);

		// UTC moments on 2026-12-10:
		//   14:30Z -> MSK 17:30 (12-10), SAMT 18:30 (12-10), VLAT 00:30 (12-11)
		//   20:30Z -> MSK 23:30 (12-10), SAMT 00:30 (12-11), VLAT 06:30 (12-11)
		//   21:30Z -> MSK 00:30 (12-11), SAMT 01:30 (12-11), VLAT 07:30 (12-11)
		await withFixtureTenant(ORG_TZ, async (tx) => {
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 410),
				organizationId: ORG_TZ,
				patientId,
				amountKopecks: 100_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date("2026-12-10T20:30:00.000Z"),
				clientMutationId: generateUuidV7(),
			});
			await tx.insert(cashOperations).values([
				{
					id: fixtureUuid(NS, 411),
					organizationId: ORG_TZ,
					cashBoxId: boxId,
					operationType: "expense",
					amountKopecks: 1_000n,
					createdAt: new Date("2026-12-10T12:00:00.000Z"),
					metadata: { expenseDate: "2026-12-10T14:30:00Z" },
				},
				{
					id: fixtureUuid(NS, 412),
					organizationId: ORG_TZ,
					cashBoxId: boxId,
					operationType: "expense",
					amountKopecks: 2_000n,
					createdAt: new Date("2026-12-10T12:00:00.000Z"),
					metadata: { expenseDate: "2026-12-10T20:30:00+00:00" },
				},
				{
					id: fixtureUuid(NS, 413),
					organizationId: ORG_TZ,
					cashBoxId: boxId,
					operationType: "expense",
					amountKopecks: 4_000n,
					createdAt: new Date("2026-12-10T12:00:00.000Z"),
					metadata: { expenseDate: "2026-12-10T21:30:00Z" },
				},
				{
					id: fixtureUuid(NS, 414),
					organizationId: ORG_TZ,
					cashBoxId: boxId,
					operationType: "expense",
					amountKopecks: 8_000n,
					createdAt: new Date("2026-12-10T23:00:00.000Z"),
					metadata: { expenseDate: "2026-12-10" },
				},
			]);
		});

		const runForTz = (timeZone: string) =>
			withTxLocalRlsTesterRole({ tenantId: ORG_TZ }, (tx) =>
				buildFinancialTimeseries(tx, {
					organizationId: ORG_TZ,
					from: new Date("2026-12-10T00:00:00.000Z"),
					to: new Date("2026-12-11T23:59:59.999Z"),
					timeZone,
					granularity: "day",
				}),
			);

		const msk = await runForTz("Europe/Moscow");
		const msk10 = msk.timeseries.find((p) => p.bucketKey === "2026-12-10");
		const msk11 = msk.timeseries.find((p) => p.bucketKey === "2026-12-11");
		assert.equal(msk10?.revenueKopecks, 100_000);
		assert.equal(msk11?.revenueKopecks, 0);
		assert.equal(msk10?.expensesKopecks, 11_000); // 1k + 2k + 8k pure date
		assert.equal(msk11?.expensesKopecks, 4_000); // 4k (21:30Z -> 12-11 MSK)

		const samt = await runForTz("Europe/Samara");
		const samt10 = samt.timeseries.find((p) => p.bucketKey === "2026-12-10");
		const samt11 = samt.timeseries.find((p) => p.bucketKey === "2026-12-11");
		assert.equal(samt10?.revenueKopecks, 0);
		assert.equal(samt11?.revenueKopecks, 100_000);
		assert.equal(samt10?.expensesKopecks, 9_000); // 1k + 8k pure date
		assert.equal(samt11?.expensesKopecks, 6_000); // 2k + 4k

		const vlat = await runForTz("Asia/Vladivostok");
		const vlat10 = vlat.timeseries.find((p) => p.bucketKey === "2026-12-10");
		const vlat11 = vlat.timeseries.find((p) => p.bucketKey === "2026-12-11");
		assert.equal(vlat10?.revenueKopecks, 0);
		assert.equal(vlat11?.revenueKopecks, 100_000);
		assert.equal(vlat10?.expensesKopecks, 8_000); // only pure date 2026-12-10
		assert.equal(vlat11?.expensesKopecks, 7_000); // 1k + 2k + 4k
	});
});
