import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { calculateAge } from "@dental/shared";
import { validatePatientDraftWithRequirements } from "../components/patients/patientFieldRequirementsConfig.js";
import { formatRussianPassport } from "../utils/inputSanitation.js";
import { MinorLegalRepresentativeConsentForm } from "../components/documents/forms/MinorLegalRepresentativeConsentForm";
import { PatientAdministrativeForm } from "../components/patients/PatientAdministrativeForm";
import { emptyClinicProfileDraft, patientAdministrativeProfileDraftFromPatient } from "../appHelpers/clinicProfileHelpers";

describe("Педиатрия и законные представители: живые формы и валидация", () => {
	it("MinorLegalRepresentativeConsentForm рендерит быстрые чипы родства, DenteDateInput с ДД.ММ.ГГГГ и печатные кнопки без блокировок", () => {
		const html = renderToStaticMarkup(
			React.createElement(MinorLegalRepresentativeConsentForm, {
				patientName: "Смирнов Артём (8 лет)",
				patientBirthDate: "2018-04-12",
				minorConsentPatientBirthDateValue: "2018-04-12",
				doctorName: "Волкова Е.С.",
				clinicProfile: emptyClinicProfileDraft(),
			}),
		);
		assert.ok(html.includes("Мама") || html.includes("Мать"));
		assert.ok(html.includes("Папа") || html.includes("Отец"));
		assert.ok(html.includes("Опекун"));
		assert.equal(html.includes("043/у"), false);
		assert.equal(html.includes("ГГГГ-ММ-ДД"), false);
		assert.ok(html.includes("Из карты: 12.04.2018"));
	});

	it("MinorConsentChildFields принимает ISO и ДД.ММ.ГГГГ, сохраняет пустую дату без Invalid Date и форматирует подсказку", async () => {
		const { MinorConsentChildFields } = await import(
			"../components/documents/forms/minorConsent/MinorConsentChildFields"
		);
		const emptyHtml = renderToStaticMarkup(
			React.createElement(MinorConsentChildFields, {
				childFullName: "",
				setChildFullName: () => {},
				childFullNamePlaceholder: "ФИО",
				childBirthDate: "",
				setChildBirthDate: () => {},
				childBirthDatePlaceholder: "ДД.ММ.ГГГГ",
				interventionScope: "",
				setInterventionScope: () => {},
				interventionPlaceholder: "",
				diagnosisOrIndication: "",
				setDiagnosisOrIndication: () => {},
				diagnosisPlaceholder: "",
				risks: "",
				setRisks: () => {},
				alternatives: "",
				setAlternatives: () => {},
				doctorFullName: "",
				setDoctorFullName: () => {},
				doctorPlaceholder: "",
				signedAt: "",
				setSignedAt: () => {},
			}),
		);
		assert.ok(emptyHtml.includes("ДД.ММ.ГГГГ"));
		assert.equal(emptyHtml.includes("Invalid Date"), false);
		assert.equal(emptyHtml.includes("1970-01-01"), false);
		assert.equal(emptyHtml.includes("Из карты:"), false);

		const ruHtml = renderToStaticMarkup(
			React.createElement(MinorConsentChildFields, {
				childFullName: "",
				setChildFullName: () => {},
				childFullNamePlaceholder: "ФИО",
				childBirthDate: "12.05.2015",
				setChildBirthDate: () => {},
				childBirthDatePlaceholder: "ДД.ММ.ГГГГ",
				interventionScope: "",
				setInterventionScope: () => {},
				interventionPlaceholder: "",
				diagnosisOrIndication: "",
				setDiagnosisOrIndication: () => {},
				diagnosisPlaceholder: "",
				risks: "",
				setRisks: () => {},
				alternatives: "",
				setAlternatives: () => {},
				doctorFullName: "",
				setDoctorFullName: () => {},
				doctorPlaceholder: "",
				signedAt: "",
				setSignedAt: () => {},
			}),
		);
		assert.ok(ruHtml.includes('value="2015-05-12"'));
		assert.ok(ruHtml.includes("12.05.2015"));
	});

	it("PatientAdministrativeForm рендерит блок законного представителя и незаблокированную печать пустого договора", () => {
		const draft = patientAdministrativeProfileDraftFromPatient(null);
		const html = renderToStaticMarkup(
			React.createElement(PatientAdministrativeForm, {
				patientAdministrativeProfileDraft: draft,
				updatePatientAdministrativeProfileDraft: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="admin-form-print-blank-contract-btn"'));
		assert.equal(html.includes('data-testid="admin-form-print-blank-contract-btn" disabled'), false);
	});

	it("calculateAge корректно определяет возраст < 14 и >= 14 лет", () => {
		const childAge = calculateAge("2018-05-10");
		const teenAge = calculateAge("2010-05-10");
		assert.ok(childAge !== null && childAge < 14);
		assert.ok(teenAge !== null && teenAge >= 14);
	});

	it("formatRussianPassport сохраняет серию и номер и не блокирует validatePatientDraftWithRequirements", () => {
		assert.equal(formatRussianPassport("4512987654"), "4512 987654");
		const res = validatePatientDraftWithRequirements(
			{
				fullName: "Петров Миша",
				phone: "+7 900 111-22-33",
				birthDate: "2019-01-15",
				snils: "",
			},
			{},
		);
		assert.equal(res.isValid, true);
	});
});
