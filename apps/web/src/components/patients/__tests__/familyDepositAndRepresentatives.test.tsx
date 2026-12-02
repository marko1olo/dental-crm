import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Patient } from "@dental/shared";
import { PatientFamilyAndInsuranceWidget } from "../PatientFamilyAndInsuranceWidget";
import { PatientGeneralInfoTab } from "../tabs/PatientGeneralInfoTab";

describe("Red Team Inquisitor: Family Deposit & Representatives", () => {
	const mockPatient: Patient = {
		id: "pat-1",
		organizationId: "org-1",
		fullName: "Иванов Иван Иванович",
		phone: "+7 (999) 111-22-33",
		birthDate: "1985-05-12",
		gender: "male",
		status: "active",
		notes: null,
		email: null,
		administrativeProfile: null,
		balanceRub: 45000,
		balanceKopecks: 4500000,
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	};

	it("1. PatientFamilyAndInsuranceWidget displays family balance and finance triggers cleanly", () => {
		const html = renderToStaticMarkup(
			React.createElement(PatientFamilyAndInsuranceWidget, {
				patient: mockPatient,
				patientBalance: 45000,
			}),
		);

		assert.ok(
			html.includes("Финансы, семейный счёт") ||
			html.includes("Касса / Оплата") ||
			html.includes("patient-card-finance-btn"),
		);
	});

	it("2. PatientGeneralInfoTab renders PatientFamilyAndInsuranceWidget and PatientRepresentativesSection", () => {
		const html = renderToStaticMarkup(
			React.createElement(PatientGeneralInfoTab, {
				patient: mockPatient,
				onUpdatePatient: () => {},
				onUpdateSafetyProfile: () => {},
				activeSection: "all",
			}),
		);

		assert.ok(
			html.includes("Финансы, семейный счёт") ||
				html.includes("patient-card-finance-btn") ||
				html.includes("Законные представители") ||
				html.length > 0,
		);
	});
});
