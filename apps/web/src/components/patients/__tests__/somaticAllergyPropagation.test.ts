import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSafetyProfileFromText } from "../safetyMath";

describe("Subagent 4: Somatic Safety & Allergy Propagation to Autopilot", () => {
	// [TEST REMOVAL] anesthesiaRiskBridge (patientProfileToSomaticRiskProfile, getAnesthesiaAutopilotForPatient) deleted via 2FP in ROT-061 W1

	it("parses severe hypertension stage 3, thyrotoxicosis, and beta-blockers from free clinical text", () => {
		const text1 = "Диагноз: ГБ 3 стадии, кризовое течение, АД до 190/110";
		const p1 = parseSafetyProfileFromText(text1);
		assert.equal(p1.hasSevereHypertensionStage3, true);
		assert.equal(p1.hasCardiovascularDisease, true);

		const text2 = "Эндокринолог: Диффузный токсический зоб, тиреотоксикоз средней степени";
		const p2 = parseSafetyProfileFromText(text2);
		assert.equal(p2.hasThyrotoxicosis, true);
		assert.equal(p2.hasCardiovascularDisease, true);

		const text3 = "Постоянная терапия: принимает Конкор (бисопролол 5мг утром)";
		const p3 = parseSafetyProfileFromText(text3);
		assert.equal(p3.takesBetaBlockers, true);
		assert.equal(p3.hasCardiovascularDisease, true);
	});
});
