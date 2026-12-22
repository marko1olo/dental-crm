import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { serializeTreatmentPlan } from "../../routes/odontogram/planHelpers.js";
import type { TreatmentPlanRow } from "../../routes/odontogram/types.js";

describe("planHelpers.serializeTreatmentPlan kopecks contract", () => {
	test("exposes exact planDiscountKopecks and derives planDiscountRub via kopecksToRubles", () => {
		const now = new Date("2026-12-21T22:30:00.000Z");
		const plan: TreatmentPlanRow = {
			id: "01940000-0000-7000-8000-000000000001",
			organizationId: "01940000-0000-7000-8000-000000000002",
			patientId: "01940000-0000-7000-8000-000000000003",
			doctorId: null,
			name: "План терапии",
			title: "План терапии",
			diagnosisIcd10: "K02.1",
			diagnosisTitle: "Кариес дентина",
			status: "Draft",
			totalPrice: "1000.00",
			totalPriceKopecks: 100_000n,
			patientSignature: null,
			planGroupId: null,
			groupName: null,
			isAlternative: false,
			alternativeTier: null,
			alternativeStatus: "proposed",
			declinedReason: null,
			activePriceFreezeTokenId: null,
			priceFreezePolicy: "standard_30_days",
			priceFrozenUntil: null,
			discountMode: "plan_fixed",
			planDiscountPercent: "0",
			planDiscountKopecks: 12_345n,
			approvedAt: null,
			createdAt: now,
			updatedAt: now,
		};

		const serialized = serializeTreatmentPlan(plan, []);
		assert.equal(serialized.planDiscountKopecks, 12_345);
		assert.equal(serialized.planDiscountRub, 123.45);
	});
});
