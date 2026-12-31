import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	kopecksToRubles,
	sumKopecks,
	toExactKopecks,
	type Kopecks,
} from "./money.js";
import type { PatientFinancialSummary } from "./telephony/patientSummaryTypes.js";
import { calculatePatientFinancialStatus } from "./telephony/patientPhoneResolvers.js";

describe("Batch283 — exact BigInt sumKopecks, safe-range kopecksToRubles, nullable PatientFinancialSummary", () => {
	it("sumKopecks preserves exact bits on [MAX_SAFE_INTEGER, 2, -2] without IEEE-754 drift", () => {
		const maxSafe = toExactKopecks(Number.MAX_SAFE_INTEGER);
		const result = sumKopecks([maxSafe, toExactKopecks(2), toExactKopecks(-2)]);
		assert.equal(result, 9_007_199_254_740_991);
		assert.equal(result, Number.MAX_SAFE_INTEGER);

		// Contrast proof: naive IEEE-754 float accumulator drops the LSB to 9007199254740990
		let floatTotal = 0;
		for (const v of [Number.MAX_SAFE_INTEGER, 2, -2]) {
			floatTotal += v;
		}
		assert.equal(floatTotal, 9_007_199_254_740_990);
		assert.notEqual(result, floatTotal);
	});

	it("sumKopecks preserves symmetric negative precision and accepts exact BigInt cancellation", () => {
		const minSafe = toExactKopecks(Number.MIN_SAFE_INTEGER);
		assert.equal(
			sumKopecks([minSafe, toExactKopecks(-2), toExactKopecks(2)]),
			-9_007_199_254_740_991,
		);
		assert.equal(
			sumKopecks([BigInt(Number.MAX_SAFE_INTEGER) + 1n, -1n]),
			Number.MAX_SAFE_INTEGER,
		);
		assert.equal(
			sumKopecks([BigInt(Number.MIN_SAFE_INTEGER) - 1n, 1n]),
			Number.MIN_SAFE_INTEGER,
		);
		const empty: readonly Kopecks[] = [];
		const zeroResult = sumKopecks(empty);
		assert.equal(zeroResult, 0);
		assert.equal(Object.is(zeroResult, 0), true);
	});

	it("sumKopecks throws RangeError on safe-integer overflow (positive, negative, bigint)", () => {
		assert.throws(
			() => sumKopecks([toExactKopecks(Number.MAX_SAFE_INTEGER), toExactKopecks(1)]),
			RangeError,
		);
		assert.throws(
			() => sumKopecks([toExactKopecks(Number.MIN_SAFE_INTEGER), toExactKopecks(-1)]),
			RangeError,
		);
		assert.throws(
			() => sumKopecks([BigInt(Number.MAX_SAFE_INTEGER) + 1n, 0n]),
			RangeError,
		);
		assert.throws(
			() => sumKopecks([BigInt(Number.MIN_SAFE_INTEGER) - 1n, 0n]),
			RangeError,
		);
	});

	it("sumKopecks rejects NaN, Infinity, -Infinity, and fractional floats", () => {
		for (const bad of [
			Number.NaN,
			Number.POSITIVE_INFINITY,
			Number.NEGATIVE_INFINITY,
			1.5,
			0.1,
		]) {
			assert.throws(
				() => sumKopecks([bad]),
				Error,
				`Expected error for sumKopecks([${String(bad)}])`,
			);
		}
	});

	it("kopecksToRubles rejects unsafe finite numbers AND unsafe bigints with RangeError and preserves NaN/Infinity", () => {
		assert.throws(() => kopecksToRubles(Number.MAX_SAFE_INTEGER + 1), RangeError);
		assert.throws(() => kopecksToRubles(Number.MIN_SAFE_INTEGER - 1), RangeError);
		assert.throws(() => kopecksToRubles(BigInt(Number.MAX_SAFE_INTEGER) + 1n), RangeError);
		assert.throws(() => kopecksToRubles(BigInt(Number.MIN_SAFE_INTEGER) - 1n), RangeError);
		assert.throws(() => kopecksToRubles(10_000_000_000_000_003n), RangeError);
		assert.throws(() => kopecksToRubles(-9_007_199_254_740_993n), RangeError);
		assert.equal(kopecksToRubles(Number.MAX_SAFE_INTEGER), 90_071_992_547_409.91);
		assert.equal(kopecksToRubles(BigInt(Number.MIN_SAFE_INTEGER)), -90_071_992_547_409.91);
		assert.equal(kopecksToRubles(15050), 150.5);
		assert.equal(kopecksToRubles(-4275n), -42.75);
		assert.equal(kopecksToRubles(1999.6), 20);
		assert.equal(kopecksToRubles(Number.NaN), 0);
		assert.equal(kopecksToRubles(Number.POSITIVE_INFINITY), 0);
		assert.equal(kopecksToRubles(Number.NEGATIVE_INFINITY), 0);
	});

	it("PatientFinancialSummary accepts uncalculated balanceRub/debtRub: null alongside calculatePatientFinancialStatus output", () => {
		const computed: PatientFinancialSummary = calculatePatientFinancialStatus(
			{ id: "p-b283", fullName: "Тест", balanceRub: -1500 },
			null,
			[],
		);
		assert.equal(computed.balanceRub, -1500);
		assert.equal(computed.debtRub, 1500);
		assert.equal(computed.hasDebt, true);

		const unverified: PatientFinancialSummary = {
			...computed,
			balanceRub: null,
			debtRub: null,
			hasDebt: false,
			formattedBalance: "Не рассчитан",
			formattedDebt: "Не рассчитан",
		};
		assert.equal(unverified.balanceRub, null);
		assert.equal(unverified.debtRub, null);
		assert.equal(unverified.hasDebt, false);
		assert.equal(unverified.formattedBalance, "Не рассчитан");
	});
});
