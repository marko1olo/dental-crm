import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import type { Patient } from "@dental/shared";
import { emptyPatientAdministrativeProfileDraft } from "../../../utils/draftDefaults.js";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";
import { PatientPassportCollapsible } from "../details/PatientPassportCollapsible.js";
import { PatientTopHeaderActions } from "../header/PatientTopHeaderActions.js";
import {
	executeBookPatientAppointmentAutonomy,
	executeOpenPatientVisitAutonomy,
	executePatientAdministrativeProfileSaveAutonomy,
} from "../patientAutonomyActions.js";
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

describe("Patient Administrative Save & Navigation Autonomy", () => {
	it("7. executePatientAdministrativeProfileSaveAutonomy executes and informs properly", async () => {
		const mockToast = createSpy();
		const mockSave = createSpy(async () => true);

		const resultClean = await executePatientAdministrativeProfileSaveAutonomy({
			selectedPatient: createTestPatient({ id: "p1" }),
			patientAdministrativeProfileDirty: false,
			patientAdministrativeProfileValidationMessage: null,
			savePatientAdministrativeProfileProp: mockSave,
			showToastFn: mockToast,
		});
		assert.strictEqual(resultClean.executed, false);
		assert.strictEqual(resultClean.reason, "not_dirty");
		assertCalledWith(mockToast, "Реквизиты пациента актуальны", "info");

		const resultDirty = await executePatientAdministrativeProfileSaveAutonomy({
			selectedPatient: createTestPatient({ id: "p1" }),
			patientAdministrativeProfileDirty: true,
			patientAdministrativeProfileValidationMessage: null,
			savePatientAdministrativeProfileProp: mockSave,
			showToastFn: mockToast,
		});
		assert.strictEqual(resultDirty.executed, true);
		assert.strictEqual(resultDirty.reason, "saved");
		assertCalled(mockSave);
		assertCalledWith(mockToast, "Реквизиты пациента сохранены", "success");
	});

	it("8. action buttons render real SUT controls with desktop/mobile touch target classes", () => {
		const actionsHtml = renderToStaticMarkup(
			React.createElement(PatientTopHeaderActions, {
				phone: "",
				fullName: "",
				onBookAppointment: () => {},
				onOpenVisit: () => {},
				onSavePatientCore: () => {},
				onOpenPatientCardModal: () => {},
				onOpenLoyaltyModal: () => {},
				onExecuteSomaticNorm: () => {},
				isDirty: false,
				saveState: "idle",
				selectedPatient: null,
			}),
		);
		assert.ok(actionsHtml.includes('data-testid="header-actions-menu-btn"'));
		assert.ok(actionsHtml.includes("md:min-h-[32px]"));
		assert.equal(actionsHtml.includes("sm:min-h-[32px]"), false);
		assert.ok(actionsHtml.includes("min-h-[44px]"));

		const passportHtml = renderToStaticMarkup(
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
		assert.ok(passportHtml.includes('data-testid="patient-admin-save-btn"'));
		assert.equal(hasDisabledButtonAttr(passportHtml), false);
	});

	it("9. guarantees patient-card-open-visit-btn and patient-card-book-appointment-btn are NOT hard-disabled", () => {
		const actionsHtml = renderToStaticMarkup(
			React.createElement(PatientTopHeaderActions, {
				phone: "",
				fullName: "",
				onBookAppointment: () => {},
				onOpenVisit: () => {},
				onSavePatientCore: () => {},
				onOpenPatientCardModal: () => {},
				onOpenLoyaltyModal: () => {},
				onExecuteSomaticNorm: () => {},
				isDirty: false,
				saveState: "idle",
				selectedPatient: null,
			}),
		);
		assert.ok(actionsHtml.includes('data-testid="patient-card-open-visit-btn"'));
		assert.ok(actionsHtml.includes('data-testid="patient-card-book-appointment-btn"'));
		assert.equal(hasDisabledButtonAttr(actionsHtml), false);
	});

	it("10. executeOpenPatientVisitAutonomy shows guidance toast when patient is not selected and opens visit when selected", () => {
		const mockToast = createSpy();
		const mockSetPatientId = createSpy();
		const mockSetCurrentView = createSpy();

		const resNoPatient = executeOpenPatientVisitAutonomy({
			selectedPatient: null,
			setSelectedPatientId: mockSetPatientId,
			setCurrentView: mockSetCurrentView,
			showToastFn: mockToast,
		});
		assert.strictEqual(resNoPatient.executed, false);
		assert.strictEqual(resNoPatient.reason, "no_patient");
		assertCalledWith(mockToast, "Выберите пациента из списка слева для открытия приёма", "info");
		assertNotCalled(mockSetPatientId);
		assertNotCalled(mockSetCurrentView);

		const resWithPatient = executeOpenPatientVisitAutonomy({
			selectedPatient: createTestPatient({ id: "pat-123", fullName: "Смирнов Алексей Владимирович" }),
			setSelectedPatientId: mockSetPatientId,
			setCurrentView: mockSetCurrentView,
			showToastFn: mockToast,
		});
		assert.strictEqual(resWithPatient.executed, true);
		assert.strictEqual(resWithPatient.reason, "visit_opened");
		assertCalledWith(mockSetPatientId, "pat-123");
		assertCalledWith(mockSetCurrentView, "visit");
		assertCalledWith(mockToast, "Открыт приём: Смирнов Алексей Владимирович", "success");
	});

	it("11. executeBookPatientAppointmentAutonomy shows guidance toast when patient is not selected and drafts appointment when selected", () => {
		const mockToast = createSpy();
		const mockSetDraft = createSpy();
		const mockSetCurrentView = createSpy();

		const resNoPatient = executeBookPatientAppointmentAutonomy({
			selectedPatient: null,
			setNewAppointmentDraft: mockSetDraft,
			setCurrentView: mockSetCurrentView,
			showToastFn: mockToast,
		});
		assert.strictEqual(resNoPatient.executed, false);
		assert.strictEqual(resNoPatient.reason, "no_patient");
		assertCalledWith(mockToast, "Выберите пациента из списка слева для записи в расписание", "info");
		assertNotCalled(mockSetDraft);
		assertNotCalled(mockSetCurrentView);

		const resWithPatient = executeBookPatientAppointmentAutonomy({
			selectedPatient: createTestPatient({ id: "pat-456", fullName: "Кузнецова Елена Павловна" }),
			setNewAppointmentDraft: mockSetDraft,
			setCurrentView: mockSetCurrentView,
			showToastFn: mockToast,
		});
		assert.strictEqual(resWithPatient.executed, true);
		assert.strictEqual(resWithPatient.reason, "appointment_drafted");
		assertCalled(mockSetDraft);
		assertCalledWith(mockSetCurrentView, "schedule");
		assertCalledWith(mockToast, "Пациент Кузнецова Елена Павловна выбран для записи в расписание", "success");
	});
});
