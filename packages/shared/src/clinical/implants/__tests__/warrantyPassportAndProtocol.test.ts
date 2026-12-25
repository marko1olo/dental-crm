import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildImplantProtocolText,
	generateWarrantyPassportRecord,
} from "../catalog.js";

describe("generateWarrantyPassportRecord & buildImplantProtocolText (zero phantom #46 / actors)", () => {
	it("returns toothFdi: null and empty actor strings when called with no data", () => {
		const record = generateWarrantyPassportRecord();
		assert.equal(record.toothFdi, null);
		assert.equal(record.patientName, "");
		assert.equal(record.doctorName, "");
		assert.equal(record.patientName?.includes("Пациент не выбран"), false);
		assert.equal(record.doctorName?.includes("Врач-хирург"), false);
	});

	it("normalizes undefined, null, 0, negative, NaN, float, non-FDI, and deciduous tooth numbers to null", () => {
		const invalidValues: Array<number | null | undefined> = [
			undefined,
			null,
			0,
			-46,
			Number.NaN,
			36.5,
			10,
			19,
			55,
			85,
			99,
		];
		for (const badTooth of invalidValues) {
			const record = generateWarrantyPassportRecord({
				toothFdi: badTooth,
				patientName: "   ",
				doctorName: "\t\n ",
			});
			assert.equal(record.toothFdi, null, `Expected null for toothFdi=${String(badTooth)}`);
			assert.equal(record.patientName, "", `Expected empty patientName for toothFdi=${String(badTooth)}`);
			assert.equal(record.doctorName, "", `Expected empty doctorName for toothFdi=${String(badTooth)}`);
		}
	});

	it("preserves valid permanent toothFdi and trimmed real actor names", () => {
		for (const tooth of [11, 24, 36, 48]) {
			const record = generateWarrantyPassportRecord({
				toothFdi: tooth,
				patientName: "  Смирнов Алексей Петрович  ",
				doctorName: "  Д-р Воронов А. В.  ",
			});
			assert.equal(record.toothFdi, tooth);
			assert.equal(record.patientName, "Смирнов Алексей Петрович");
			assert.equal(record.doctorName, "Д-р Воронов А. В.");
		}
	});

	it("buildImplantProtocolText omits FDI #null/#0/#46 when tooth is missing or invalid", () => {
		for (const badTooth of [null, 0, 55, 99] as const) {
			const base = generateWarrantyPassportRecord({ toothFdi: 36 });
			const text = buildImplantProtocolText({ ...base, toothFdi: badTooth });
			assert.ok(text.includes("область не указана"), `Expected honest missing area text for ${String(badTooth)}`);
			assert.equal(text.includes("в области область"), false, "Must not duplicate preposition");
			assert.equal(text.includes("FDI #null"), false);
			assert.equal(text.includes("FDI #0"), false);
			assert.equal(text.includes("FDI #46"), false);
			assert.equal(text.includes(`FDI #${String(badTooth)}`), false);
		}
	});

	it("buildImplantProtocolText formats real permanent tooth FDI cleanly", () => {
		const record = generateWarrantyPassportRecord({ toothFdi: 36, lotNumber: "LOT-36-TEST" });
		const text = buildImplantProtocolText(record);
		assert.ok(text.includes("в области зуба FDI #36"));
		assert.equal(text.includes("область не указана"), false);
		assert.ok(text.includes("LOT-36-TEST"));
	});
});
