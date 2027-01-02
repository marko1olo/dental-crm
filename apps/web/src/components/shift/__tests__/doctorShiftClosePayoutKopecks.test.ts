import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { kopecksToRubles } from "@dental/shared";
import {
	calculateDoctorShiftPayoutKopecks,
	resolveConfiguredCommissionPct,
} from "../doctorShiftPayout";

describe("D-19 calculateDoctorShiftPayoutKopecks: целочисленные копейки без округления до рубля", () => {
	it("piece_rate сохраняет копейки при 1 234.55 ₽ × 33.3%", () => {
		const payoutKop = calculateDoctorShiftPayoutKopecks({
			compensationModel: "piece_rate",
			totalRevenueRub: 1234.55,
			doctorCommissionPct: 25,
			estimatedDoctorPayoutRub: 308.64,
			commissionPct: 33.3,
			labDeductionsRub: 0,
			fixedRentRub: 0,
			baseSalaryRub: 0,
		});
		// percentageOfKopecks truncates: trunc(123455 * 3330 / 10000) = 41110 коп. (411.10 ₽)
		assert.equal(payoutKop, 41_110);
		assert.equal(kopecksToRubles(payoutKop), 411.1);
	});

	it("piece_rate с вычетом ЗТЛ не теряет дробные копейки", () => {
		const payoutKop = calculateDoctorShiftPayoutKopecks({
			compensationModel: "piece_rate",
			totalRevenueRub: 1500.75,
			doctorCommissionPct: 30,
			estimatedDoctorPayoutRub: 450.23,
			commissionPct: 33.3,
			labDeductionsRub: 266.2,
			fixedRentRub: 0,
			baseSalaryRub: 0,
		});
		// База = 150075 - 26620 = 123455 коп. -> trunc(123455 * 3330 / 10000) = 41110 коп.
		assert.equal(payoutKop, 41_110);
	});

	it("salary_plus_bonus складывает оклад и комиссию строго в копейках", () => {
		const payoutKop = calculateDoctorShiftPayoutKopecks({
			compensationModel: "salary_plus_bonus",
			totalRevenueRub: 1234.55,
			doctorCommissionPct: 33.3,
			estimatedDoctorPayoutRub: 411.1,
			commissionPct: 33.3,
			labDeductionsRub: 0,
			fixedRentRub: 0,
			baseSalaryRub: 2500.45,
		});
		// 250045 + 41110 = 291155 коп. (2911.55 ₽)
		assert.equal(payoutKop, 291_155);
		assert.equal(kopecksToRubles(payoutKop), 2911.55);
	});

	it("chair_rental вычитает аренду и ЗТЛ без float-дрейфа (0.3 - 0.1 - 0.2 === 0)", () => {
		const zeroExactKop = calculateDoctorShiftPayoutKopecks({
			compensationModel: "chair_rental",
			totalRevenueRub: 1000.3,
			doctorCommissionPct: 25,
			estimatedDoctorPayoutRub: 0,
			commissionPct: 25,
			labDeductionsRub: 200.1,
			fixedRentRub: 800.2,
			baseSalaryRub: 0,
		});
		assert.equal(zeroExactKop, 0);

		const positiveKop = calculateDoctorShiftPayoutKopecks({
			compensationModel: "chair_rental",
			totalRevenueRub: 10_000.99,
			doctorCommissionPct: 25,
			estimatedDoctorPayoutRub: 0,
			commissionPct: 25,
			labDeductionsRub: 1200.33,
			fixedRentRub: 3500.11,
			baseSalaryRub: 0,
		});
		// 1000099 - 120033 - 350011 = 530055 коп. (5300.55 ₽)
		assert.equal(positiveKop, 530_055);
		assert.equal(kopecksToRubles(positiveKop), 5300.55);

		const clampedKop = calculateDoctorShiftPayoutKopecks({
			compensationModel: "chair_rental",
			totalRevenueRub: 1000,
			doctorCommissionPct: 25,
			estimatedDoctorPayoutRub: 0,
			commissionPct: 25,
			labDeductionsRub: 900,
			fixedRentRub: 3500,
			baseSalaryRub: 0,
		});
		assert.equal(clampedKop, 0);
	});

	it("preserves explicit 0% commission without substituting 25% or leaking estimated payout", () => {
		const pieceRateKop = calculateDoctorShiftPayoutKopecks({
			compensationModel: "piece_rate",
			totalRevenueRub: 10_000,
			doctorCommissionPct: 0,
			estimatedDoctorPayoutRub: 2_500,
			commissionPct: 0,
			labDeductionsRub: 0,
			fixedRentRub: 0,
			baseSalaryRub: 0,
		});
		assert.equal(pieceRateKop, 0);

		const salaryBonusKop = calculateDoctorShiftPayoutKopecks({
			compensationModel: "salary_plus_bonus",
			totalRevenueRub: 10_000,
			doctorCommissionPct: 0,
			estimatedDoctorPayoutRub: 2_500,
			commissionPct: 0,
			labDeductionsRub: 0,
			fixedRentRub: 0,
			baseSalaryRub: 1_500,
		});
		assert.equal(salaryBonusKop, 150_000);
	});

	it("returns zero bonus when commissionPct is null (unconfigured) without inventing 25%", () => {
		const pieceRateKop = calculateDoctorShiftPayoutKopecks({
			compensationModel: "piece_rate",
			totalRevenueRub: 20_000,
			doctorCommissionPct: null,
			estimatedDoctorPayoutRub: 5_000,
			commissionPct: null,
			labDeductionsRub: 0,
			fixedRentRub: 0,
			baseSalaryRub: 0,
		});
		assert.equal(pieceRateKop, 0);

		const salaryBonusKop = calculateDoctorShiftPayoutKopecks({
			compensationModel: "salary_plus_bonus",
			totalRevenueRub: 20_000,
			doctorCommissionPct: null,
			estimatedDoctorPayoutRub: 5_000,
			commissionPct: null,
			labDeductionsRub: 0,
			fixedRentRub: 0,
			baseSalaryRub: 0,
		});
		assert.equal(salaryBonusKop, 0);
	});

	it("resolveConfiguredCommissionPct accepts 0..100 and rejects out-of-range/non-finite", () => {
		assert.equal(resolveConfiguredCommissionPct(0), 0);
		assert.equal(resolveConfiguredCommissionPct(33.5), 33.5);
		assert.equal(resolveConfiguredCommissionPct(100), 100);
		assert.equal(resolveConfiguredCommissionPct(-1), null);
		assert.equal(resolveConfiguredCommissionPct(101), null);
		assert.equal(resolveConfiguredCommissionPct(Number.NaN), null);
		assert.equal(resolveConfiguredCommissionPct(Number.POSITIVE_INFINITY), null);
		assert.equal(resolveConfiguredCommissionPct(null), null);
		assert.equal(resolveConfiguredCommissionPct(undefined), null);
	});
});
