import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
	DENTAL_ICD10_FULL_CATALOG,
	applyToothCondition,
	createIntactOdontogram,
	dentalModelFileFormatSchema,
	detectHardwareVendorFromPath,
	isValidFdiToothNumber,
} from "@dental/shared";

const fixturesBaseUrl = new URL("../../../../tests/fixtures/clinical-mining/", import.meta.url);

function loadClinicalFixtureJson<T>(fileName: string): T {
	const fixtureUrl = new URL(fileName, fixturesBaseUrl);
	assert.equal(fs.existsSync(fixtureUrl), true, `${fileName} must exist`);
	return JSON.parse(fs.readFileSync(fixtureUrl, "utf-8")) as T;
}

describe("DENTAL ARCHIVE MINER — DENTALIA CLINIC EXTRACT FIXTURES [MANDATE 8k, 8s]", () => {
	it("verifies samara_dentalia_health_reports.json contains valid ICD-10 & 804n mappings", () => {
		const items = loadClinicalFixtureJson<Array<{
			typeCode: string;
			clinicalTitleRu: string;
			description: string;
			treatmentGuidance: string;
			icd10: string;
			code804n: string;
			recommendedRecallMonths: number;
		}>>("samara_dentalia_health_reports.json");
		assert.equal(Array.isArray(items) && items.length >= 10, true, "Must contain at least 10 clinical conditions");
		const catalogRubrics = new Set(DENTAL_ICD10_FULL_CATALOG.map((e) => e.rubric));

		for (const item of items) {
			assert.equal(typeof item.typeCode === "string" && item.typeCode.length > 0, true, "Must have typeCode");
			assert.equal(typeof item.clinicalTitleRu === "string" && item.clinicalTitleRu.length > 0, true, "Must have Russian title");
			assert.equal(typeof item.description === "string" && item.description.length > 0, true, "Must have description");
			assert.equal(typeof item.treatmentGuidance === "string" && item.treatmentGuidance.length > 0, true, "Must have treatmentGuidance");
			assert.match(item.icd10, /^[A-Z]\d{2}(\.\d{1,3})?$/, `Valid ICD-10 code format: ${item.icd10}`);
			assert.equal(catalogRubrics.has(item.icd10.slice(0, 3)), true, `ICD-10 rubric must exist in DENTAL_ICD10_FULL_CATALOG: ${item.icd10}`);
			assert.match(item.code804n, /^A16\.07\.\d{3}(\.\d{3})?$/, `Valid 804n service code format: ${item.code804n}`);
			assert.equal(item.recommendedRecallMonths >= 1 && item.recommendedRecallMonths <= 12, true, "Valid recall period");
		}
	});

	it("verifies samara_dentalia_prosthetic_cases.json contains valid real-world prosthetics data", () => {
		const cases = loadClinicalFixtureJson<Array<{
			anonymousCaseId: string;
			targetTeeth: number[];
			treatmentPlan: Array<{ preparation: string; material: string }>;
		}>>("samara_dentalia_prosthetic_cases.json");
		assert.equal(Array.isArray(cases) && cases.length >= 10, true, "Must contain at least 10 real patient cases");

		for (const c of cases) {
			assert.equal(c.anonymousCaseId.startsWith("CASE-SAMARA-"), true, "Valid anonymousCaseId");
			assert.equal(Array.isArray(c.targetTeeth) && c.targetTeeth.length > 0, true, "Must have target teeth");
			let chart = createIntactOdontogram("adult");
			for (const t of c.targetTeeth) {
				assert.equal(isValidFdiToothNumber(t, false), true, `Valid FDI tooth number: ${t}`);
				chart = applyToothCondition(chart, t, "crown", ["O", "V", "L"]);
			}
			assert.equal(Object.keys(chart.teeth).length >= c.targetTeeth.length, true);
			assert.equal(Array.isArray(c.treatmentPlan) && c.treatmentPlan.length > 0, true, "Must have treatment plan items");
			for (const planItem of c.treatmentPlan) {
				assert.equal(["CROWN_ANATOMIC", "PONTIC_ANATOMIC", "MISSING_TOOTH", "CROWN_PRESSED"].includes(planItem.preparation), true, `Valid prep: ${planItem.preparation}`);
				assert.equal(["ZIRCONIA", "NONE", "NP"].includes(planItem.material), true, `Valid material: ${planItem.material}`);
			}
		}
	});

	it("verifies runyes_3ds_scan_metadata.json contains valid optical scan structure", () => {
		const scans = loadClinicalFixtureJson<Array<{
			device: string;
			caseUuid: string;
			meshFiles: string[];
		}>>("runyes_3ds_scan_metadata.json");
		assert.equal(Array.isArray(scans) && scans.length > 0, true, "Must contain scan records");

		for (const scan of scans) {
			assert.equal(scan.device, "3ds", "Device must be Runyes 3DS");
			assert.equal(detectHardwareVendorFromPath(`C:\\Runyes\\${scan.caseUuid}\\implant_upper.ply`), "runyes");
			assert.equal(dentalModelFileFormatSchema.safeParse("ply").success, true);
			assert.equal(Array.isArray(scan.meshFiles), true, "Must list required mesh files");
			assert.equal(scan.meshFiles.includes("implant_upper.ply"), true, "Must include upper mesh");
			assert.equal(scan.meshFiles.includes("implant_lower.ply"), true, "Must include lower mesh");
		}
	});
});
