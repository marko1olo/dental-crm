import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatPatientBirthAndAge } from "../headerModules/patientHeaderTypes";

describe("PatientHeaderCard — Birth Date & Age Formatting", () => {
	it("1. Formats patient birth date and Russian age correctly", () => {
		const today = new Date();
		const birth30 = new Date(today.getFullYear() - 30, today.getMonth(), today.getDate()).toISOString();
		const formatted30 = formatPatientBirthAndAge(birth30);
		assert.ok(formatted30.includes("30 лет"));

		const birth21 = new Date(today.getFullYear() - 21, today.getMonth(), today.getDate()).toISOString();
		const formatted21 = formatPatientBirthAndAge(birth21);
		assert.ok(formatted21.includes("21 год"));

		const birth24 = new Date(today.getFullYear() - 24, today.getMonth(), today.getDate()).toISOString();
		const formatted24 = formatPatientBirthAndAge(birth24);
		assert.ok(formatted24.includes("24 года"));
	});
});
