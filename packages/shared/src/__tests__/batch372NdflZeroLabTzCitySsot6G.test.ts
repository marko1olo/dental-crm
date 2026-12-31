/**
 * batch372NdflZeroLabTzCitySsot6G.test.ts
 *
 * 6G behavioral, boundary, BigInt overflow, and 3-TZ tests for Batch372 (@dental/shared):
 * 1. progressiveNdflCalculator removes kopecksToRubles(Number(payoutTaxKop)), keeps exact
 *    BigInt arithmetic across MAX_SAFE_INTEGER YTD sums, rounds half-up to whole rubles
 *    (Art. 225 p. 6 Tax Code RF), and throws RangeError on unsafe inputs/overflow.
 * 2. labScheduleIntegration uses formatShortEntityCode (no UUIDv7 prefix collision),
 *    evaluates deadlines in clinicTimezone across Europe/Moscow, Europe/Samara, and
 *    Asia/Vladivostok (host-OS-TZ independent), keeps YYYY-MM-DD literal, rejects invalid
 *    calendar dates cleanly without throwing, and preserves badgeClass contracts.
 * 3. periodontalAndSurgicalDefectsData uses proper Russian ё spelling ("костных краёв").
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CLINICAL_SURGICAL_PRESETS } from "../clinical/clinicalDefects/periodontalAndSurgicalDefectsData.js";
import {
	calculateProgressiveNdflTax,
	roundKopecksToWholeRubleKopecks,
} from "../finance/payrollModules/progressiveNdflCalculator.js";
import {
	evaluateAppointmentLabStatus,
	getPatientActiveLabStatus,
	type MinimalLabOrderForSchedule,
} from "../lab/labScheduleIntegration.js";

describe("Batch372 — NDFL BigInt Zero-Number, Lab UUIDv7/3-TZ, Surgical yo (6G)", () => {
	it("1. roundKopecksToWholeRubleKopecks rounds half-up in pure BigInt and rejects > MAX_SAFE_INTEGER", () => {
		assert.equal(roundKopecksToWholeRubleKopecks(0n), 0);
		assert.equal(roundKopecksToWholeRubleKopecks(49n), 0);
		assert.equal(roundKopecksToWholeRubleKopecks(50n), 100);
		assert.equal(roundKopecksToWholeRubleKopecks(15_000_049n), 15_000_000);
		assert.equal(roundKopecksToWholeRubleKopecks(15_000_050n), 15_000_100);
		assert.equal(roundKopecksToWholeRubleKopecks(-49n), 0);
		assert.equal(roundKopecksToWholeRubleKopecks(-50n), -100);
		assert.equal(roundKopecksToWholeRubleKopecks(-150n), -200);
		assert.equal(roundKopecksToWholeRubleKopecks(9_007_199_254_740_900n), 9_007_199_254_740_900);

		assert.throws(
			() => roundKopecksToWholeRubleKopecks(BigInt(Number.MAX_SAFE_INTEGER)),
			RangeError,
		);
		assert.throws(
			() => roundKopecksToWholeRubleKopecks(BigInt(Number.MAX_SAFE_INTEGER) + 2n),
			RangeError,
		);
		assert.throws(
			() => roundKopecksToWholeRubleKopecks(BigInt(Number.MIN_SAFE_INTEGER) - 2n),
			RangeError,
		);
	});

	it("2. calculateProgressiveNdflTax preserves exact BigInt sum at MAX_SAFE_INTEGER YTD and rejects unsafe numbers", () => {
		// 300 kop (3 RUB) in the 22% tier on top of Number.MAX_SAFE_INTEGER YTD:
		// exact BigInt diff = 66 kop -> rounds to 100 kop (1 RUB).
		const atMaxSafe = calculateProgressiveNdflTax(300, Number.MAX_SAFE_INTEGER);
		assert.equal(atMaxSafe.ndflTaxKop, 100);
		assert.equal(atMaxSafe.ndfl13TaxKop, 0);
		assert.equal(atMaxSafe.ndfl15TaxKop, 100);
		assert.equal(atMaxSafe.isProgressiveApplied, true);

		// 200 kop in the 22% tier: exact BigInt diff = 44 kop -> rounds to 0 kop.
		const belowHalf = calculateProgressiveNdflTax(200, Number.MAX_SAFE_INTEGER);
		assert.equal(belowHalf.ndflTaxKop, 0);
		assert.equal(belowHalf.ndfl15TaxKop, 0);

		// Exact 0.50 RUB rounding boundary inside 13% tier:
		// 277_500 * 13% = 36_075 kop -> 36_100 kop.
		const halfBoundary = calculateProgressiveNdflTax(277_500, 0);
		assert.equal(halfBoundary.ndflTaxKop, 36_100);
		assert.equal(halfBoundary.ndfl13TaxKop, 36_100);
		assert.equal(halfBoundary.ndfl15TaxKop, 0);
		assert.equal(halfBoundary.isProgressiveApplied, false);

		// Exact 2.4M boundary: progressive rate does NOT apply at exactly 2,400,000 RUB; +1 kop triggers it.
		const exactThreshold = calculateProgressiveNdflTax(240_000_000, 0);
		assert.equal(exactThreshold.isProgressiveApplied, false);
		const aboveThreshold = calculateProgressiveNdflTax(240_000_001, 0);
		assert.equal(aboveThreshold.isProgressiveApplied, true);

		// Unsafe inputs throw RangeError instead of silent float corruption.
		assert.throws(() => calculateProgressiveNdflTax(Number.MAX_SAFE_INTEGER + 1, 0), RangeError);
		assert.throws(() => calculateProgressiveNdflTax(100_000, Number.MAX_SAFE_INTEGER + 1), RangeError);

		// Non-finite and non-positive payouts keep zero contract.
		assert.deepEqual(calculateProgressiveNdflTax(Number.NaN, 100_000), {
			ndflTaxKop: 0,
			ndfl13TaxKop: 0,
			ndfl15TaxKop: 0,
			effectiveRatePercent: 13,
			isProgressiveApplied: false,
		});
		assert.equal(calculateProgressiveNdflTax(0, 500_000_000).ndflTaxKop, 0);
		assert.equal(calculateProgressiveNdflTax(-100_000, 500_000_000).ndflTaxKop, 0);
	});

	it("3. evaluateAppointmentLabStatus eliminates UUIDv7 prefix collision and trims blank order numbers/IDs", () => {
		const id1 = "01960f00-1234-7000-8000-000000000001";
		const id2 = "01960f00-1234-7000-8000-000000000002";

		const s1 = evaluateAppointmentLabStatus(
			{ id: id1, status: "in_production", dueDate: "2026-12-31" },
			"2026-12-30T10:00:00.000Z",
			"Europe/Moscow",
		);
		const s2 = evaluateAppointmentLabStatus(
			{ id: id2, orderNumber: "   ", status: "in_production", dueDate: "2026-12-31" },
			"2026-12-30T10:00:00.000Z",
			"Europe/Moscow",
		);
		assert.ok(s1 && s2);
		assert.equal(s1.orderNumber, "ЗТЛ-000001");
		assert.equal(s2.orderNumber, "ЗТЛ-000002");
		assert.notEqual(s1.orderNumber, s2.orderNumber);

		const numericZero = evaluateAppointmentLabStatus(
			{ id: id1, orderNumber: 0, status: "in_production" },
			"2026-12-30T10:00:00.000Z",
		);
		assert.equal(numericZero?.orderNumber, "0");

		const blankId = evaluateAppointmentLabStatus(
			{ id: "   ", orderNumber: "   ", status: "in_production" },
			"2026-12-30T10:00:00.000Z",
		);
		assert.equal(blankId?.orderNumber, "ЗТЛ");
	});

	it("4. evaluateAppointmentLabStatus & getPatientActiveLabStatus respect 3 clinicTimezones at NYE midnight", () => {
		const order: MinimalLabOrderForSchedule = {
			id: "01960f00-1234-7000-8000-0000000000aa",
			patientId: "pat-tz",
			status: "in_production",
			dueDate: "2026-12-31",
		};

		// 2026-12-31T20:30Z -> MSK 23:30 (31 Dec, in_lab), Samara 00:30 (1 Jan, overdue +1), VVO 06:30 (1 Jan, overdue +1)
		const instant2030 = "2026-12-31T20:30:00.000Z";
		const msk = evaluateAppointmentLabStatus(order, instant2030, "Europe/Moscow");
		const sam = evaluateAppointmentLabStatus(order, instant2030, "Europe/Samara");
		const vvo = evaluateAppointmentLabStatus(order, instant2030, "Asia/Vladivostok");
		assert.equal(msk?.state, "in_lab");
		assert.equal(msk?.daysOverdue, 0);
		assert.ok(msk?.badgeClass.includes("amber"));
		assert.equal(sam?.state, "overdue");
		assert.equal(sam?.daysOverdue, 1);
		assert.ok(sam?.badgeClass.includes("rose"));
		assert.equal(vvo?.state, "overdue");
		assert.equal(vvo?.daysOverdue, 1);

		// 2026-12-31T14:30Z -> MSK 17:30 (31 Dec), Samara 18:30 (31 Dec), VVO 00:30 (1 Jan, overdue +1)
		const instant1430 = "2026-12-31T14:30:00.000Z";
		assert.equal(evaluateAppointmentLabStatus(order, instant1430, "Europe/Moscow")?.state, "in_lab");
		assert.equal(evaluateAppointmentLabStatus(order, instant1430, "Europe/Samara")?.state, "in_lab");
		assert.equal(evaluateAppointmentLabStatus(order, instant1430, "Asia/Vladivostok")?.state, "overdue");

		// Invalid timezone falls back to Europe/Moscow
		assert.equal(evaluateAppointmentLabStatus(order, instant2030, "+04:00")?.state, "in_lab");
		assert.equal(evaluateAppointmentLabStatus(order, instant2030, "   ")?.state, "in_lab");

		// getPatientActiveLabStatus threads clinicTimezone to prioritize overdue in Samara while ready wins in Moscow
		const orders: MinimalLabOrderForSchedule[] = [
			{ id: "01960f00-1234-7000-8000-0000000000b1", patientId: "pat-tz", status: "ready_in_clinic" },
			order,
		];
		const bestMsk = getPatientActiveLabStatus(orders, "pat-tz", instant2030, "Europe/Moscow");
		const bestSam = getPatientActiveLabStatus(orders, "pat-tz", instant2030, "Europe/Samara");
		assert.equal(bestMsk?.state, "ready_in_clinic");
		assert.ok(bestMsk?.badgeClass.includes("emerald"));
		assert.equal(bestSam?.state, "overdue");
		assert.equal(bestSam?.orderId, order.id);

		// Invalid dueDate string never crashes toISOString() and invalid calendar date is not treated as overdue
		const invalidDateOrder = evaluateAppointmentLabStatus(
			{ id: "ord-bad-date", status: "in_production", dueDate: "not-a-date" },
			instant2030,
			"Europe/Moscow",
		);
		assert.equal(invalidDateOrder?.state, "in_lab");
		assert.equal(invalidDateOrder?.dueDateIso, null);

		const feb30Order = evaluateAppointmentLabStatus(
			{ id: "ord-feb-30", status: "in_production", dueDate: "2026-02-30" },
			"2026-03-10T10:00:00.000Z",
			"Europe/Moscow",
		);
		assert.equal(feb30Order?.state, "in_lab");
		assert.equal(feb30Order?.isOverdue, false);
	});

	it("5. periodontalAndSurgicalDefectsData uses proper Russian ё spelling ('костных краёв')", () => {
		const complexExtraction = CLINICAL_SURGICAL_PRESETS.find(
			(p) => p.code === "SURGERY_EXTRACTION_COMPLEX",
		);
		assert.ok(complexExtraction, "SURGERY_EXTRACTION_COMPLEX preset must exist");
		assert.ok(complexExtraction.defaultTreatmentPlan.includes("костных краёв"));
		assert.equal(complexExtraction.defaultTreatmentPlan.includes("костных краев"), false);
	});
});
