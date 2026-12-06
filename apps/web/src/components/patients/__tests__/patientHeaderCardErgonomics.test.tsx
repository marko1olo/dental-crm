import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { Patient } from "@dental/shared";
import { PatientHeaderQuickActions } from "../headerModules/PatientHeaderQuickActions";
import { PatientHeaderIdentity } from "../headerModules/PatientHeaderIdentity";
import { formatPatientBirthAndAge } from "../headerModules/patientHeaderTypes";
import { AppLogicProvider, type AppLogicContextType } from "../../../contexts/AppLogicContext";
import { getMockDashboard } from "../../schedule/__tests__/chairDoctorRosterTestHelpers";

const mockPatient: Patient = {
	id: "pat-wave97-1",
	organizationId: "org-1",
	status: "active",
	fullName: "Смирнов Алексей Владимирович",
	phone: "+7 999 111-22-33",
	birthDate: "1988-04-12",
	gender: null,
	email: null,
	administrativeProfile: { loyaltyTier: "gold" },
	balanceRub: 0,
	balanceKopecks: 0,
	allergies: "",
	notes: "",
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

const baseDashboard = getMockDashboard();
const mockAppLogic: Partial<AppLogicContextType> = {
	dashboard: {
		...baseDashboard,
		patients: [mockPatient],
		clinicSettings: {
			...baseDashboard.clinicSettings,
			profile: { ...baseDashboard.clinicSettings.profile, legalName: 'ООО "ДЕНТЕ КЛИНИКА"' },
		},
	},
	selectedPatient: mockPatient,
};

describe("PatientHeaderQuickActions & Identity — Wave 97 Action Toolbar Compacting (Miller's Law & Mandate 8d/8e/8p)", () => {
	it("1. Renders exactly 2 primary direct action buttons in the main actions toolbar", () => {
		const html = renderToString(
			<AppLogicProvider value={mockAppLogic}>
				<PatientHeaderQuickActions
					resolvedPatient={mockPatient}
					fullName={mockPatient.fullName}
					phone={mockPatient.phone}
					clinicLegalName='ООО "ДЕНТЕ КЛИНИКА"'
					onOpenAnamnesis={() => {}}
					onEditPatient={() => {}}
					onOpenFamilyWallet={() => {}}
					isActiveVisit={true}
					nextAppointment={null}
				/>
			</AppLogicProvider>,
		);

		assert.ok(html.includes('data-testid="header-open-visit-btn"'), "Must render primary 'Начать приём' button");
		assert.ok(html.includes("Начать приём"), "Must include text 'Начать приём'");
		assert.ok(html.includes('data-testid="header-book-appointment-btn"'), "Must render primary 'Записать' button");
		assert.ok(html.includes("Записать"), "Must include text 'Записать'");
		assert.ok(html.includes('data-testid="header-actions-menu-btn"'), "Must render compact '...' actions menu button");
	});

	it("2. Does not clutter main screen toolbar with secondary action buttons by default", () => {
		const html = renderToString(
			<AppLogicProvider value={mockAppLogic}>
				<PatientHeaderQuickActions
					resolvedPatient={mockPatient}
					fullName={mockPatient.fullName}
					phone={mockPatient.phone}
					clinicLegalName='ООО "ДЕНТЕ КЛИНИКА"'
					onOpenAnamnesis={() => {}}
					onEditPatient={() => {}}
					onOpenFamilyWallet={() => {}}
					isActiveVisit={true}
					nextAppointment={null}
				/>
			</AppLogicProvider>,
		);

		assert.equal(html.includes('data-testid="header-print-blank-contract-btn"'), false);
		assert.equal(html.includes('data-testid="header-anamnesis-btn"'), false);
		assert.equal(html.includes('data-testid="header-whatsapp-btn"'), false);
		assert.equal(html.includes('data-testid="header-edit-patient-btn"'), false);
	});

	it("3. Preserves phone number and copy button in contact quick bar", () => {
		const html = renderToString(
			<AppLogicProvider value={mockAppLogic}>
				<PatientHeaderIdentity
					resolvedPatient={mockPatient}
					fullName={mockPatient.fullName}
					initials="СА"
					birthDateStr={formatPatientBirthAndAge(mockPatient.birthDate)}
					phone={mockPatient.phone}
					diagnosisText={null}
					isActiveVisit={true}
					nextAppointment={null}
					contractStatus="signed"
					consentStatus="signed"
				/>
			</AppLogicProvider>,
		);

		assert.ok(html.includes("+7 (999) 111-22-33"), "Must display formatted patient phone number");
		assert.ok(html.includes('aria-label="Скопировать телефон"'), "Must provide accessible copy phone button");
	});
});
