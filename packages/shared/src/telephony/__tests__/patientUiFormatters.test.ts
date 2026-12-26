import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatPatientInitials } from "../patientUiFormatters.js";

describe("ROT-051: formatPatientInitials Unicode-safe letter selection", () => {
	it("extracts initials from Cyrillic, Latin, single-word, and punctuated names", () => {
		assert.equal(formatPatientInitials("Иванов Иван Иванович"), "ИИ");
		assert.equal(formatPatientInitials("Смирнова Елена"), "СЕ");
		assert.equal(formatPatientInitials("Анна"), "АН");
		assert.equal(formatPatientInitials("Иван"), "ИВ");
		assert.equal(formatPatientInitials("ёлка"), "ЁЛ");
		assert.equal(formatPatientInitials("John Doe"), "JD");
		assert.equal(formatPatientInitials("Alice"), "AL");
		assert.equal(formatPatientInitials("А"), "А");
		assert.equal(formatPatientInitials("И. О."), "ИО");
		assert.equal(formatPatientInitials("(Смирнова) Елена"), "СЕ");
		assert.equal(formatPatientInitials("+7 (999) Иванов Иван"), "ИИ");
		assert.equal(formatPatientInitials("Звонок +79991234567"), "ЗВ");
	});

	it("never emits phone punctuation or digits such as '+('", () => {
		assert.equal(formatPatientInitials("+7 (999) 123-45-67"), "??");
		assert.equal(formatPatientInitials("+79991234567"), "??");
		assert.equal(formatPatientInitials("8 800 555-35-35"), "??");
		assert.equal(formatPatientInitials("123 456"), "??");
		assert.equal(formatPatientInitials("---"), "??");
		assert.equal(formatPatientInitials(""), "??");
		assert.equal(formatPatientInitials("   "), "??");
		assert.equal(formatPatientInitials(null), "??");
		assert.equal(formatPatientInitials(undefined), "??");
	});
});
