import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	generateFiscalTapeText,
	rubToKopecks,
	toKopecksBigInt,
} from "../cashRegisterCatalogData.js";

describe("Batch470: cashRegisterCatalogData toKopecksBigInt strict parsing", () => {
	it("accepts valid BigInt, safe integer numbers, digit strings, and empty optional defaults", () => {
		assert.equal(toKopecksBigInt(undefined, undefined), 0n);
		assert.equal(toKopecksBigInt(null, null), 0n);
		assert.equal(toKopecksBigInt(0n), 0n);
		assert.equal(toKopecksBigInt(1450050n), 1450050n);
		assert.equal(toKopecksBigInt(9007199254740993n), 9007199254740993n);
		assert.equal(toKopecksBigInt(450000), 450000n);
		assert.equal(toKopecksBigInt("450000"), 450000n);
		assert.equal(toKopecksBigInt("9007199254740993"), 9007199254740993n);
		assert.equal(toKopecksBigInt("150 000"), 150000n);
		assert.equal(toKopecksBigInt(-500n), 0n);
		assert.equal(toKopecksBigInt(null, 125.5), 12550n);
		assert.equal(toKopecksBigInt(undefined, 0), 0n);
	});

	it("fails closed with RangeError instead of silently returning 0n on corrupted kopecks or legacyRub", () => {
		assert.throws(() => toKopecksBigInt(Number.NaN), RangeError);
		assert.throws(() => toKopecksBigInt(Number.POSITIVE_INFINITY), RangeError);
		assert.throws(() => toKopecksBigInt(12.34), RangeError);
		assert.throws(() => toKopecksBigInt("abc"), RangeError);
		assert.throws(() => toKopecksBigInt(""), RangeError);
		assert.throws(() => toKopecksBigInt("100.50"), RangeError);
		assert.throws(
			() => Reflect.apply(toKopecksBigInt, undefined, [{}]),
			RangeError,
		);
		assert.throws(() => toKopecksBigInt(null, Number.NaN), RangeError);
		assert.throws(() => toKopecksBigInt(undefined, Number.POSITIVE_INFINITY), RangeError);
	});

	it("generateFiscalTapeText renders '—' instead of silent '0,00 ₽' for corrupt operation amounts", () => {
		const tape = generateFiscalTapeText({
			shiftNumber: 7,
			cashierFullName: "Кассир Тест",
			netRevenueKopecks: 150000n,
			cashInDrawerKopecks: 150000n,
			cardSumKopecks: 0n,
			sbpSumKopecks: 0n,
			advanceOffsetKopecks: 0n,
			operations: [
				{
					id: "op-bad",
					operationType: "income",
					amountKopecks: "100.50",
					reasonText: "Битая сумма",
					createdAt: "2026-12-31T09:00:00.000Z",
				},
				{
					id: "op-ok",
					operationType: "income",
					amountKopecks: 25000n,
					reasonText: "Нормальная сумма",
					createdAt: "2026-12-31T09:05:00.000Z",
				},
			],
		});
		assert.match(tape, /ПРИХОД:\s+—/);
		assert.match(tape, /250[\s\u00A0]?(?:,00)?[\s\u00A0]?₽/);
		assert.equal(tape.includes("0,00 ₽\n  Битая"), false);
	});

	it("rubToKopecks throws RangeError on NaN/Infinity instead of silent 0n while keeping <=0 clamped", () => {
		assert.equal(rubToKopecks(0), 0n);
		assert.equal(rubToKopecks(-100), 0n);
		assert.equal(rubToKopecks(125.5), 12550n);
		assert.throws(() => rubToKopecks(Number.NaN), RangeError);
		assert.throws(() => rubToKopecks(Number.POSITIVE_INFINITY), RangeError);
		assert.throws(() => rubToKopecks(Number.NEGATIVE_INFINITY), RangeError);
	});
});
