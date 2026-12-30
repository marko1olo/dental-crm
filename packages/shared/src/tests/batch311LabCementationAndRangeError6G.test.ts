/**
 * batch311LabCementationAndRangeError6G.test.ts — 6G tests for:
 * 1. prostheticWarrantyPassportSchema & generateProstheticWarrantyPassport:
 *    - cementationProtocol is nullable (null when omitted/null/whitespace),
 *      trimmed verbatim when explicit, and empty string "" is rejected by schema.
 * 2. assertIntegerKopecks:
 *    - throws RangeError specifically on bigint and number overflow beyond ±Number.MAX_SAFE_INTEGER,
 *      keeps exact boundary values valid, and throws non-RangeError Error on NaN/Infinity/float.
 * 3. calculateWarrantyTerms + addCalendarMonthsYmd leap-year accuracy:
 *    - ZrO2 = 60m/5y, e.max = 36m/3y, PMMA = 6m/1y, default = 24m/2y,
 *      "2026-12-30" + 24m === "2028-12-30" (not "2028-12-29").
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calculateWarrantyTerms,
	generateProstheticWarrantyPassport,
	prostheticWarrantyPassportSchema,
} from "../lab/orders/labWarrantyAndA4Formatter.js";
import { addCalendarMonthsYmd } from "../time/clinicTime.js";
import { assertIntegerKopecks } from "../money.js";

const BASE_PASSPORT_PARAMS = {
	orderNumber: "ЗТЛ-311",
	patientFullName: "Соколова Мария Ивановна",
	doctorFullName: "Петров И. В.",
	toothFdi: "16",
	restorationType: "Коронка из диоксида циркония",
	frameworkMaterial: "Диоксид циркония Multi-Layer",
	shade: "A2",
	fixationDate: "2026-12-30",
};

describe("Batch311 — Shared warranty cementationProtocol, RangeError & leap-year terms (6G)", () => {
	it("1. generateProstheticWarrantyPassport returns null for omitted/null/blank cementationProtocol and trims explicit values", () => {
		const omitted = generateProstheticWarrantyPassport(BASE_PASSPORT_PARAMS);
		assert.equal(omitted.cementationProtocol, null);
		assert.equal(omitted.warrantyYears, 5);
		assert.equal(omitted.warrantyMonths, 60);
		assert.equal(omitted.expirationDate, "2031-12-30");

		const parsedOmitted = prostheticWarrantyPassportSchema.safeParse(omitted);
		assert.equal(parsedOmitted.success, true);
		if (parsedOmitted.success) {
			assert.equal(parsedOmitted.data.cementationProtocol, null);
		}

		for (const blankVal of [null, "", "   ", "\t\n"]) {
			const res = generateProstheticWarrantyPassport({
				...BASE_PASSPORT_PARAMS,
				cementationProtocol: blankVal,
			});
			assert.equal(
				res.cementationProtocol,
				null,
				`Expected null for cementationProtocol=${JSON.stringify(blankVal)}`,
			);
			const parsed = prostheticWarrantyPassportSchema.safeParse(res);
			assert.equal(parsed.success, true);
		}

		const explicit = generateProstheticWarrantyPassport({
			...BASE_PASSPORT_PARAMS,
			cementationProtocol: "  Стеклоиономерный цемент двойного отверждения  ",
		});
		assert.equal(
			explicit.cementationProtocol,
			"Стеклоиономерный цемент двойного отверждения",
		);
		const parsedExplicit = prostheticWarrantyPassportSchema.safeParse(explicit);
		assert.equal(parsedExplicit.success, true);

		// Empty string "" must still fail z.string().min(1).nullable()
		const emptyStringCheck = prostheticWarrantyPassportSchema.safeParse({
			...omitted,
			cementationProtocol: "",
		});
		assert.equal(emptyStringCheck.success, false);
	});

	it("2. assertIntegerKopecks throws RangeError on bigint/number overflow and non-RangeError Error on NaN/Infinity/float", () => {
		const maxSafeBig = BigInt(Number.MAX_SAFE_INTEGER);
		const minSafeBig = BigInt(Number.MIN_SAFE_INTEGER);

		assert.doesNotThrow(() => assertIntegerKopecks(0));
		assert.doesNotThrow(() => assertIntegerKopecks(0n));
		assert.doesNotThrow(() => assertIntegerKopecks(Number.MAX_SAFE_INTEGER));
		assert.doesNotThrow(() => assertIntegerKopecks(Number.MIN_SAFE_INTEGER));
		assert.doesNotThrow(() => assertIntegerKopecks(maxSafeBig));
		assert.doesNotThrow(() => assertIntegerKopecks(minSafeBig));

		for (const overflowVal of [
			maxSafeBig + 1n,
			minSafeBig - 1n,
			Number.MAX_SAFE_INTEGER + 1,
			Number.MIN_SAFE_INTEGER - 1,
		]) {
			assert.throws(
				() => assertIntegerKopecks(overflowVal),
				(err: unknown) =>
					err instanceof RangeError &&
					err.message.includes("Number.isSafeInteger"),
				`Expected RangeError for overflow value ${String(overflowVal)}`,
			);
		}

		for (const invalidVal of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 100.5, -0.1]) {
			assert.throws(
				() => assertIntegerKopecks(invalidVal),
				(err: unknown) =>
					err instanceof Error &&
					!(err instanceof RangeError) &&
					err.message.includes("целым числом"),
				`Expected non-RangeError Error for invalid value ${String(invalidVal)}`,
			);
		}
	});

	it("3. calculateWarrantyTerms and addCalendarMonthsYmd handle ZrO2/e.max/PMMA/default and leap-year 2028 accurately", () => {
		const baseDate = "2026-12-30";

		const def = calculateWarrantyTerms("Материал не выбран", "Материал не выбран");
		assert.deepEqual(def, { warrantyMonths: 24, serviceLifeMonths: 60, warrantyYears: 2 });
		assert.equal(addCalendarMonthsYmd(baseDate, def.warrantyMonths), "2028-12-30");

		const zro2 = calculateWarrantyTerms("Диоксид циркония Multi-Layer", "Диоксид циркония Multi-Layer");
		assert.deepEqual(zro2, { warrantyMonths: 60, serviceLifeMonths: 120, warrantyYears: 5 });
		assert.equal(addCalendarMonthsYmd(baseDate, zro2.warrantyMonths), "2031-12-30");

		const emax = calculateWarrantyTerms("Дисиликат лития e.max", "Дисиликат лития e.max");
		assert.deepEqual(emax, { warrantyMonths: 36, serviceLifeMonths: 84, warrantyYears: 3 });
		assert.equal(addCalendarMonthsYmd(baseDate, emax.warrantyMonths), "2029-12-30");

		const pmma = calculateWarrantyTerms("Временная CAD/CAM коронка PMMA", "Временная CAD/CAM коронка PMMA");
		assert.deepEqual(pmma, { warrantyMonths: 6, serviceLifeMonths: 12, warrantyYears: 1 });
		assert.equal(addCalendarMonthsYmd(baseDate, pmma.warrantyMonths), "2027-06-30");
	});
});
