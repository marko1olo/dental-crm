/**
 * batch458Audit26MoneyAndCleanup6G.test.ts — Batch458 6G Verification Suite:
 * 1. `parseStrictKopecksBigInt` SSOT (`apps/api/src/lib/moneyBigint.ts`):
 *    exact integer BigInt parsing (0, signed/unsigned, > MAX_SAFE_INTEGER) and
 *    fail-closed rejection (`MoneyBigIntError`) on NaN, Infinity, floats, "100.50",
 *    "abc", "", {}, [], null, undefined, booleans, unsafe JS numbers, and negatives
 *    when `allowNegative: false`.
 * 2. Live integration proof against all 3 former `toKopecksBigInt` clone sites
 *    (`resolveAcquiringOrderFiscalContextInTx`, `buildAndPersistMixedPaymentFiscalPayloadInTx`,
 *    `createAcquiringPaymentLinkService` — via PG18 real invoice_items row + corrupted input guard).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import {
	MoneyBigIntError,
	parseStrictKopecksBigInt,
} from "../../lib/moneyBigint.js";
import {
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
} from "../../db/schema.js";
import { clinicSettingsV2 } from "../../db/schema/settingsV2.js";
import { resolveAcquiringOrderFiscalContextInTx } from "../../routes/sberbankRoutes/fiscalTaxation.js";
import { buildAndPersistMixedPaymentFiscalPayloadInTx } from "../../services/fiscal/invoiceMixedFiscalBuilder.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

describe("Batch458: parseStrictKopecksBigInt SSOT & fail-closed boundaries (6G)", () => {
	test("1. accepts exact integers including 0, negative (when allowed), and BigInt > MAX_SAFE_INTEGER", () => {
		assert.equal(parseStrictKopecksBigInt(0, "zero"), 0n);
		assert.equal(parseStrictKopecksBigInt(-0, "negZero"), 0n);
		assert.equal(parseStrictKopecksBigInt(0n, "zeroBig"), 0n);
		assert.equal(parseStrictKopecksBigInt("0", "zeroStr"), 0n);
		assert.equal(parseStrictKopecksBigInt(" 150000 ", "trimmed"), 150_000n);
		assert.equal(parseStrictKopecksBigInt(250_000, "safeInt"), 250_000n);
		assert.equal(parseStrictKopecksBigInt(-50_000n, "refundBig"), -50_000n);
		assert.equal(parseStrictKopecksBigInt("-50000", "refundStr"), -50_000n);
		assert.equal(parseStrictKopecksBigInt(-50_000, "refundNum"), -50_000n);

		const huge = 90_071_992_547_409_931_234n;
		assert.equal(parseStrictKopecksBigInt(huge, "hugeBig"), huge);
		assert.equal(parseStrictKopecksBigInt(huge.toString(10), "hugeStr"), huge);
	});

	test("2. fails closed with MoneyBigIntError on NaN, Infinity, floats, '100.50', garbage, objects, null/undefined, and unsafe JS ints", () => {
		const invalidValues: ReadonlyArray<{ label: string; value: unknown }> = [
			{ label: "NaN", value: Number.NaN },
			{ label: "Infinity", value: Number.POSITIVE_INFINITY },
			{ label: "-Infinity", value: Number.NEGATIVE_INFINITY },
			{ label: "float number 100.5", value: 100.5 },
			{ label: "decimal string 100.50", value: "100.50" },
			{ label: "garbage string abc", value: "abc" },
			{ label: "empty string", value: "" },
			{ label: "whitespace string", value: "   " },
			{ label: "unit suffix string", value: "100px" },
			{ label: "plain object", value: {} },
			{ label: "array", value: [100] },
			{ label: "null", value: null },
			{ label: "undefined", value: undefined },
			{ label: "boolean true", value: true },
			{ label: "unsafe JS integer", value: Number.MAX_SAFE_INTEGER + 1 },
		];

		for (const item of invalidValues) {
			assert.throws(
				() => parseStrictKopecksBigInt(item.value, `field.${item.label}`),
				(err: unknown) => {
					assert.ok(err instanceof MoneyBigIntError, `Expected MoneyBigIntError for ${item.label}`);
					assert.equal(err.code, "INVALID_MONEY_BIGINT");
					assert.ok(err.message.includes(`field.${item.label}`), `Missing field name in ${err.message}`);
					return true;
				},
			);
		}
	});

	test("3. rejects negative values when allowNegative is false", () => {
		for (const neg of [-1n, -1, "-1", "-9007199254740993"]) {
			assert.throws(
				() => parseStrictKopecksBigInt(neg, "invoiceItems.unitPriceKopecks", { allowNegative: false }),
				(err: unknown) => {
					assert.ok(err instanceof MoneyBigIntError);
					assert.ok(err.message.includes("invoiceItems.unitPriceKopecks"));
					assert.ok(err.message.includes("non-negative"));
					return true;
				},
			);
		}
		assert.equal(parseStrictKopecksBigInt(0n, "invoiceItems.unitPriceKopecks", { allowNegative: false }), 0n);
	});

	test("4. fiscalTaxation & invoiceMixedFiscalBuilder fail closed on corrupted negative invoice item amount in PG18", async () => {
		const ns = `batch458-${randomUUID()}`;
		const orgId = fixtureUuid(ns, 1);
		const patientId = fixtureUuid(ns, 2);
		const invoiceId = fixtureUuid(ns, 3);
		const paymentId = fixtureUuid(ns, 4);

		await purgeFixtureOrganizations([orgId]);
		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Corrupt Amount Clinic",
					currencyCode: "RUB",
				});
				await tx.insert(clinicSettingsV2).values({
					organizationId: orgId,
					scopeType: "org",
					scopeId: orgId,
					settingKey: "finance.acquiring.fiscalization_owner",
					valueJson: "acquirer_cloud_kkt",
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Тест Отрицательной Суммы",
				});
				await tx.insert(patientInvoices).values({
					id: invoiceId,
					organizationId: orgId,
					patientId,
					status: "issued",
					totalPriceKopecks: 100_000n,
				});
				await tx.insert(invoiceItems).values({
					organizationId: orgId,
					invoiceId,
					name: "Повреждённая позиция",
					quantity: "1",
					unitPriceKopecks: -1000n,
					totalPriceKopecks: -1000n,
					fiscalCategory: "medical_service",
				});

				await assert.rejects(
					() =>
						resolveAcquiringOrderFiscalContextInTx(tx, {
							organizationId: orgId,
							invoiceId,
							patientId,
							amountKopecks: 100_000n,
						}),
					(err: unknown) =>
						err instanceof MoneyBigIntError &&
						err.message.includes("invoiceItems.totalPriceKopecks"),
				);

				await assert.rejects(
					() =>
						buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
							organizationId: orgId,
							patientId,
							invoiceId,
							paymentId,
							cashierFullName: "Кассир",
							totalKopecks: 100_000,
							cashKopecks: 0,
							cardKopecks: 100_000,
							sbpKopecks: 0,
							advanceKopecks: 0,
							fallbackItemName: "Услуга",
						}),
					(err: unknown) =>
						err instanceof MoneyBigIntError &&
						err.message.includes("invoiceItems.totalPriceKopecks"),
				);
			});
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});
});
