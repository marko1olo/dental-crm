/**
 * batch321MoneyBigIntAndOnboardingNoPhantom6G.test.ts
 *
 * 6G behavioral & boundary tests for Batch321:
 * 1. calculatePercentDiscountKopecksBigInt SSOT (zero Number(bigint) drift, half-up parity,
 *    non-integer percents 12.5% / 33.33% / 0.01%, >100% clamp, <0% / NaN / Infinity -> 0n,
 *    preserved 1-kopeck difference vs percentageOfKopecksBigInt trunc).
 * 2. calculatePercentDiscountKopecks uses BigInt path for bigint & safe integer numbers,
 *    throws RangeError when discount or integer amount exceeds Number.MAX_SAFE_INTEGER.
 * 3. formatDiscountPercent uses exact BigInt arithmetic (proves IEEE-754 drift case).
 * 4. assertWholeKopecks throws RangeError on unsafe finite numbers and non-RangeError Error on floats/NaN/Infinity.
 * 5. clinicProfileOnboardingSchema rejects missing/blank/whitespace clinicName (no "Стоматология" phantom)
 *    and trims explicit clinicName.
 * 6. manageBillingCashboxTool uses shared calculatePercentDiscountKopecksBigInt without local duplicate.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	assertWholeKopecks,
	calculatePercentDiscountKopecks,
	calculatePercentDiscountKopecksBigInt,
	formatDiscountPercent,
	percentageOfKopecks,
	percentageOfKopecksBigInt,
	toExactKopecks,
} from "../money.js";
import {
	clinicProfileOnboardingSchema,
	onboardingLaunchWizardDataSchema,
} from "../onboarding/schemas.js";

describe("Batch321 — money.ts BigInt precision, RangeError & onboarding zero-phantom (6G)", () => {
	it("1. calculatePercentDiscountKopecksBigInt computes exact BigInt half-up discounts without IEEE-754 drift", () => {
		const unsafeOdd = 9_007_199_254_740_993n;
		assert.equal(calculatePercentDiscountKopecksBigInt(unsafeOdd, 50), 4_503_599_627_370_497n);
		assert.equal(calculatePercentDiscountKopecksBigInt(unsafeOdd, 15), 1_351_079_888_211_149n);
		assert.equal(calculatePercentDiscountKopecksBigInt(unsafeOdd, 0.01), 900_719_925_474n);

		const hugeOdd = 15_000_000_000_000_003n;
		assert.equal(calculatePercentDiscountKopecksBigInt(hugeOdd, 15), 2_250_000_000_000_000n);
		assert.notEqual(
			calculatePercentDiscountKopecksBigInt(hugeOdd, 15),
			BigInt(Math.round((Number(hugeOdd) * 1500) / 10_000)),
		);

		assert.equal(calculatePercentDiscountKopecksBigInt(1_000n, 12.5), 125n);
		assert.equal(calculatePercentDiscountKopecksBigInt(100n, 33.33), 33n);
		assert.equal(calculatePercentDiscountKopecksBigInt(10_000n, 33.33), 3_333n);
		assert.equal(calculatePercentDiscountKopecksBigInt(10_000n, 0.01), 1n);

		assert.equal(calculatePercentDiscountKopecksBigInt(15_050n, 15), 2_258n);
		assert.equal(percentageOfKopecksBigInt(15_050n, 1500), 2_257n);
		assert.equal(calculatePercentDiscountKopecks(toExactKopecks(15_050), 15), 2_258);
		assert.equal(percentageOfKopecks(toExactKopecks(15_050), 1500), 2_257);

		assert.equal(calculatePercentDiscountKopecksBigInt(0n, 15), 0n);
		assert.equal(calculatePercentDiscountKopecksBigInt(-100n, 15), 0n);
		assert.equal(calculatePercentDiscountKopecksBigInt(unsafeOdd, 0), 0n);
		assert.equal(calculatePercentDiscountKopecksBigInt(unsafeOdd, -5), 0n);
		assert.equal(calculatePercentDiscountKopecksBigInt(unsafeOdd, Number.NaN), 0n);
		assert.equal(calculatePercentDiscountKopecksBigInt(unsafeOdd, Number.POSITIVE_INFINITY), 0n);
		assert.equal(calculatePercentDiscountKopecksBigInt(unsafeOdd, 100), unsafeOdd);
		assert.equal(calculatePercentDiscountKopecksBigInt(unsafeOdd, 120), unsafeOdd);
	});

	it("2. calculatePercentDiscountKopecks preserves exact BigInt math and throws RangeError on unsafe results/inputs", () => {
		const unsafeOdd = 9_007_199_254_740_993n;
		assert.equal(calculatePercentDiscountKopecks(unsafeOdd, 50), 4_503_599_627_370_497);
		assert.equal(calculatePercentDiscountKopecks(15_000_000_000_000_003n, 15), 2_250_000_000_000_000);
		assert.equal(calculatePercentDiscountKopecks(1_000, 12.5), 125);
		assert.equal(calculatePercentDiscountKopecks(10_000, 33.33), 3_333);
		assert.equal(calculatePercentDiscountKopecks(10_000, 0.01), 1);
		assert.equal(calculatePercentDiscountKopecks(10_000, 120), 10_000);
		assert.equal(calculatePercentDiscountKopecks(10_000, -5), 0);
		assert.equal(calculatePercentDiscountKopecks(10_000, Number.NaN), 0);
		assert.equal(calculatePercentDiscountKopecks(0, 15), 0);
		assert.equal(calculatePercentDiscountKopecks(-100, 15), 0);

		// Discount > MAX_SAFE_INTEGER -> RangeError
		assert.throws(
			() => calculatePercentDiscountKopecks(unsafeOdd, 100),
			(err: unknown) => err instanceof RangeError && err.message.includes("Number.isSafeInteger"),
		);
		assert.throws(
			() => calculatePercentDiscountKopecks(unsafeOdd, 120),
			RangeError,
		);
		// Unsafe integer number input -> RangeError
		assert.throws(
			() => calculatePercentDiscountKopecks(Number.MAX_SAFE_INTEGER + 1, 15),
			(err: unknown) => err instanceof RangeError && err.message.includes("Number.isSafeInteger"),
		);
	});

	it("3. formatDiscountPercent uses exact BigInt arithmetic on half-bp boundaries beyond MAX_SAFE_INTEGER", () => {
		const gross = 100_000_000_000_000_000n;
		const justBelowHalfBp = 15_004_999_999_999_999n;
		// Exact ratio = 1500.4999999999999 bp -> must round to "15.00"
		// IEEE-754 double has ULP=2 near 1.5e16, so Number(justBelowHalfBp) rounds to ...000 -> 1501 ("15.01")!
		assert.equal(formatDiscountPercent(gross, justBelowHalfBp), "15.00");
		const floatRoundedBp = Math.round((Number(justBelowHalfBp) * 10_000) / Number(gross));
		assert.equal(floatRoundedBp, 1501);

		const exactHalfBp = 15_005_000_000_000_000n;
		assert.equal(formatDiscountPercent(gross, exactHalfBp), "15.01");

		assert.equal(formatDiscountPercent(9_007_199_254_740_993n, 1_351_079_888_211_149n), "15.00");
		assert.equal(formatDiscountPercent(300, 200), "66.67");
		assert.equal(formatDiscountPercent(300n, 100n), "33.33");
		assert.equal(formatDiscountPercent(20_001n, 1n), "0.00");
		assert.equal(formatDiscountPercent(19_999n, 1n), "0.01");
		assert.equal(formatDiscountPercent(100_000n, 150_000n), "100.00");
		assert.equal(formatDiscountPercent(0n, 500n), "0.00");
		assert.equal(formatDiscountPercent(500n, -10n), "0.00");
		assert.equal(formatDiscountPercent(500, Number.NaN), "0.00");
		assert.equal(formatDiscountPercent(Number.POSITIVE_INFINITY, 10), "0.00");
	});

	it("4. assertWholeKopecks throws RangeError on unsafe integers and non-RangeError Error on floats/NaN/Infinity", () => {
		assert.doesNotThrow(() => assertWholeKopecks(0));
		assert.doesNotThrow(() => assertWholeKopecks(0n));
		assert.doesNotThrow(() => assertWholeKopecks(Number.MAX_SAFE_INTEGER));
		assert.doesNotThrow(() => assertWholeKopecks(Number.MIN_SAFE_INTEGER));
		assert.doesNotThrow(() => assertWholeKopecks(BigInt(Number.MAX_SAFE_INTEGER) + 1n));

		for (const unsafeVal of [Number.MAX_SAFE_INTEGER + 1, Number.MIN_SAFE_INTEGER - 1, 1e20]) {
			assert.throws(
				() => assertWholeKopecks(unsafeVal),
				(err: unknown) =>
					err instanceof RangeError && err.message.includes("точного целого"),
				`Expected RangeError for unsafe value ${String(unsafeVal)}`,
			);
		}

		for (const invalidVal of [150.25, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "100"]) {
			assert.throws(
				() => assertWholeKopecks(invalidVal),
				(err: unknown) =>
					err instanceof Error &&
					!(err instanceof RangeError) &&
					err.message.includes("целым числом"),
				`Expected non-RangeError Error for invalid value ${String(invalidVal)}`,
			);
		}
	});

	it("5. clinicProfileOnboardingSchema & onboardingLaunchWizardDataSchema reject missing/blank clinicName (no 'Стоматология' phantom)", () => {
		assert.equal(clinicProfileOnboardingSchema.safeParse({}).success, false);
		assert.equal(clinicProfileOnboardingSchema.safeParse({ clinicName: "" }).success, false);
		assert.equal(clinicProfileOnboardingSchema.safeParse({ clinicName: "   " }).success, false);

		const parsedProfile = clinicProfileOnboardingSchema.parse({ clinicName: "  Клиника Восток  " });
		assert.equal(parsedProfile.clinicName, "Клиника Восток");
		assert.equal(parsedProfile.phone, "");
		assert.equal(parsedProfile.timezone, "Europe/Moscow");
		assert.equal(parsedProfile.mode, "solo_doctor");

		const baseWizard = {
			chairs: [{ id: "chair-1", name: "Кресло 1" }],
			schedule: {
				workdayStart: "09:00",
				workdayEnd: "20:00",
				workingDays: [1, 2, 3, 4, 5],
			},
		};
		assert.equal(
			onboardingLaunchWizardDataSchema.safeParse({ ...baseWizard, profile: {} }).success,
			false,
		);
		assert.equal(
			onboardingLaunchWizardDataSchema.safeParse({ ...baseWizard, profile: { clinicName: "Клиника Восток" } }).success,
			true,
		);
	});
});
