import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MedicalRecordStudioModal } from "../../emr/MedicalRecordStudioModal.js";
import { DEFAULT_MEDICAL_CARD_DATA } from "../../emr/medicalCardCatalogData.js";
import { generateMedicalRecordPrintHtml } from "../../emr/clinicalDiaryMath.js";

describe("Wave 42: Outpatient Doctor Autonomy & Blocker Eraser", () => {
	describe("1. Form 043/u Print Autonomy & Draft/Signed Watermark (Mandate 8e)", () => {
		it("1.1. renders MedicalRecordStudioModal with draft/signed state reflected in live SSR output", () => {
			const draftModalHtml = renderToStaticMarkup(
				React.createElement(MedicalRecordStudioModal, {
					isOpen: true,
					onClose: () => {},
					isDraft: true,
				}),
			);
			assert.equal(draftModalHtml.includes("Медицинская карта приёма"), true);
			assert.equal(draftModalHtml.includes("Черновик"), true);
		});

		it("1.2. guarantees EMR print button in MedicalRecordStudioModal is NEVER disabled", () => {
			const modalHtml = renderToStaticMarkup(
				React.createElement(MedicalRecordStudioModal, {
					isOpen: true,
					onClose: () => {},
					isDraft: true,
				}),
			);
			assert.equal(modalHtml.includes('data-testid="btn-emr-print-card"'), true);
			const printBtnMatch = modalHtml.match(/<button[^>]*data-testid="btn-emr-print-card"[^>]*>/);
			assert.notEqual(printBtnMatch, null);
			assert.equal(/\bdisabled(?:=|(?=\s|>))/.test(printBtnMatch?.[0] ?? ""), false);
		});

		it("1.3. guarantees generateMedicalRecordPrintHtml produces ЧЕРНОВИК watermark when visit is draft", () => {
			const draftHtml = generateMedicalRecordPrintHtml(DEFAULT_MEDICAL_CARD_DATA, { isLocked: false });
			assert.ok(draftHtml.includes('class="watermark-draft" aria-hidden="true">ЧЕРНОВИК</div>'));
			assert.ok(!draftHtml.includes("ПОДПИСАНО ВРАЧОМ</div>"));
		});

		it("1.4. guarantees generateMedicalRecordPrintHtml produces ПОДПИСАНО ВРАЧОМ watermark when closed", () => {
			const signedHtml = generateMedicalRecordPrintHtml(DEFAULT_MEDICAL_CARD_DATA, { isLocked: true });
			assert.ok(signedHtml.includes("ПОДПИСАНО ВРАЧОМ</div>"));
		});

		it("1.5. guarantees DEFAULT_MEDICAL_CARD_DATA populates non-blocking defaults for secondary fields", () => {
			assert.ok(
				DEFAULT_MEDICAL_CARD_DATA.formNumber === "Медицинская карта приёма" ||
				DEFAULT_MEDICAL_CARD_DATA.formNumber === "043/у",
				"formNumber must be clinical friendly or canonical"
			);
			assert.strictEqual(DEFAULT_MEDICAL_CARD_DATA.clinic.clinicName, "Стоматологическая клиника «ДЕНТЕ»");
			assert.strictEqual(DEFAULT_MEDICAL_CARD_DATA.dentalStatus.odontogramTeeth.length, 32);
			assert.strictEqual(DEFAULT_MEDICAL_CARD_DATA.dentalStatus.dmftIndex.totalDmft, 0);
			assert.strictEqual(DEFAULT_MEDICAL_CARD_DATA.dentalStatus.cpitnIndex.treatmentNeedCategory, "0_none");
			assert.strictEqual(DEFAULT_MEDICAL_CARD_DATA.dentalStatus.biteType, "orthognathic");
		});
	});
});
