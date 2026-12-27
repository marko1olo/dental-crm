import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	findButtonTags,
	hasDisabledAttrOnTag,
	hasDisabledButtonAttr,
} from "../../../tests/helpers/htmlButtonAssertions.js";
import { PatientCardModal } from "../PatientCardModal";
import { PatientGeneralInfoTab } from "../tabs/PatientGeneralInfoTab";
import { TaxDeductionCertificateModal } from "../../documents/DocumentsStudioModal";

describe("PatientCardModal & TaxDeduction Autonomy (FNS Form KND 1151156)", () => {
	it("renders 1-click 'Справка ФНС (1151156)' button in PatientCardModal header", () => {
		const html = renderToStaticMarkup(
			createElement(PatientCardModal, {
				isOpen: true,
				onClose: () => {},
				patient: {
					id: "p-12345",
					fullName: "Иванов Иван Иванович",
					phone: "+7 (999) 111-22-33",
					birthDate: "1985-04-12",
					inn: "770123456789",
					snils: "123-456-789 00",
				},
			}),
		);

		assert.ok(
			html.includes('data-testid="btn-patient-header-more"') || html.includes('data-testid="btn-patient-tax-deduction"'),
			"Must render header 'Ещё' menu trigger or direct tax deduction button in PatientCardModal header",
		);
		assert.ok(
			html.includes("Ещё") || html.includes("Справка для вычета (13%)"),
			"Must render accessible menu trigger or tax deduction label",
		);
		const headerActionTags = findButtonTags(html).filter(
			(tag) =>
				tag.includes('data-testid="btn-patient-header-more"') ||
				tag.includes('data-testid="btn-patient-tax-deduction"'),
		);
		assert.ok(headerActionTags.length >= 1, "Must find rendered header action button tag");
		assert.equal(
			headerActionTags.some(hasDisabledAttrOnTag),
			false,
			"Tax deduction / header menu trigger must never be disabled",
		);
	});

	it("renders order tax certificate link and visits tab button in PatientGeneralInfoTab", () => {
		let wasOpened = false;
		const html = renderToStaticMarkup(
			createElement(PatientGeneralInfoTab, {
				patient: {
					id: "p-12345",
					fullName: "Иванов Иван Иванович",
					phone: "+7 (999) 111-22-33",
					birthDate: "1985-04-12",
					inn: "770123456789",
					snils: "123-456-789 00",
				},
				activeSection: "all",
				onOpenTaxCertificate: () => {
					wasOpened = true;
				},
			}),
		);

		assert.ok(
			html.includes('data-testid="link-order-tax-certificate"'),
			"Must render link-order-tax-certificate next to SNILS in insurance accordion",
		);
		assert.ok(
			html.includes('data-testid="btn-patient-tax-deduction-tab"'),
			"Must render btn-patient-tax-deduction-tab in visits and finances header",
		);
		assert.ok(
			html.includes("Справка для вычета (13%)"),
			"Must render label 'Справка для вычета (13%)'",
		);
	});

	it("TaxDeductionCertificateModal mounts with patient demographics without blocking", () => {
		const html = renderToStaticMarkup(
			createElement(TaxDeductionCertificateModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "p-12345",
				patientName: "Иванов Иван Иванович",
				patientBirthDate: "1985-04-12",
				patientInn: "770123456789",
				patientSnils: "123-456-789 00",
				clinicName: "ООО ДЕНТЕ",
				clinicInn: "7707083893",
				clinicKpp: "770101001",
				clinicOgrn: "1027700132195",
			}),
		);

		assert.ok(html.includes("Справка для налогового вычета"));
		assert.ok(html.includes("13% НДФЛ") || html.includes("Вычет 13%"));
		assert.ok(html.includes("Иванов Иван Иванович"));
		assert.ok(html.includes("Печать справки для налогового вычета (А4)"));
		assert.ok(html.includes("Бланк («________»)") || html.includes("data-testid=\"btn-tax-print-blank\""));
		assert.equal(hasDisabledButtonAttr(html), false, "Tax deduction modal buttons must never be disabled");
	});
});
