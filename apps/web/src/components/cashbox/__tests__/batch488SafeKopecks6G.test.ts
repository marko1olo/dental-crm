/**
 * batch488SafeKopecks6G.test.ts
 *
 * Verifies cashRegisterSplitsData and fastCheckoutPresetEngine reject unsafe kopeck amounts
 * (> Number.MAX_SAFE_INTEGER) with RangeError via SSOT requireSafeKopecksNumber instead of
 * silently losing precision through bare Number(bigint).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	allocateRemainderToTender,
	calculateCashChange,
	calculateCombinedFamilyCashCardSplit,
	calculatePaymentDiscount,
	calculateShiftTotals,
	createBonusAndCardComboTenders,
	createCertificateAndCardComboTenders,
	createDepositAndCardComboTenders,
	getFastCombinedTenderPresets,
	process100PercentDiscountCheckout,
	reconcileShiftCounters,
	splitStateToCheckoutPayments,
} from "../cashRegisterSplitsData.js";
import { requireSafeKopecksNumber } from "../../../utils/strictNumberParsing.js";

const UNSAFE_RUBLES = 90_071_992_547_410; // * 100 = 9_007_199_254_741_000 > MAX_SAFE_INTEGER (9_007_199_254_740_991)

describe("Batch488: cashbox safe kopecks number guards (no silent Number(bigint) precision loss)", () => {
	it("requireSafeKopecksNumber accepts safe integers and throws RangeError above MAX_SAFE_INTEGER", () => {
		assert.equal(requireSafeKopecksNumber(0n, "test"), 0);
		assert.equal(requireSafeKopecksNumber(BigInt(Number.MAX_SAFE_INTEGER), "test"), Number.MAX_SAFE_INTEGER);
		assert.equal(requireSafeKopecksNumber(BigInt(Number.MIN_SAFE_INTEGER), "test"), Number.MIN_SAFE_INTEGER);
		assert.throws(() => requireSafeKopecksNumber(BigInt(Number.MAX_SAFE_INTEGER) + 1n, "test"), RangeError);
		assert.throws(() => requireSafeKopecksNumber(BigInt(Number.MIN_SAFE_INTEGER) - 1n, "test"), RangeError);
		assert.throws(() => requireSafeKopecksNumber(Number.MAX_SAFE_INTEGER + 2, "test"), RangeError);
	});

	it("reconcileShiftCounters rejects unsafe majorToMinorUnits (> MAX_SAFE_INTEGER kopecks)", () => {
		assert.throws(
			() =>
				reconcileShiftCounters({
					initialCashRub: UNSAFE_RUBLES,
					cashIncomeRub: 0,
					cashExpenseRub: 0,
				}),
			/безопасного диапазона/,
		);
		assert.throws(
			() =>
				reconcileShiftCounters({
					initialCashRub: 0,
					cashIncomeRub: 1000,
					cashExpenseRub: 0,
					actualCashRub: UNSAFE_RUBLES,
				}),
			/безопасного диапазона/,
		);
		const safe = reconcileShiftCounters({
			initialCashRub: 1000,
			cashIncomeRub: 500.5,
			cashExpenseRub: 200.25,
			actualCashRub: 1300.25,
		});
		assert.equal(safe.isBalanced, true);
		assert.equal(safe.expectedCashKop, 130_025);
	});

	it("cashRegisterSplitsData helpers fail closed with RangeError on unsafe ruble amounts", () => {
		assert.throws(
			() => calculateShiftTotals([{ operationType: "income", amountRub: UNSAFE_RUBLES, method: "cash" }]),
			RangeError,
		);
		assert.throws(() => calculateCashChange(UNSAFE_RUBLES, 100), RangeError);
		assert.throws(() => calculatePaymentDiscount(UNSAFE_RUBLES), RangeError);
		assert.throws(() => process100PercentDiscountCheckout({ totalGrossRub: UNSAFE_RUBLES }), RangeError);
	});

	it("fastCheckoutPresetEngine helpers fail closed with RangeError on unsafe ruble amounts", () => {
		assert.throws(() => splitStateToCheckoutPayments({ cardRub: UNSAFE_RUBLES }), RangeError);
		assert.throws(() => createDepositAndCardComboTenders(UNSAFE_RUBLES, 100), RangeError);
		assert.throws(() => createCertificateAndCardComboTenders(UNSAFE_RUBLES, 100), RangeError);
		assert.throws(() => createBonusAndCardComboTenders(UNSAFE_RUBLES, 100), RangeError);
		assert.throws(() => calculateCombinedFamilyCashCardSplit({ totalDueRub: UNSAFE_RUBLES }), RangeError);
		assert.throws(
			() =>
				allocateRemainderToTender({
					totalDueRub: UNSAFE_RUBLES,
					currentTenders: {},
					targetTender: "card",
				}),
			RangeError,
		);
		assert.throws(() => getFastCombinedTenderPresets({ totalDueRub: UNSAFE_RUBLES }), RangeError);

		const splitPayments = splitStateToCheckoutPayments({ cardRub: 100.5, cashRub: 49.5 });
		assert.deepEqual(splitPayments, [
			{ method: "bank_card", amountKop: 10050 },
			{ method: "cash", amountKop: 4950 },
		]);
	});
});
