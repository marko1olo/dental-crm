import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
	validateLabOrderInput,
	isValidVitaShade,
	type LabOrderValidationInput,
} from "@dental/shared";

describe("dentalLabOrderValidator", () => {
	it("validates VITA shades correctly (Classical, Bleach, 3D-Master)", () => {
		assert.strictEqual(isValidVitaShade("A1"), true);
		assert.strictEqual(isValidVitaShade("A2"), true);
		assert.strictEqual(isValidVitaShade("A3.5"), true);
		assert.strictEqual(isValidVitaShade("B3"), true);
		assert.strictEqual(isValidVitaShade("C2"), true);
		assert.strictEqual(isValidVitaShade("D4"), true);
		assert.strictEqual(isValidVitaShade("BL1"), true);
		assert.strictEqual(isValidVitaShade("OM2"), true);
		assert.strictEqual(isValidVitaShade("2M2"), true);
		assert.strictEqual(isValidVitaShade("3L1.5"), true);
		assert.strictEqual(isValidVitaShade(""), false);
		assert.strictEqual(isValidVitaShade(null), false);
		assert.strictEqual(isValidVitaShade("X"), false);
	});

	it("passes validation with valid form data and calculates SLA risk", () => {
		const input: LabOrderValidationInput = {
			patientId: "pat-100",
			patientName: "Алексеев Владимир Сергеевич",
			doctorId: "doc-1",
			doctorName: "Д-р Иванов А.И.",
			selectedTeeth: [16, 17],
			constructionType: "single_crown",
			material: "zirconia",
			shadeFinal: "A2",
			dueDate: "2026-10-20",
			scheduledVisitDate: "2026-10-22",
			totalLabPriceRub: 14000,
		};
		const result = validateLabOrderInput(input);
		assert.strictEqual(result.isValid, true);
		assert.strictEqual(result.errors.length, 0);
		assert.notStrictEqual(result.slaRisk, undefined);
	});

	it("fails validation when patient name or teeth/jawScope are missing", () => {
		const inputNoPatient: LabOrderValidationInput = {
			patientName: "",
			selectedTeeth: [16],
			constructionType: "single_crown",
			material: "zirconia",
		};
		const res1 = validateLabOrderInput(inputNoPatient);
		assert.strictEqual(res1.isValid, false);

		const inputNoTeeth: LabOrderValidationInput = {
			patientName: "Иванов И.И.",
			selectedTeeth: [],
			jawScope: null,
			constructionType: "single_crown",
			material: "zirconia",
		};
		const res2 = validateLabOrderInput(inputNoTeeth);
		assert.strictEqual(res2.isValid, false);
	});

	it("handles jawScope, invalid teeth, and SLA overdue warnings", () => {
		const inputJaw: LabOrderValidationInput = {
			patientName: "Иванов И.И.",
			selectedTeeth: [],
			jawScope: "upper",
			constructionType: "all_on_arch",
			material: "zirconia",
		};
		assert.strictEqual(validateLabOrderInput(inputJaw).isValid, true);

		const inputInvalidFdi: LabOrderValidationInput = {
			patientName: "Иванов И.И.",
			selectedTeeth: [99],
			constructionType: "single_crown",
			material: "zirconia",
		};
		assert.strictEqual(validateLabOrderInput(inputInvalidFdi).isValid, false);

		const inputConflict: LabOrderValidationInput = {
			patientName: "Иванов И.И.",
			selectedTeeth: [21],
			constructionType: "single_crown",
			material: "zirconia",
			dueDate: "2026-10-25",
			scheduledVisitDate: "2026-10-20",
		};
		const resConflict = validateLabOrderInput(inputConflict);
		assert.strictEqual(resConflict.isValid, true);
		assert.strictEqual(resConflict.slaRisk, "breached_overdue");
	});
});
