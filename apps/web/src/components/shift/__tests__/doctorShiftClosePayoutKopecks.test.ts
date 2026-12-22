import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { kopecksToRubles } from "@dental/shared";
import { calculateDoctorShiftPayoutKopecks } from "../doctorShiftClose/useDoctorShiftCloseModalLogic";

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
		// 123455 * 3330 / 10000 = 41110.515 -> 41111 коп. (411.11 ₽)
		assert.equal(payoutKop, 41_111);
		assert.equal(kopecksToRubles(payoutKop), 411.11);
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
		// База = 150075 - 26620 = 123455 коп. -> 41111 коп. (411.11 ₽)
		assert.equal(payoutKop, 41_111);
	});

	it("salary_plus_bonus складывает оклад и комиссию строго в копейках", () => {
		const payoutKop = calculateDoctorShiftPayoutKopecks({
			compensationModel: "salary_plus_bonus",
			totalRevenueRub: 1234.55,
			doctorCommissionPct: 33.3,
			estimatedDoctorPayoutRub: 411.11,
			commissionPct: 33.3,
			labDeductionsRub: 0,
			fixedRentRub: 0,
			baseSalaryRub: 2500.45,
		});
		// 250045 + 41111 = 291156 коп. (2911.56 ₽)
		assert.equal(payoutKop, 291_156);
		assert.equal(kopecksToRubles(payoutKop), 2911.56);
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
});
