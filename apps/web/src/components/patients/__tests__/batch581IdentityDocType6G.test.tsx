import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	FNS_IDENTITY_DOC_TYPES,
	mapFnsCodeToUiDocType,
	mapUiDocTypeToFnsCode,
	resolveFnsIdentityDocTypeCode,
} from "@dental/shared";
import { PatientIdentityFields } from "../PatientIdentityFields";
import { PatientPassportFields } from "../patientCreation/PatientPassportFields";
import { IdentityDocumentFields } from "../tabs/generalInfo/IdentityDocumentFields";
import { IDENTITY_DOCUMENT_TYPES } from "../tabs/generalInfo/constants";
import { mapPatientToGeneralInfo } from "../patientAutonomy/patientSafetyMapping";
import {
	buildPatientAdministrativeProfilePayload,
	patientAdministrativeProfileDraftFromPatient,
} from "../../../utils/clinicProfileUtils";
import { emptyPatientAdministrativeProfileDraft } from "../../../utils/draftDefaults";
import { formatRussianPassport } from "../../../utils/inputSanitation";

describe("Batch581 — Web docTypeCode SSOT & IdentityDocument UI (6G)", () => {
	it("unifies IDENTITY_DOCUMENT_TYPES with FNS_IDENTITY_DOC_TYPES (all 7 codes)", () => {
		assert.equal(IDENTITY_DOCUMENT_TYPES.length, FNS_IDENTITY_DOC_TYPES.length);
		assert.deepEqual(
			IDENTITY_DOCUMENT_TYPES.map((dt) => dt.fnsCode),
			FNS_IDENTITY_DOC_TYPES.map((dt) => dt.code),
		);
		for (const dt of FNS_IDENTITY_DOC_TYPES) {
			const ui = mapFnsCodeToUiDocType(dt.code);
			assert.ok(ui, `Expected UI type for ${dt.code}`);
			assert.equal(mapUiDocTypeToFnsCode(ui), dt.code);
		}
	});

	it("renders <DenteSelect> doc-type picker in all 3 patient identity surfaces and avoids RF mask for non-21", () => {
		const adminHtml = renderToStaticMarkup(
			React.createElement(PatientIdentityFields, {
				draft: {
					...emptyPatientAdministrativeProfileDraft(),
					identityDocumentType: "10",
					identityDocument: "AB12345678",
				},
				updateDraft: () => {},
			}),
		);
		assert.ok(adminHtml.includes('data-testid="select-patient-admin-doc-type"'));
		assert.ok(adminHtml.includes('data-testid="input-patient-admin-identity-doc"'));
		assert.ok(adminHtml.includes("AB12345678"));
		assert.equal(adminHtml.includes('placeholder="0000 000000"'), false);

		const createMinorHtml = renderToStaticMarkup(
			React.createElement(PatientPassportFields, {
				validationErrors: {},
				isMinorUnder14: true,
				snils: "",
				onSnilsChange: () => {},
				insurancePolicyNumber: "",
				onInsurancePolicyNumberChange: () => {},
				identityDocument: "I-МЮ 654321",
				onIdentityDocumentChange: () => {},
				identityDocumentType: "03",
				onIdentityDocumentTypeChange: () => {},
				registrationAddress: "",
				onRegistrationAddressChange: () => {},
			}),
		);
		assert.ok(createMinorHtml.includes('data-testid="patient-creation-doc-type-select"'));
		assert.ok(createMinorHtml.includes("Свидетельство о рождении"));
		assert.ok(createMinorHtml.includes("I-МЮ 654321"));
		assert.equal(createMinorHtml.includes("Серия и номер 0000 000000"), false);

		// Sanity check: RF formatter truncates & splits numeric foreign passports (>10 digits)
		assert.equal(formatRussianPassport("123456789012"), "1234 567890");
		assert.notEqual(formatRussianPassport("123456789012"), "123456789012");

		const tabForeignHtml = renderToStaticMarkup(
			React.createElement(IdentityDocumentFields, {
				patient: {
					id: "pat-1",
					identityDocumentType: "10",
					passportNumber: "DE99887766",
				},
				onUpdatePatient: () => {},
			}),
		);
		assert.ok(tabForeignHtml.includes('data-testid="select-doc-type"'));
		assert.ok(tabForeignHtml.includes("DE99887766"));
		assert.equal(tabForeignHtml.includes('data-testid="input-passport-series"'), false);
		assert.ok(tabForeignHtml.includes("Серия и номер документа"));

		const tabMilitaryHtml = renderToStaticMarkup(
			React.createElement(IdentityDocumentFields, {
				patient: {
					id: "pat-2",
					identityDocumentType: "07",
					passportNumber: "АВ 1234567",
				},
				onUpdatePatient: () => {},
			}),
		);
		assert.ok(tabMilitaryHtml.includes("АВ 1234567"));
		assert.ok(tabMilitaryHtml.includes("Военный билет"));
	});

	it("preserves foreign & birth-certificate values in patientSafetyMapping and payload builder", () => {
		const mappedForeign = mapPatientToGeneralInfo({
			id: "pat-foreign",
			administrativeProfile: {
				identityDocumentType: "10",
				identityDocument: "1234567890",
			},
		});
		assert.equal(mappedForeign.identityDocumentType, "10");
		assert.equal(mappedForeign.docType, "foreign_passport");
		assert.equal(mappedForeign.passportSeries, "");
		assert.equal(mappedForeign.passportNumber, "1234567890");

		const mappedRf = mapPatientToGeneralInfo({
			id: "pat-rf",
			administrativeProfile: {
				identityDocument: "4510   123456",
			},
		});
		assert.equal(mappedRf.passportSeries, "4510");
		assert.equal(mappedRf.passportNumber, "123456");

		const mappedBirthCert = mapPatientToGeneralInfo({
			id: "pat-child",
			administrativeProfile: {
				identityDocumentType: "03",
				identityDocument: "I-МЮ 654321",
			},
		});
		assert.equal(mappedBirthCert.docType, "birth_certificate");
		assert.equal(mappedBirthCert.passportSeries, "");
		assert.equal(mappedBirthCert.passportNumber, "I-МЮ 654321");

		const draft = patientAdministrativeProfileDraftFromPatient({
			administrativeProfile: {
				identityDocumentType: "03",
				identityDocument: "I-МЮ 654321",
			},
		});
		assert.equal(draft.identityDocumentType, "03");

		const payload = buildPatientAdministrativeProfilePayload(draft);
		assert.equal(payload.identityDocumentType, "03");
		assert.equal(payload.identityDocument, "I-МЮ 654321");

		const payloadFromUiCode = buildPatientAdministrativeProfilePayload({
			...draft,
			identityDocumentType: "foreign_passport",
		});
		assert.equal(payloadFromUiCode.identityDocumentType, "10");

		const resolvedSpacedRf = resolveFnsIdentityDocTypeCode("4510   123456");
		assert.equal(resolvedSpacedRf.ok, true);
		if (resolvedSpacedRf.ok) {
			assert.equal(resolvedSpacedRf.doc?.docTypeCode, "21");
		}
	});
});
