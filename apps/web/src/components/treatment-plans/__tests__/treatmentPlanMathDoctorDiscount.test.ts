/**
 * treatmentPlanMathDoctorDiscount.test.ts — скидки врача и гарантия 100% (Мандат 8e).
 * (Мандат 8b: строго <= 120 строк).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Kopecks } from "@dental/shared";
import { applyDoctorDiscountToStages } from "../treatmentPlanPricingEngine";
import type { TreatmentPlanStage } from "../types";

describe("treatmentPlanMath — Скидки врача и гарантия (Мандат 8e)", () => {
	const sampleStages: TreatmentPlanStage[] = [
		{
			stageNumber: 1,
			stageKind: "stage_1_therapy",
			title: "Реставрация зубов",
			subtitle: "Эстетическое восстановление",
			clinicalGoal: "Восстановление формы коронок",
			order804nCodes: ["A16.07.002.001"],
			totalRub: 20000,
			totalKopecks: 2000000 as Kopecks,
			estimatedWeeks: 1,
			estimatedVisits: 1,
			items: [
				{
					id: "i1",
					name: "Реставрация 11 зуба",
					code804n: "A16.07.002.001",
					category: "Терапия",
					stageKind: "stage_1_therapy",
					unitPriceRub: 10000,
					priceRub: 10000,
					quantity: 1,
					discountRub: 0,
				},
				{
					id: "i2",
					name: "Реставрация 21 зуба",
					code804n: "A16.07.002.001",
					category: "Терапия",
					stageKind: "stage_1_therapy",
					unitPriceRub: 10000,
					priceRub: 10000,
					quantity: 1,
					discountRub: 0,
				},
			],
		},
	];

	it("applies 20% doctor discount accurately", () => {
		const discounted = applyDoctorDiscountToStages(sampleStages, 20);
		assert.equal(discounted[0]?.totalRub, 16000);
		assert.equal(discounted[0]?.totalKopecks, 1600000 as Kopecks);
		assert.equal(discounted[0]?.items[0]?.priceRub, 8000);
		assert.equal(discounted[0]?.items[0]?.discountRub, 2000);
	});

	it("applies 100% guarantee discount (0 ₽ clinical warranty case)", () => {
		const freeWarranty = applyDoctorDiscountToStages(sampleStages, 100);
		assert.equal(freeWarranty[0]?.totalRub, 0);
		assert.equal(freeWarranty[0]?.totalKopecks, 0 as Kopecks);
		assert.equal(freeWarranty[0]?.items[0]?.priceRub, 0);
		assert.equal(freeWarranty[0]?.items[0]?.discountRub, 10000);
	});

	it("clamps invalid discount percentages to [0, 100]", () => {
		const negative = applyDoctorDiscountToStages(sampleStages, -15);
		assert.equal(negative[0]?.totalRub, 20000);

		const excessive = applyDoctorDiscountToStages(sampleStages, 150);
		assert.equal(excessive[0]?.totalRub, 0);
	});

	it("applies fractional 19.99% discount without basis-points float crash", () => {
		const discounted = applyDoctorDiscountToStages(sampleStages, 19.99);
		// 10000 руб = 1_000_000 коп; 19.99% = 1999 б.п. -> скидка 199900 коп (1999 руб), итог 8001 руб
		assert.equal(discounted[0]?.items[0]?.discountRub, 1999);
		assert.equal(discounted[0]?.items[0]?.priceRub, 8001);
		assert.equal(discounted[0]?.totalKopecks, 1600200 as Kopecks);
		assert.equal(discounted[0]?.totalRub, 16002);
	});

	it("handles large sums above 2^31 kopecks accurately", () => {
		const largeStages: TreatmentPlanStage[] = [
			{
				...sampleStages[0]!,
				totalRub: 30_000_000,
				totalKopecks: 3_000_000_000 as Kopecks,
				items: [
					{
						...sampleStages[0]!.items[0]!,
						unitPriceRub: 30_000_000,
						priceRub: 30_000_000,
					},
				],
			},
		];
		const discounted = applyDoctorDiscountToStages(largeStages, 19.99);
		assert.equal(discounted[0]?.items[0]?.discountRub, 5_997_000);
		assert.equal(discounted[0]?.totalKopecks, 2_400_300_000 as Kopecks);
		assert.equal(discounted[0]?.totalRub, 24_003_000);
	});
});
