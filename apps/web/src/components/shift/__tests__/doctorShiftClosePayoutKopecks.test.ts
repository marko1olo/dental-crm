import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import { kopecksToRubles } from "@dental/shared";
import { DoctorShiftCloseCompensationModel } from "../doctorShiftClose/DoctorShiftCloseCompensationModel";
import {
	calculateDoctorShiftPayoutKopecks,
	useDoctorShiftCloseModalLogic,
} from "../doctorShiftClose/useDoctorShiftCloseModalLogic";

function captureHook<T>(hookFn: () => T): T {
	let captured: T | undefined;
	const Harness: React.FC = () => {
		captured = hookFn();
		return null;
	};
	renderToStaticMarkup(React.createElement(Harness));
	if (captured === undefined) {
		throw new Error("Hook did not execute during SSR harness render");
	}
	return captured;
}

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
});

describe("useDoctorShiftCloseModalLogic & UI: no phantom 25% / 2500 ₽ / 3500 ₽ defaults", () => {
	const baseStats = {
		totalAppointments: 4,
		completedCount: 4,
		inProgressCount: 0,
		totalRevenueRub: 10_000,
		estimatedDoctorPayoutRub: 0,
		hasActiveOvertime: false,
	};

	it("keeps explicit 0% rate and initializes rent/base salary to 0 ₽", () => {
		const state = captureHook(() =>
			useDoctorShiftCloseModalLogic({
				shiftStats: { ...baseStats, doctorCommissionPct: 0 },
				onConfirmClose: () => {},
			}),
		);
		assert.equal(state.commissionPct, 0);
		assert.equal(state.commissionRateConfigured, true);
		assert.equal(state.fixedRentRub, 0);
		assert.equal(state.baseSalaryRub, 0);
		assert.equal(state.calculatedPayoutRub, 0);

		const html = renderToStaticMarkup(
			React.createElement(DoctorShiftCloseCompensationModel, {
				shiftStats: { ...baseStats, doctorCommissionPct: 0 },
				compensationModel: "piece_rate",
				onSetCompensationModel: () => {},
				commissionPct: state.commissionPct,
				onSetCommissionPct: () => {},
				commissionRateConfigured: state.commissionRateConfigured,
				labDeductionsRub: state.labDeductionsRub,
				onSetLabDeductionsRub: () => {},
				fixedRentRub: state.fixedRentRub,
				onSetFixedRentRub: () => {},
				baseSalaryRub: state.baseSalaryRub,
				onSetBaseSalaryRub: () => {},
				calculatedPayoutRub: state.calculatedPayoutRub,
			}),
		);
		assert.ok(html.includes("Ставка 0%"));
		assert.ok(html.includes('value="0"'));
		assert.equal(html.includes("25%"), false);
		assert.equal(html.includes("Ставка не задана"), false);
	});

	it("marks null or undefined rate as unconfigured without inventing 25%, 2500 ₽, or 3500 ₽", () => {
		const rawRates: ReadonlyArray<number | null> = [null];
		// Simulate untyped legacy JSON where doctorCommissionPct arrives omitted (undefined)
		const parsedUndefinedStats = JSON.parse(JSON.stringify(baseStats));
		const cases: ReadonlyArray<typeof baseStats & { doctorCommissionPct: number | null }> = [
			...rawRates.map((pct) => ({ ...baseStats, doctorCommissionPct: pct })),
			parsedUndefinedStats,
		];
		for (const stats of cases) {
			const state = captureHook(() =>
				useDoctorShiftCloseModalLogic({
					shiftStats: stats,
					onConfirmClose: () => {},
				}),
			);
			assert.equal(state.commissionPct, null);
			assert.equal(state.commissionRateConfigured, false);
			assert.equal(state.fixedRentRub, 0);
			assert.equal(state.baseSalaryRub, 0);
			assert.equal(state.calculatedPayoutRub, 0);
		}

		const htmlPieceRate = renderToStaticMarkup(
			React.createElement(DoctorShiftCloseCompensationModel, {
				shiftStats: { ...baseStats, doctorCommissionPct: null },
				compensationModel: "piece_rate",
				onSetCompensationModel: () => {},
				commissionPct: null,
				onSetCommissionPct: () => {},
				commissionRateConfigured: false,
				labDeductionsRub: 0,
				onSetLabDeductionsRub: () => {},
				fixedRentRub: 0,
				onSetFixedRentRub: () => {},
				baseSalaryRub: 0,
				onSetBaseSalaryRub: () => {},
				calculatedPayoutRub: 0,
			}),
		);
		assert.ok(htmlPieceRate.includes("Ставка не задана"));
		assert.ok(htmlPieceRate.includes('placeholder="Не задана"'));
		assert.ok(htmlPieceRate.includes('value=""'));
		assert.equal(htmlPieceRate.includes("25%"), false);

		const htmlSalaryBonus = renderToStaticMarkup(
			React.createElement(DoctorShiftCloseCompensationModel, {
				shiftStats: { ...baseStats, doctorCommissionPct: null },
				compensationModel: "salary_plus_bonus",
				onSetCompensationModel: () => {},
				commissionPct: null,
				onSetCommissionPct: () => {},
				commissionRateConfigured: false,
				labDeductionsRub: 0,
				onSetLabDeductionsRub: () => {},
				fixedRentRub: 0,
				onSetFixedRentRub: () => {},
				baseSalaryRub: 0,
				onSetBaseSalaryRub: () => {},
				calculatedPayoutRub: 0,
			}),
		);
		assert.ok(htmlSalaryBonus.includes("ставка не задана"));
		assert.equal(htmlSalaryBonus.includes("25%"), false);
		assert.equal(htmlSalaryBonus.includes("2 500"), false);
		assert.equal(htmlSalaryBonus.includes("2500"), false);
	});
});
