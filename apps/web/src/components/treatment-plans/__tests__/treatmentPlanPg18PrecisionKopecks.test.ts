/**
 * treatmentPlanPg18PrecisionKopecks.test.ts — целочисленная точность копеек при персистенции в PG18.
 * (Мандат 8b: строго <= 120 строк).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildStagesFromPlanItems } from "../treatmentPlanStagesEngine";

describe("Universal Multi-Specialist — Точность копеек в PG18", () => {
	it("maintains integer kopeck precision across multiple items without floating point drift", () => {
		const rawItems = [
			{ id: "i1", name: "Услуга 1", quantity: 3, price: 333.33, discount: 10.15, phase: 1 },
			{ id: "i2", name: "Услуга 2", quantity: 2, price: 666.67, discount: 20.3, phase: 1 },
		];

		const stages = buildStagesFromPlanItems(rawItems);
		assert.equal(stages.length, 1);
		const st = stages[0]!;
		assert.equal(st.totalKopecks, 230288);
	});

	it("sets stage status = 'completed' when all stage items are done", () => {
		const rawItems = [
			{ id: "raw-1", phase: 1, priceId: "A16.07.002", name: "Лечение кариеса", price: 5000, quantity: 1, isCompleted: true },
			{ id: "raw-2", phase: 1, priceId: "A16.07.030", name: "Лечение каналов", price: 6000, quantity: 1, status: "completed" },
			{ id: "raw-3", phase: 2, priceId: "A16.07.004", name: "Коронка", price: 18000, quantity: 1, isCompleted: false },
		];

		const stages = buildStagesFromPlanItems(rawItems);
		assert.equal(stages.length, 2);
		assert.equal(stages[0]!.stageNumber, 1);
		assert.equal(stages[0]!.status, "completed");
		assert.equal(stages[0]!.items[0]!.isCompleted, true);
		assert.equal(stages[0]!.items[1]!.isCompleted, true);
		assert.equal(stages[1]!.stageNumber, 2);
		assert.equal(stages[1]!.status, "agreed");
		assert.equal(stages[1]!.items[0]!.isCompleted, false);
	});
});
