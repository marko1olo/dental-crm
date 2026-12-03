import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { Patient } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PatientDetailsPanel } from "../components/patients/PatientDetailsPanel";
import { PatientOverviewTab } from "../components/patients/PatientOverviewTab";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { usePatientStore } from "../store/patientStore";

const testPatient: Patient = {
	id: "pat-grid-1",
	organizationId: "org-1",
	status: "active",
	fullName: "Смирнов Алексей Игоревич",
	phone: "+7 (999) 111-22-33",
	email: null,
	notes: null,
	gender: "male",
	birthDate: "1985-03-14",
	balanceRub: 1500,
	administrativeProfile: null,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

const baseAppContext = {
	dashboard: {
		patients: [testPatient],
		staff: [],
		appointments: [],
		clinicSettings: { profile: { clinicName: "ДЕНТЕ" } },
	},
	selectedPatient: testPatient,
	auth: {
		currentUser: { name: "Администратор" },
		denteClinicalReadHeaders: () => ({}),
		denteClinicalMutationHeaders: () => ({}),
	},
} as unknown as AppLogicContextType;

function renderSsrHtml(element: React.ReactElement): string {
	const origUseSyncExternalStore = React.useSyncExternalStore;
	React.useSyncExternalStore = (subscribe, getSnapshot) =>
		origUseSyncExternalStore(subscribe, getSnapshot, getSnapshot);
	try {
		return renderToStaticMarkup(element);
	} finally {
		React.useSyncExternalStore = origUseSyncExternalStore;
	}
}

describe("Patients widgets grid & panel layout (Live 6G SUT)", () => {
	afterEach(() => {
		usePatientStore.setState({ selectedPatientId: null });
	});

	it("renders empty PatientOverviewTab as empty string when no patient is selected", () => {
		usePatientStore.setState({ selectedPatientId: null });
		const html = renderSsrHtml(
			React.createElement(
				AppLogicProvider,
				{ value: baseAppContext },
				React.createElement(PatientOverviewTab),
			),
		);
		assert.equal(html, "");
	});

	it("renders PatientOverviewTab with CSS grid classes (1-col mobile, 2-col lg) and no inline gridTemplateColumns", () => {
		usePatientStore.setState({ selectedPatientId: testPatient.id });
		const html = renderSsrHtml(
			React.createElement(
				AppLogicProvider,
				{ value: baseAppContext },
				React.createElement(PatientOverviewTab, { patientBalance: 1500 }),
			),
		);
		assert.ok(html.includes('data-testid="patient-overview-tab"'));
		assert.ok(html.includes("patient-clinical-grid grid grid-cols-1 lg:grid-cols-2"));
		assert.equal(html.includes("grid-template-columns"), false);
		assert.equal(html.includes("minmax(min(280px"), false);
	});

	it("mounts PatientFamilyAndInsuranceWidget and PatientCommunicationTimelineWidget cleanly inside overview grid", () => {
		usePatientStore.setState({ selectedPatientId: testPatient.id });
		const html = renderSsrHtml(
			React.createElement(
				AppLogicProvider,
				{ value: baseAppContext },
				React.createElement(PatientOverviewTab, { patientBalance: 1500 }),
			),
		);
		assert.ok(html.includes('data-testid="patient-family-and-insurance-widget"'));
		assert.ok(html.includes('data-testid="patient-communication-timeline-widget"'));
		assert.ok(html.includes("patient-secondary-accordion"));
		assert.ok(html.includes("История коммуникаций и CRM"));
	});

	it("renders PatientDetailsPanel with min-w-0 layout protection for both empty and selected patient states", () => {
		usePatientStore.setState({ selectedPatientId: null });
		const emptyHtml = renderSsrHtml(
			React.createElement(
				AppLogicProvider,
				{ value: { ...baseAppContext, selectedPatient: null } as unknown as AppLogicContextType },
				React.createElement(PatientDetailsPanel, {
					selectedPatient: null,
					onBackToList: () => {},
					onOpenVisit: () => {},
					onOpenPatientCardModal: () => {},
					onOpenLoyaltyModal: () => {},
					patientCoreDraft: { fullName: "", phone: "", birthDate: "", notes: "" } as never,
					patientCoreSaveState: "idle",
					patientCoreDirty: false,
					savePatientCore: () => {},
					patientAdministrativeProfileDraft: {} as never,
					updatePatientAdministrativeProfileDraft: () => {},
					patientAdministrativeProfileSaveState: "idle",
					patientAdministrativeProfileDirty: false,
					patientAdministrativeSaveGuidance: null,
					patientAdministrativeSaveGuidanceId: "guid-1",
					patientAdministrativeProfileValidationMessage: null,
					savePatientAdministrativeProfile: () => {},
					weekdayOptions: [],
					executePatientSomaticNorm: () => {},
					executeBookAppointment: () => {},
				}),
			),
		);
		assert.ok(emptyHtml.includes("patient-admin-panel w-full min-w-0"));
		assert.ok(emptyHtml.includes("Карточка пациента"));

		usePatientStore.setState({ selectedPatientId: testPatient.id });
		const populatedHtml = renderSsrHtml(
			React.createElement(
				AppLogicProvider,
				{ value: baseAppContext },
				React.createElement(PatientDetailsPanel, {
					selectedPatient: testPatient,
					onBackToList: () => {},
					onOpenVisit: () => {},
					onOpenPatientCardModal: () => {},
					onOpenLoyaltyModal: () => {},
					patientCoreDraft: { fullName: testPatient.fullName, phone: testPatient.phone ?? "", birthDate: testPatient.birthDate ?? "", notes: "" } as never,
					patientCoreSaveState: "idle",
					patientCoreDirty: false,
					savePatientCore: () => {},
					patientAdministrativeProfileDraft: {} as never,
					updatePatientAdministrativeProfileDraft: () => {},
					patientAdministrativeProfileSaveState: "idle",
					patientAdministrativeProfileDirty: false,
					patientAdministrativeSaveGuidance: null,
					patientAdministrativeSaveGuidanceId: "guid-1",
					patientAdministrativeProfileValidationMessage: null,
					savePatientAdministrativeProfile: () => {},
					weekdayOptions: [],
					executePatientSomaticNorm: () => {},
					executeBookAppointment: () => {},
				}),
			),
		);
		assert.ok(populatedHtml.includes('data-testid="patient-overview-tab"'));
		assert.ok(populatedHtml.includes("patient-docs-collapsible"));
		assert.ok(populatedHtml.includes("Смирнов Алексей Игоревич"));
	});
});
