/**
 * wave117StaffMocksPurification.test.ts
 * Tests for Wave 117 Staff Mocks Purification (Mandates 8a–8q, 8b <= 120 lines).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { generateForm036uEntry } from "../../documents/sickLeave/sickLeaveElnEngine.js";

describe("Wave 117: Staff Mocks Purification (Mandates 8a–8q)", () => {
	const __filename = fileURLToPath(import.meta.url);
	const __dirname = path.dirname(__filename);
	const repoRoot = path.resolve(__dirname, "../../../../../..");

	it("4. PatientBillingModal.tsx: legacy billing duplicate remains removed in favor of CashRegisterStudioModal", () => {
		const modalPath = path.join(repoRoot, "apps/web/src/components/finance/PatientBillingModal.tsx");
		assert.equal(
			fs.existsSync(modalPath),
			false,
			"Legacy PatientBillingModal duplicate must remain deleted in favor of CashRegisterStudioModal SSOT",
		);
	});

	it("5. sickLeaveElnEngine.ts: absence of synthetic staff names and clinical fallbacks", () => {
		const baseForm = {
			elnNumber: "999000111222",
			issueDate: "2026-09-11",
			isDuplicate: false,
			reasonCode: "01" as const,
			regimeType: "ambulatory" as const,
			icd10Code: "K04.0",
			diagnosisText: "Острый пульпит",
			closingCode: "31" as const,
			isVkRequired: false,
			organizationName: "Стоматологическая клиника",
			organizationOgrn: "1234567890123",
			organizationAddress: "г. Москва",
			medicalLicenceNumber: "ЛО-77-01-012345",
			periods: [
				{
					id: "period-1",
					dateFrom: "2026-09-11",
					dateTo: "2026-09-15",
					doctorSpecialty: "Врач-стоматолог",
					doctorFio: "",
					doctorSnils: "123-456-789 00",
					doctorRole: "attending" as const,
				},
			],
		};
		const patient = {
			patientFio: "Тестовый Пациент",
			patientBirthDate: "1990-01-01",
			patientSnils: "123-456-789 00",
			patientGender: "male" as const,
			employerName: "ООО Тест",
			isPrimaryWorkplace: true,
		};

		const entryAttending = generateForm036uEntry(baseForm, patient);
		assert.equal(entryAttending.chairpersonSign, "Лечащий врач");
		assert.equal(entryAttending.chairpersonSign.includes("Иванова Е.В."), false);
		assert.equal(entryAttending.chairpersonSign.includes("Соколов А.М."), false);

		const entryVk = generateForm036uEntry({ ...baseForm, isVkRequired: true }, patient);
		assert.equal(entryVk.chairpersonSign, "Председатель ВК");
		assert.equal(entryVk.chairpersonSign.includes("Иванова Е.В."), false);
		assert.equal(entryVk.chairpersonSign.includes("Соколов А.М."), false);
	});
});
