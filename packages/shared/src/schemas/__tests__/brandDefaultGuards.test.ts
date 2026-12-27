import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { exportDsdToLabAndPlanSchema } from "../../aesthetic/dsdGeometry.js";
import { anesthesiaLogRecordSchema } from "../imagingSessionAndAnesthesiaSchemas.js";

describe("Neutral Zod schema defaults without commercial brands", () => {
	it("exportDsdToLabAndPlanSchema defaults material to neutral clinical Russian without E.max/DSD jargon", () => {
		const parsed = exportDsdToLabAndPlanSchema.parse({
			designId: "11111111-1111-4111-8111-111111111111",
		});
		assert.equal(parsed.material, "Керамика (восковое и временное моделирование)");
		assert.ok(parsed.material.length >= 1 && parsed.material.length <= 120);
		assert.doesNotMatch(parsed.material, /e\.?\s*max|dsd|wax-?up|mock-?up/i);

		// Explicit valid value is still accepted
		const custom = exportDsdToLabAndPlanSchema.parse({
			designId: "11111111-1111-4111-8111-111111111111",
			material: "Прессованная керамика",
		});
		assert.equal(custom.material, "Прессованная керамика");

		// Empty string still fails .min(1)
		const emptyRejected = exportDsdToLabAndPlanSchema.safeParse({
			designId: "11111111-1111-4111-8111-111111111111",
			material: "   ",
		});
		assert.equal(emptyRejected.success, false);
	});

	it("anesthesiaLogRecordSchema defaults drugBrandName to empty string without commercial brand", () => {
		const parsed = anesthesiaLogRecordSchema.parse({
			organizationId: "11111111-1111-4111-8111-111111111111",
			patientId: "22222222-2222-4222-8222-222222222222",
			technique: "infiltration",
			drug: "articaine",
			totalDoseMg: 68,
			maxAllowedDoseMg: 490,
		});
		assert.equal(parsed.drugBrandName, "");
		assert.doesNotMatch(parsed.drugBrandName, /ультракаин|ultracain|септанест|убистезин/i);

		// Explicit brand entered by clinic is preserved verbatim
		const explicit = anesthesiaLogRecordSchema.parse({
			organizationId: "11111111-1111-4111-8111-111111111111",
			patientId: "22222222-2222-4222-8222-222222222222",
			technique: "infiltration",
			drug: "articaine",
			drugBrandName: "Артикаин 4%",
			totalDoseMg: 68,
			maxAllowedDoseMg: 490,
		});
		assert.equal(explicit.drugBrandName, "Артикаин 4%");
	});
});
