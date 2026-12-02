import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	type DoctorCategoryPerformanceInput,
	calculateDoctorPieceRatePayout,
	calculateVisitMargin,
	formatKopecksToRublesDisplay,
	parseRublesToKopecks,
} from "@dental/shared";
import { STATUTORY_ORDER_804N_PRESETS } from "../../catalog/pricelist/servicePricelistPresets";

describe("Doctor Piece-Rate Payouts & Pricelist Kopecks Calculation", () => {
	it("Номенклатура услуг содержит базовые расценки в копейках", () => {
		assert.ok(STATUTORY_ORDER_804N_PRESETS.length >= 20);
		const cariesService = STATUTORY_ORDER_804N_PRESETS.find(
			(s) => s.code804n === "A16.07.002.001" || s.id.includes("caries"),
		);
		assert.ok(cariesService && cariesService.basePriceKopecks > 0);
	});

	it("Рассчитывает валовую и чистую маржу визита в целых копейках, включая 100% гарантийную скидку", () => {
		const profitable = calculateVisitMargin({
			visitId: "vis-margin-1",
			totalBilledKopecks: 450000,
			discountKopecks: 0,
			visitDurationMinutes: 30,
			chairCostPerOccupiedMinuteKopecks: 1500,
			consumablesCostKopecks: 45000,
			doctorCommissionKopecks: 112500,
			labCostKopecks: 0,
		});
		assert.equal(profitable.netRevenueKopecks, 450000);
		assert.equal(profitable.grossProfitKopecks, 405000);
		assert.equal(profitable.grossMarginPercent, 90);
		assert.equal(profitable.netProfitKopecks, 247500);
		assert.equal(profitable.isProfitable, true);

		const warrantyRework = calculateVisitMargin({
			visitId: "vis-warranty-100",
			totalBilledKopecks: 450000,
			discountKopecks: 450000,
			visitDurationMinutes: 30,
			chairCostPerOccupiedMinuteKopecks: 1500,
			consumablesCostKopecks: 45000,
			doctorCommissionKopecks: 0,
			labCostKopecks: 0,
		});
		assert.equal(warrantyRework.netRevenueKopecks, 0);
		assert.equal(warrantyRework.grossProfitKopecks, -45000);
		assert.equal(warrantyRework.grossMarginPercent, -100);
		assert.equal(warrantyRework.isProfitable, false);
		assert.ok(Number.isFinite(warrantyRework.netMarginPercent));
	});

	it("Рассчитывает стандартную сдельную выплату терапевта", () => {
		const input: DoctorCategoryPerformanceInput = {
			therapyRevenueKopecks: 45000000,
			therapyRatePct: 25,
			orthopedicsRevenueKopecks: 0,
			orthopedicsRatePct: 0,
			surgeryRevenueKopecks: 0,
			surgeryRatePct: 0,
			hygieneRevenueKopecks: 8000000,
			hygieneRatePct: 30,
			labOrdersCostKopecks: 0,
			labDeductionPct: 100,
			materialCostKopecks: 3500000,
			materialDeductionPct: 0,
			baseShiftSalaryKopecks: 0,
		};
		const result = calculateDoctorPieceRatePayout(input);
		assert.equal(result.accruedTherapyKopecks, 11250000);
		assert.equal(result.accruedHygieneKopecks, 2400000);
		assert.equal(result.grossAccruedCommissionKopecks, 13650000);
		assert.equal(result.totalDeductionsKopecks, 0);
		assert.equal(result.netPayoutKopecks, 13650000);
	});

	it("Рассчитывает выплату ортопеда с удержанием лаборатории ЗТЛ", () => {
		const input: DoctorCategoryPerformanceInput = {
			therapyRevenueKopecks: 0,
			therapyRatePct: 0,
			orthopedicsRevenueKopecks: 80000000,
			orthopedicsRatePct: 20,
			surgeryRevenueKopecks: 0,
			surgeryRatePct: 0,
			hygieneRevenueKopecks: 0,
			hygieneRatePct: 0,
			labOrdersCostKopecks: 24000000,
			labDeductionPct: 100,
			materialCostKopecks: 0,
			materialDeductionPct: 0,
			baseShiftSalaryKopecks: 0,
		};
		const result = calculateDoctorPieceRatePayout(input);
		assert.equal(result.accruedOrthopedicsKopecks, 16000000);
		assert.equal(result.withheldLabKopecks, 24000000);
		assert.equal(result.netPayoutKopecks, -8000000);
	});

	it("Форматирует и парсит копейки строго целочисленно", () => {
		const formatted = formatKopecksToRublesDisplay(125050);
		assert.ok(formatted.includes("1") && formatted.includes("250,50") && formatted.includes("₽"));
		assert.equal(parseRublesToKopecks("1 250,50"), 125050);
		assert.equal(parseRublesToKopecks("500"), 50000);
	});
});
