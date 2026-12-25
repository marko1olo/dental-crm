/**
 * dirtyDataCsvFormulaInjection6G.test.ts — 6G mutation tests for CSV Formula Injection protection
 * in normalizePatientImportText (dirtyDataFieldSanitizers.ts) using @dental/shared SSOT escapeCsvCell.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitLine } from "@dental/shared";
import {
	normalizePatientImportText,
	sanitizePhoneValue,
} from "./dirtyDataFieldSanitizers.js";

describe("dirtyDataFieldSanitizers — CSV Formula Injection & E.164 phone preservation (6G)", () => {
	it("neutralizes =, +, -, @ and leading-whitespace formula payloads in free-text import rows", () => {
		const payloads = [
			"=CMD|' /C calc'!A0",
			"  =1+1",
			"+1+1",
			"@SUM(A1:A10)",
			"-1+1",
			"\t=HYPERLINK(\"http://evil.example\")",
		];

		for (const payload of payloads) {
			const normalized = normalizePatientImportText(payload);
			const lines = normalized.split("\n");
			assert.equal(lines.length, 2, `Expected header + 1 row for payload: ${payload}`);
			const dataLine = lines[1] ?? "";
			const cells = splitLine(dataLine, ";");
			assert.equal(cells.length, 4, `Expected 4 columns for payload: ${payload}`);
			const commentCell = cells[3] ?? "";
			assert.ok(
				commentCell.startsWith("'"),
				`Expected formula payload "${payload}" to be neutralized with leading apostrophe, got: ${commentCell}`,
			);
		}
	});

	it("preserves valid E.164 phone numbers without leading apostrophe while neutralizing malicious comment column", () => {
		const rawLine = "+7 (999) 123-45-67 Иванов Иван Иванович 15.05.1988";
		const normalized = normalizePatientImportText(rawLine);
		const lines = normalized.split("\n");
		assert.equal(lines.length, 2);
		assert.equal(lines[0], "ФИО;Телефон;Дата рождения;Комментарий");

		const cells = splitLine(lines[1] ?? "", ";");
		assert.equal(cells[0], "Иванов Иван Иванович");
		assert.equal(cells[1], "+79991234567", "Valid E.164 phone must never be corrupted with leading apostrophe");
		assert.equal(cells[2], "1988-05-15");
		assert.ok(
			(cells[3] ?? "").startsWith("'+7 (999) 123-45-67"),
			`Raw comment starting with '+' must be formula-escaped, got: ${cells[3]}`,
		);
		assert.equal(sanitizePhoneValue(cells[1]).primaryPhone, "+79991234567");
	});

	it("properly RFC-4180 quotes formula payloads containing semicolons and double quotes", () => {
		const rawLine = '=CMD|" /C calc"!A0;Иванов;89001112233';
		const normalized = normalizePatientImportText(rawLine);
		const dataLine = normalized.split("\n")[1] ?? "";
		const cells = splitLine(dataLine, ";");
		assert.equal(cells.length, 4, "Semicolons inside payload must not split CSV columns");
		assert.equal(cells[1], "+79001112233");
		assert.ok((cells[3] ?? "").startsWith("'="));
	});
});
