import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
	extractImagingFilenameHints as sharedExtractHints,
	isGenericPlaceholderPatientName as sharedIsGeneric,
	isValidCalendarYmd as sharedIsValidCalendarYmd,
} from "@dental/shared";
import ctDownloadsScanner from "../src/ctDownloadsScanner.cjs";
import imagingFilenameParserCjs from "../src/imagingFilenameParser.cjs";

const REF_DATE = new Date("2026-12-29T12:00:00.000Z");

const PARITY_CASES = [
	{ input: "Барабаш_И_В_CBCT_2026.zip" },
	{ input: "Иванов_CBCT_2026.zip" },
	{ input: "Иванов_Иван_1985-04-12_КЛКТ.zip" },
	{ input: "Ivanov I.I. 12.04.1985 CBCT.7z" },
	{ input: "Иванов_Иван_2026-12-20.zip" },
	{ input: "Иванов_Иван_1985-04-12_2026-12-20.zip" },
	{ input: "Петров_Пётр_31.02.2020.zip" },
	{ input: "Петров_Пётр_29.02.2020.zip" },
	{ input: "Петров_Пётр_29.02.2021.zip" },
	{ input: "Сидорова_Анна_+7(999)123-45-67_card-4512_зуб36.png" },
	{ input: "Кузнецов_Олег_8(916)555-44-33_20260715.dcm" },
	{ input: "Schmidt_Hans_0049301234567_tooth_14.dcm", defaultCountryCode: "DE" },
	{ input: "tooth_55_rvg.dcm" },
	{ input: "tooth_19.dcm" },
	{ input: "зуб99.png" },
	{ input: "z50.dcm" },
	{ input: "t86.dcm" },
	{ input: "0195f4a8-b2c0-7000-8000-111122223333_opg.dcm" },
	{ input: "Patient 1" },
	{ input: "Patient_1.zip" },
	{ input: "patient1_cbct.zip" },
	{ input: "Пациент_4512_зуб36.png" },
	{ input: "Test" },
	{ input: "Test_CBCT.7z" },
	{ input: "NoName" },
	{ input: "noname01_ct.rar" },
	{ input: "Unknown" },
	{ input: "Anonymous" },
	{ input: "12345" },
	{ input: "Archive_01.rar" },
	{ input: "C:\\Exports\\Иванов Иван 1985-04-12\\DICOMDIR" },
	{ input: "C:\\Downloads\\Archive_01.zip" },
	{ input: "C:\\Exports\\Петрова МА 1990_ОПТГ\\slice_001.dcm" },
	{ input: "   " },
	{ input: "" },
];

describe("Batch83 Electron ctDownloadsScanner & imagingFilenameParser 1:1 parity with @dental/shared", () => {
	it("1. matches @dental/shared isValidCalendarYmd strictly (no Date.parse rollover)", () => {
		const tuples = [
			[2020, 2, 29],
			[2021, 2, 29],
			[2020, 2, 31],
			[2020, 4, 31],
			[2020, 13, 1],
			[2020, 0, 10],
			[2000, 2, 29],
			[1900, 2, 29],
			[2026, 12, 31],
			[2026, 12, 32],
		];
		for (const [y, m, d] of tuples) {
			assert.equal(
				imagingFilenameParserCjs.isValidCalendarYmd(y, m, d),
				sharedIsValidCalendarYmd(y, m, d),
				`Mismatch on calendar date ${y}-${m}-${d}`,
			);
			assert.equal(
				ctDownloadsScanner.isValidCalendarYmd(y, m, d),
				sharedIsValidCalendarYmd(y, m, d),
			);
		}
	});

	it("2. matches @dental/shared isGenericPlaceholderPatientName across placeholders and real names", () => {
		const names = [
			"Patient 1",
			"patient1",
			"Patient_1.zip",
			"Test",
			"NoName",
			"Unknown",
			"Anonymous",
			"12345",
			"Пациент",
			"Безымянный",
			"Иванов Иван",
			"Петрова МА",
			"Petrov^Ivan",
			"Барабаш И В",
			"",
			null,
			undefined,
		];
		for (const sample of names) {
			assert.equal(
				ctDownloadsScanner.isGenericPlaceholderPatientName(sample),
				sharedIsGeneric(sample),
				`Generic mismatch for ${JSON.stringify(sample)}`,
			);
		}
	});

	it("3. matches @dental/shared extractImagingFilenameHints 1:1 on all 35 cases", () => {
		for (const tc of PARITY_CASES) {
			const opts = {
				referenceDate: REF_DATE,
				...(tc.defaultCountryCode ? { defaultCountryCode: tc.defaultCountryCode } : {}),
			};
			const expected = sharedExtractHints(tc.input, opts);
			const actual = ctDownloadsScanner.extractImagingFilenameHints(tc.input, opts);
			assert.deepEqual(actual, expected, `Parity mismatch for input: ${JSON.stringify(tc.input)}`);
		}
	});

	it("4. extractPatientHint rejects generic placeholders and keeps valid patient hints", () => {
		assert.equal(ctDownloadsScanner.extractPatientHint("Барабаш_И_В_CBCT_2026.zip"), "Барабаш И В");
		assert.equal(ctDownloadsScanner.extractPatientHint("Иванов_CBCT_2026.zip"), "Иванов");
		assert.equal(ctDownloadsScanner.extractPatientHint("Patient_1_CBCT.zip"), undefined);
		assert.equal(ctDownloadsScanner.extractPatientHint("Test_CBCT.7z"), undefined);
		assert.equal(ctDownloadsScanner.extractPatientHint("NoName_CT.rar"), undefined);
		assert.equal(ctDownloadsScanner.extractPatientHint("Anonymous_1985-04-12.zip"), undefined);
		assert.equal(ctDownloadsScanner.extractPatientHint("Archive_01_CBCT.zip"), undefined);
	});

	it("5. scanDownloadsForCt does not leak temp folder name or placeholder 'Patient' into patientHint", async () => {
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b83-ct-"));
		try {
			fs.writeFileSync(path.join(tmpDir, "Patient_1_CBCT.zip"), Buffer.alloc(1024));
			fs.writeFileSync(path.join(tmpDir, "Петров_Пётр_31.02.2020_CBCT.zip"), Buffer.alloc(1024));
			const results = await ctDownloadsScanner.scanDownloadsForCt({
				hotFolderPath: tmpDir,
				includeDownloads: false,
				maxDays: 7,
				maxDepth: 2,
			});
			const byName = new Map(results.map((r) => [r.fileName, r]));
			assert.equal(byName.get("Patient_1_CBCT.zip")?.patientHint, undefined);
			assert.equal(byName.get("Петров_Пётр_31.02.2020_CBCT.zip")?.patientHint, "Петров Пётр");
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it("6. resists adversarial ReDoS-like input in < 50ms", () => {
		const start = performance.now();
		const evil = `${"8 ".repeat(2000)}${"1990-".repeat(500)}${"a-".repeat(1000)}card_12345.zip`;
		const actual = ctDownloadsScanner.extractImagingFilenameHints(evil, { referenceDate: REF_DATE });
		const elapsedMs = performance.now() - start;
		assert.ok(elapsedMs < 50, `Expected linear parsing (<50ms), took ${elapsedMs.toFixed(1)}ms`);
		assert.deepEqual(actual, sharedExtractHints(evil, { referenceDate: REF_DATE }));
	});
});
