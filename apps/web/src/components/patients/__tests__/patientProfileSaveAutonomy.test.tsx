import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import type { Patient } from "@dental/shared";
import { emptyPatientAdministrativeProfileDraft } from "../../../utils/draftDefaults.js";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";
import { PatientPassportCollapsible } from "../details/PatientPassportCollapsible.js";
import { PatientTopHeaderMenu } from "../header/PatientTopHeaderMenu.js";
import { executePatientCoreSaveAutonomy } from "../patientAutonomyActions.js";
import { assertCalled, assertCalledWith, assertNotCalled, createSpy } from "./autonomyTestHelpers.js";

function createTestPatient(overrides: Partial<Patient> & { id: string }): Patient {
	return {
		organizationId: "org-1",
		status: "active",
		fullName: "Тестовый Пациент",
		birthDate: "1990-01-01",
		gender: null,
		phone: "+7 900 000-00-00",
		email: null,
		notes: null,
		balanceRub: 0,
		balanceKopecks: 0,
		administrativeProfile: null,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...overrides,
	};
}

describe("Patient Profile Save Autonomy & Non-blocking Guidance", () => {
	it("1. guarantees core save button renders enabled in PatientTopHeaderMenu even without patient", () => {
		const html = renderToStaticMarkup(
			React.createElement(PatientTopHeaderMenu, {
				selectedPatient: null,
				open: true,
				onClose: () => {},
				onSave: () => {},
				onOpenCard: () => {},
				onOpenLoyalty: () => {},
				onSomaticNorm: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="patient-core-save-btn"'));
		assert.equal(hasDisabledButtonAttr(html), false);
	});

	it("2. guarantees administrative save button stays unlocked by DenteButton primary clinical autonomy in PatientPassportCollapsible", () => {
		const idleHtml = renderToStaticMarkup(
			React.createElement(PatientPassportCollapsible, {
				patientAdministrativeProfileDraft: emptyPatientAdministrativeProfileDraft(),
				updatePatientAdministrativeProfileDraft: () => {},
				weekdayOptions: [],
				savePatientAdministrativeProfile: () => {},
				patientAdministrativeProfileSaveState: "idle",
				patientAdministrativeSaveGuidance: null,
				patientAdministrativeSaveGuidanceId: "save-guidance",
				patientAdministrativeProfileValidationMessage: null,
			}),
		);
		assert.ok(idleHtml.includes('data-testid="patient-admin-save-btn"'));
		assert.equal(hasDisabledButtonAttr(idleHtml), false);

		const savingHtml = renderToStaticMarkup(
			React.createElement(PatientPassportCollapsible, {
				patientAdministrativeProfileDraft: emptyPatientAdministrativeProfileDraft(),
				updatePatientAdministrativeProfileDraft: () => {},
				weekdayOptions: [],
				savePatientAdministrativeProfile: () => {},
				patientAdministrativeProfileSaveState: "saving",
				patientAdministrativeSaveGuidance: null,
				patientAdministrativeSaveGuidanceId: "save-guidance",
				patientAdministrativeProfileValidationMessage: null,
			}),
		);
		const btnMatch = savingHtml.match(/<button[^>]*data-testid="patient-admin-save-btn"[^>]*>/);
		assert.ok(btnMatch);
		assert.equal(hasDisabledButtonAttr(btnMatch[0]), false);
		assert.ok(btnMatch[0].includes('aria-busy="true"'));
	});

	it("3. executePatientCoreSaveAutonomy handles empty patient safely", async () => {
		const mockToast = createSpy();
		const mockSave = createSpy();

		const result = await executePatientCoreSaveAutonomy({
			selectedPatient: null,
			patientCoreNameMissing: false,
			patientCoreDirty: true,
			savePatientCoreProp: mockSave,
			showToastFn: mockToast,
		});

		assert.strictEqual(result.executed, false);
		assert.strictEqual(result.reason, "no_patient");
		assertCalledWith(mockToast, "Выберите пациента для сохранения карточки", "warning");
		assertNotCalled(mockSave);
	});

	it("4. executePatientCoreSaveAutonomy shows guidance when name is missing instead of dead-ending", async () => {
		const mockToast = createSpy();
		const mockSave = createSpy();

		const result = await executePatientCoreSaveAutonomy({
			selectedPatient: createTestPatient({ id: "p1", fullName: "" }),
			patientCoreNameMissing: true,
			patientCoreDirty: true,
			savePatientCoreProp: mockSave,
			showToastFn: mockToast,
		});

		assert.strictEqual(result.executed, false);
		assert.strictEqual(result.reason, "missing_name");
		assertCalledWith(mockToast, "Введите ФИО пациента для сохранения", "warning");
		assertNotCalled(mockSave);
	});

	it("5. executePatientCoreSaveAutonomy informs user when data is already up to date (not dirty)", async () => {
		const mockToast = createSpy();
		const mockSave = createSpy();

		const result = await executePatientCoreSaveAutonomy({
			selectedPatient: createTestPatient({ id: "p1", fullName: "Иванов И.И." }),
			patientCoreNameMissing: false,
			patientCoreDirty: false,
			savePatientCoreProp: mockSave,
			showToastFn: mockToast,
		});

		assert.strictEqual(result.executed, false);
		assert.strictEqual(result.reason, "not_dirty");
		assertCalledWith(mockToast, "Данные пациента актуальны (нет несохранённых правок)", "info");
		assertNotCalled(mockSave);
	});

	it("6. executePatientCoreSaveAutonomy saves and shows success toast when dirty and valid", async () => {
		const mockToast = createSpy();
		const mockSave = createSpy(async () => true);

		const result = await executePatientCoreSaveAutonomy({
			selectedPatient: createTestPatient({ id: "p1", fullName: "Иванов И.И." }),
			patientCoreNameMissing: false,
			patientCoreDirty: true,
			savePatientCoreProp: mockSave,
			showToastFn: mockToast,
		});

		assert.strictEqual(result.executed, true);
		assert.strictEqual(result.reason, "saved");
		assertCalled(mockSave);
		assertCalledWith(mockToast, "Данные пациента сохранены", "success");
	});
});
