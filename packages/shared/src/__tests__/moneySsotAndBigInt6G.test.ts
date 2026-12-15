/**
 * moneySsotAndBigInt6G.test.ts — H-63 / MINE-45 (Mandates 8bf, 8bm)
 *
 * 6G behavioral & boundary verification for canonical BigInt money formatting SSOT
 * in packages/shared/src/money.ts and all shared module re-exports:
 * - Arbitrary-precision BigInt > Number.MAX_SAFE_INTEGER (9_500_000_000_000_000n, 9_007_199_254_740_993n)
 * - Exact signed negatives (-15099n, -5n, -1n, -9_500_000_000_000_001n) with zero silent Math.max(0, ...) clamping
 * - Exact sub-ruble kopecks preservation (1n, 5n, 99n, 15050n)
 * - Zero IEEE-754 float `/ 100` or `Number(bigint)` precision loss
 * - Identity parity of shared domain re-exports to money.ts SSOT
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatKopecksHumanRu as aiFormatKopecksHumanRu } from "../ai/c1c4AiConfiguratorContracts.js";
import { formatKopecksToRubString as fiscalFormatKopecksToRubString } from "../fiscal/kopecksArithmetic.js";
import {
	formatKopecksToRubles as dmsFormatKopecksToRubles,
	formatRubInt as dmsFormatRubInt,
} from "../insurance/catalogs/dmsSplittingOps.js";
import { formatKopecksToCurrencyRu as sbpFormatKopecksToCurrencyRu } from "../messaging/sbpPaymentEngine.js";
import {
	formatKopecksCompactRu,
	formatKopecksCompactSpacedRu,
	formatKopecksHumanRu,
	formatKopecksPerHourRu,
	formatKopecksPlainCommaRu,
	formatKopecksPlainGroupedRu,
	formatKopecksRu,
	formatKopecksRuSafe,
	formatKopecksSpacedRu,
	formatKopecksToRub,
	formatKopecksToRubAndKop,
	formatKopecksToRubExact,
	formatKopecksToRubles,
	formatKopecksToRublesDisplay,
	formatKopecksWholeRubRu,
	kopecksToNumericString,
	RU_MONEY_MINUS,
	RU_MONEY_NBSP,
} from "../money.js";
import {
	formatKopecksToRublesDisplay as pieceRateDisplay,
	formatKopecksWithCurrency as pieceRateWithCurrency,
} from "../security/pieceRateCalculator.js";

const NBSP = RU_MONEY_NBSP;
const MINUS = RU_MONEY_MINUS;

describe("H-63 / MINE-45: Pure BigInt Money Formatting SSOT (Zero float / 100, Zero Number(bigint) drift)", () => {
	it("preserves exact precision beyond Number.MAX_SAFE_INTEGER (2^53 - 1) across all decimal & RU formatters", () => {
		// 9_007_199_254_740_993n > MAX_SAFE_INTEGER (9_007_199_254_740_991):
		// Number(9_007_199_254_740_993n) silently rounds to 9007199254740992 (loses 1 kopeck!)
		const unsafeOdd = 9_007_199_254_740_993n;
		const hugeNetworkTotal = 9_500_000_000_000_000n;
		const hugeNegative = -9_500_000_000_000_001n;

		assert.equal(formatKopecksToRubles(unsafeOdd), "90071992547409.93");
		assert.equal(formatKopecksToRubExact(unsafeOdd), "90071992547409.93");
		assert.equal(kopecksToNumericString(unsafeOdd), "90071992547409.93");
		assert.equal(formatKopecksPlainCommaRu(unsafeOdd), "90071992547409,93");

		assert.equal(formatKopecksToRubles(hugeNetworkTotal), "95000000000000.00");
		assert.equal(kopecksToNumericString(hugeNetworkTotal), "95000000000000.00");
		assert.equal(
			formatKopecksRu(hugeNetworkTotal),
			`95${NBSP}000${NBSP}000${NBSP}000${NBSP}000,00${NBSP}₽`,
		);
		assert.equal(
			formatKopecksToRub(hugeNetworkTotal),
			`95${NBSP}000${NBSP}000${NBSP}000${NBSP}000,00${NBSP}₽`,
		);
		assert.equal(
			formatKopecksHumanRu(hugeNetworkTotal),
			`95${NBSP}000${NBSP}000${NBSP}000${NBSP}000 ₽`,
		);
		assert.equal(
			formatKopecksCompactSpacedRu(hugeNetworkTotal),
			"95 000 000 000 000 ₽",
		);

		assert.equal(formatKopecksToRubles(hugeNegative), "-95000000000000.01");
		assert.equal(kopecksToNumericString(hugeNegative), "-95000000000000.01");
		assert.equal(
			formatKopecksRu(hugeNegative),
			`${MINUS}95${NBSP}000${NBSP}000${NBSP}000${NBSP}000,01${NBSP}₽`,
		);
		assert.equal(
			formatKopecksPlainGroupedRu(hugeNegative),
			`${MINUS}95${NBSP}000${NBSP}000${NBSP}000${NBSP}000,01`,
		);
	});

	it("handles canonical signed, zero, whole, and fractional kopecks (-15099n, -5n, 0n, 100n, 15050n)", () => {
		// 1. Decimal dot string ("-150.99", "0.00", "1.00", "150.50")
		assert.equal(formatKopecksToRubles(-15099n), "-150.99");
		assert.equal(formatKopecksToRubles(-5n), "-0.05");
		assert.equal(formatKopecksToRubles(0n), "0.00");
		assert.equal(formatKopecksToRubles(100n), "1.00");
		assert.equal(formatKopecksToRubles(15050n), "150.50");
		assert.equal(formatKopecksToRubles(Number.NaN), "0.00");

		// 2. Canonical RU NBSP exact ("−150,99\u00A0₽")
		assert.equal(formatKopecksRu(-15099n), `${MINUS}150,99${NBSP}₽`);
		assert.equal(formatKopecksRu(-5n), `${MINUS}0,05${NBSP}₽`);
		assert.equal(formatKopecksRu(0n), `0,00${NBSP}₽`);
		assert.equal(formatKopecksRu(100n), `1,00${NBSP}₽`);
		assert.equal(formatKopecksRu(15050n), `150,50${NBSP}₽`);
		assert.equal(formatKopecksRuSafe(Number.NaN), `0,00${NBSP}₽`);
		assert.equal(formatKopecksRuSafe(-15099n), `${MINUS}150,99${NBSP}₽`);

		// 3. Human & Compact RU variants (drop ,00 on whole rubles; preserve negatives AND kopecks!)
		assert.equal(formatKopecksHumanRu(-15099n), `${MINUS}150,99 ₽`);
		assert.equal(formatKopecksHumanRu(0n), "0 ₽");
		assert.equal(formatKopecksHumanRu(100n), "1 ₽");
		assert.equal(formatKopecksHumanRu(15050n), "150,50 ₽");
		assert.equal(formatKopecksHumanRu(150000n), `1${NBSP}500 ₽`);

		assert.equal(formatKopecksCompactRu(-15099n), `${MINUS}150,99${NBSP}₽`);
		assert.equal(formatKopecksCompactRu(0n), `0${NBSP}₽`);
		assert.equal(formatKopecksCompactRu(100n), `1${NBSP}₽`);
		assert.equal(formatKopecksCompactRu(450000n), `4${NBSP}500${NBSP}₽`);
		assert.equal(formatKopecksCompactRu(15050n), `150,50${NBSP}₽`);

		assert.equal(formatKopecksCompactSpacedRu(-15099n), `${MINUS}150,99 ₽`);
		assert.equal(formatKopecksCompactSpacedRu(0n), "0 ₽");
		assert.equal(formatKopecksCompactSpacedRu(100n), "1 ₽");
		assert.equal(formatKopecksCompactSpacedRu(15050n), "150,50 ₽");
		assert.equal(formatKopecksCompactSpacedRu(123456789n), "1 234 567,89 ₽");

		// 4. Analytics spaced & hourly helpers
		assert.equal(formatKopecksSpacedRu(-15099n, true), `${MINUS}150,99 ₽`);
		assert.equal(formatKopecksSpacedRu(14_500_000n, true), "145 000,00 ₽");
		assert.equal(formatKopecksSpacedRu(14_500_000n, false), "145 000 ₽");
		assert.equal(formatKopecksPerHourRu(5_000_000n), "50 000 ₽/час");

		// 5. Display, whole-rub, plain grouped & comma variants
		assert.equal(formatKopecksToRublesDisplay(-15099n), `${MINUS}150,99 ₽`);
		assert.equal(formatKopecksToRublesDisplay(125050n), `1${NBSP}250,50 ₽`);

		assert.equal(formatKopecksWholeRubRu(0n), "0 ₽");
		assert.equal(formatKopecksWholeRubRu(100n), "1 ₽");
		assert.equal(formatKopecksWholeRubRu(15050n), "151 ₽");
		assert.equal(formatKopecksWholeRubRu(-15099n), `${MINUS}151 ₽`);
		assert.equal(formatKopecksWholeRubRu(-10n), "0 ₽"); // no spurious minus on rounded 0

		assert.equal(formatKopecksPlainGroupedRu(-15099n), `${MINUS}150,99`);
		assert.equal(formatKopecksPlainGroupedRu(780000n), `7${NBSP}800,00`);
		assert.equal(formatKopecksPlainCommaRu(-15099n), "-150,99");
		assert.equal(formatKopecksPlainCommaRu(650050n), "6500,50");
	});

	it("formatKopecksToRubAndKop decomposes BigInt amounts cleanly into parts and Russian words", () => {
		const pos = formatKopecksToRubAndKop(800050n);
		assert.equal(pos.wholeRub, 8000);
		assert.equal(pos.kop, 50);
		assert.equal(pos.formatted, `8${NBSP}000,50${NBSP}₽`);
		assert.equal(pos.formattedWithKopecks, `8${NBSP}000 руб. 50 коп.`);
		assert.equal(pos.inWords, "Восемь тысяч рублей 50 копеек");

		const neg = formatKopecksToRubAndKop(-15099n);
		assert.equal(neg.wholeRub, -150);
		assert.equal(neg.kop, 99);
		assert.equal(neg.formatted, `-150,99${NBSP}₽`);
		assert.equal(neg.formattedWithKopecks, "-150 руб. 99 коп.");
		assert.equal(neg.inWords, "Минус сто пятьдесят рублей 99 копеек");
	});

	it("shared domain modules re-export canonical money.ts SSOT functions by reference (0 clones)", () => {
		assert.strictEqual(aiFormatKopecksHumanRu, formatKopecksHumanRu);
		assert.strictEqual(fiscalFormatKopecksToRubString, kopecksToNumericString);
		assert.strictEqual(dmsFormatKopecksToRubles, formatKopecksToRub);
		assert.strictEqual(sbpFormatKopecksToCurrencyRu, formatKopecksToRub);
		assert.strictEqual(pieceRateDisplay, formatKopecksToRublesDisplay);
		assert.strictEqual(pieceRateWithCurrency, formatKopecksToRublesDisplay);
		assert.equal(dmsFormatRubInt(-15099), `${MINUS}151 ₽`);
	});
});
