/**
 * imagingFilenameParser.test.ts — Strict unit tests for shared filename/path hints parser (08P Phase A).
 * Covers Cyrillic/Latin FIO, DOB vs studyDate disambiguation, leap year vs invalid calendar dates,
 * ReDoS resilience, E.164 phone parsing, chartNumber/UUID, FDI teeth bounds, modality detection,
 * generic placeholder filtering, and parent-folder fallback.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	extractImagingFilenameHints,
	isGenericPlaceholderPatientName,
	isValidCalendarYmd,
} from "../imagingFilenameParser.js";

const REF_DATE = new Date("2026-12-29T12:00:00.000Z");

describe("imagingFilenameParser (08P Phase A Zero-DDL SSOT)", () => {
	it("1. validates Gregorian calendar dates strictly without Date.parse rollover", () => {
		assert.equal(isValidCalendarYmd(2020, 2, 29), true);
		assert.equal(isValidCalendarYmd(2021, 2, 29), false);
		assert.equal(isValidCalendarYmd(2020, 2, 31), false);
		assert.equal(isValidCalendarYmd(2020, 4, 31), false);
		assert.equal(isValidCalendarYmd(2020, 13, 1), false);
		assert.equal(isValidCalendarYmd(2020, 0, 10), false);
		assert.equal(isValidCalendarYmd(2000, 2, 29), true);
		assert.equal(isValidCalendarYmd(1900, 2, 29), false);
	});

	it("2. parses Cyrillic archive name with ISO DOB and modality", () => {
		const res = extractImagingFilenameHints("Иванов_Иван_1985-04-12_КЛКТ.zip", {
			referenceDate: REF_DATE,
		});
		assert.equal(res.parsedFullName, "Иванов Иван");
		assert.equal(res.birthDate, "1985-04-12");
		assert.equal(res.studyDateHint, null);
		assert.equal(res.detectedModality, "CBCT");
		assert.equal(res.isGenericPlaceholderName, false);
	});

	it("3. parses Latin initials, DD.MM.YYYY DOB and .7z CBCT modality", () => {
		const res = extractImagingFilenameHints("Ivanov I.I. 12.04.1985 CBCT.7z", {
			referenceDate: REF_DATE,
		});
		assert.equal(res.parsedFullName, "Ivanov I I");
		assert.equal(res.hasInitials, true);
		assert.equal(res.birthDate, "1985-04-12");
		assert.equal(res.detectedModality, "CBCT");
		assert.equal(res.isGenericPlaceholderName, false);
	});

	it("4. distinguishes recent studyDateHint from birthDate when 1 or 2 dates are present", () => {
		// Single recent date (within last 365 days) -> studyDateHint, NOT birthDate!
		const recentOnly = extractImagingFilenameHints("Иванов_Иван_2026-12-20.zip", {
			referenceDate: REF_DATE,
		});
		assert.equal(recentOnly.birthDate, null);
		assert.equal(recentOnly.studyDateHint, "2026-12-20");

		// Two dates -> earlier is birthDate, later is studyDateHint
		const both = extractImagingFilenameHints("Иванов_Иван_1985-04-12_2026-12-20.zip", {
			referenceDate: REF_DATE,
		});
		assert.equal(both.birthDate, "1985-04-12");
		assert.equal(both.studyDateHint, "2026-12-20");

		// Invalid calendar date 31.02.2020 must be rejected completely
		const invalidCal = extractImagingFilenameHints("Петров_Пётр_31.02.2020.zip", {
			referenceDate: REF_DATE,
		});
		assert.equal(invalidCal.birthDate, null);
		assert.equal(invalidCal.studyDateHint, null);

		// Valid leap day 29.02.2020 accepted as birthDate (> 2 years old)
		const leapDay = extractImagingFilenameHints("Петров_Пётр_29.02.2020.zip", {
			referenceDate: REF_DATE,
		});
		assert.equal(leapDay.birthDate, "2020-02-29");
	});

	it("5. extracts phone E.164, chartNumber, UUID, and strictly valid FDI tooth codes", () => {
		const res = extractImagingFilenameHints(
			"Сидорова_Анна_+7(999)123-45-67_card-4512_зуб36.png",
			{ referenceDate: REF_DATE },
		);
		assert.equal(res.parsedFullName, "Сидорова Анна");
		assert.equal(res.phoneE164, "+79991234567");
		assert.equal(res.phoneLast10, "9991234567");
		assert.equal(res.chartNumber, "4512");
		assert.equal(res.toothCode, "36");
		assert.equal(res.detectedModality, "PHOTO");

		const deciduous = extractImagingFilenameHints("tooth_55_rvg.dcm", {
			referenceDate: REF_DATE,
		});
		assert.equal(deciduous.toothCode, "55");
		assert.equal(deciduous.detectedModality, "RVG");
		assert.equal(deciduous.isGenericPlaceholderName, true);

		// Invalid FDI tooth numbers (19, 99, 50, 86) must return null
		for (const badTooth of ["tooth_19.dcm", "зуб99.png", "z50.dcm", "t86.dcm"]) {
			const bad = extractImagingFilenameHints(badTooth, { referenceDate: REF_DATE });
			assert.equal(bad.toothCode, null, `Invalid FDI tooth in ${badTooth} must be rejected`);
		}

		// UUID extraction
		const withUuid = extractImagingFilenameHints(
			"0195f4a8-b2c0-7000-8000-111122223333_opg.dcm",
			{ referenceDate: REF_DATE },
		);
		assert.equal(withUuid.uuid, "0195f4a8-b2c0-7000-8000-111122223333");
		assert.equal(withUuid.detectedModality, "OPG");
	});

	it("6. flags generic placeholders accurately without false chartNumber extraction", () => {
		const placeholders = [
			"Patient 1",
			"patient1",
			"Patient_1.zip",
			"Пациент_4512_зуб36.png",
			"Test",
			"NoName",
			"Unknown",
			"Anonymous",
			"12345",
			"Archive_01.rar",
			"",
			"   ",
		];
		for (const name of placeholders) {
			assert.equal(
				isGenericPlaceholderPatientName(name),
				true,
				`Expected generic placeholder for "${name}"`,
			);
			const parsed = extractImagingFilenameHints(name, { referenceDate: REF_DATE });
			assert.equal(
				parsed.isGenericPlaceholderName,
				true,
				`extractImagingFilenameHints must mark "${name}" as generic`,
			);
			assert.equal(parsed.parsedFullName, null);
		}

		// Ensure "Patient_1.zip" does NOT falsely match chartNumber="ient"
		const pat1 = extractImagingFilenameHints("Patient_1.zip", { referenceDate: REF_DATE });
		assert.equal(pat1.chartNumber, null);

		// Ensure real names are NOT treated as placeholders
		assert.equal(isGenericPlaceholderPatientName("Иванов Иван"), false);
		assert.equal(isGenericPlaceholderPatientName("Петрова МА"), false);
		assert.equal(isGenericPlaceholderPatientName("Petrov^Ivan"), false);
	});

	it("7. falls back to immediate parent folder when filename is generic, ignoring generic folders", () => {
		const fromParent = extractImagingFilenameHints(
			"C:\\Exports\\Иванов Иван 1985-04-12\\DICOMDIR",
			{ referenceDate: REF_DATE },
		);
		assert.equal(fromParent.parsedFullName, "Иванов Иван");
		assert.equal(fromParent.birthDate, "1985-04-12");
		assert.equal(fromParent.isGenericPlaceholderName, false);

		const ignoredParent = extractImagingFilenameHints(
			"C:\\Downloads\\Archive_01.zip",
			{ referenceDate: REF_DATE },
		);
		assert.equal(ignoredParent.parsedFullName, null);
		assert.equal(ignoredParent.isGenericPlaceholderName, true);
	});

	it("8. handles adversarial ReDoS-like long strings cleanly in < 50ms", () => {
		const start = performance.now();
		const evil = `${"8 ".repeat(2000)}${"1990-".repeat(500)}${"a-".repeat(1000)}card_12345.zip`;
		const res = extractImagingFilenameHints(evil, { referenceDate: REF_DATE });
		const elapsedMs = performance.now() - start;
		assert.ok(elapsedMs < 50, `Expected linear parsing (<50ms), took ${elapsedMs.toFixed(1)}ms`);
		assert.equal(res.birthDate, null);
	});
});
