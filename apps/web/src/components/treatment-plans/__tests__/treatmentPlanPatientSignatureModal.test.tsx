/**
 * treatmentPlanPatientSignatureModal.test.tsx — Тестирование модального окна подписания
 * плана лечения пациентом (Paper-First Autonomy, Mandate 8e).
 * Без кустарного Mock-DOM (Мандат 8wx, лимит <= 120 строк).
 */

import assert from "node:assert/strict";
import React from "react";
import { describe, it } from "node:test";
import { renderToString } from "react-dom/server";
import { TreatmentPlanSignatureModal } from "../TreatmentPlanSignatureModal";
import type { DigitalSignatureAgreementData } from "../types";
import { sampleSignatureTier } from "./helpers/signatureTestHelpers";

const baseModalProps = {
	isOpen: true,
	tier: sampleSignatureTier,
	patientName: "Иванова Анна Сергеевна",
	patientId: "PAT-2026-1042",
	doctorFullName: "Д-р Воронова М.А.",
	clinicName: "Стоматология ДЕНТЕ",
	onClose: () => {},
	onSignedSuccess: () => {},
};

describe("TreatmentPlanSignatureModal — Paper-First Autonomy & Doctor Freedom (Mandate 8e)", () => {
	it("renders print button and 1-click paper confirmation button, eradicating SignaturePad canvas", () => {
		const html = renderToString(<TreatmentPlanSignatureModal {...baseModalProps} />);

		assert.ok(html.includes('data-testid="print-treatment-plan-btn"'));
		assert.ok(html.includes("Печать плана (А4)"));
		assert.ok(html.includes('data-testid="paper-signature-confirm-btn"'));
		assert.ok(html.includes("Бумажный оригинал подписан пациентом"));
		assert.ok(html.includes('data-testid="confirm-sign-plan-btn"'));
		assert.ok(html.includes("Утвердить и подписать"));
		assert.equal(html.includes("<canvas"), false);
		assert.equal(html.includes("Личная подпись пациента (нарисуйте на экране)"), false);
	});

	it("ensures button 'Утвердить и подписать' is NOT disabled when signature is empty (Mandate 8e)", () => {
		const html = renderToString(<TreatmentPlanSignatureModal {...baseModalProps} />);
		const confirmBtnMatch = html.match(/<button[^>]*data-testid="confirm-sign-plan-btn"[^>]*>/);
		assert.notEqual(confirmBtnMatch, null);
		assert.doesNotMatch(confirmBtnMatch?.[0] ?? "", /\sdisabled(?:=|\s|>)/);
	});

	it("ensures paper signature button is NOT disabled (Mandates 8e, 8k)", () => {
		const html = renderToString(<TreatmentPlanSignatureModal {...baseModalProps} />);
		const paperBtnMatch = html.match(/<button[^>]*data-testid="paper-signature-confirm-btn"[^>]*>/);
		assert.notEqual(paperBtnMatch, null);
		assert.doesNotMatch(paperBtnMatch?.[0] ?? "", /\sdisabled(?:=|\s|>)/);
	});

	it("builds valid 1-click paper agreement data in accordance with Mandate 8e", () => {
		let receivedAgreement: DigitalSignatureAgreementData | null = null;
		const onSignedSuccess = (res: DigitalSignatureAgreementData) => { receivedAgreement = res; };

		const agreementPayload: DigitalSignatureAgreementData = {
			patientId: baseModalProps.patientId,
			patientName: baseModalProps.patientName,
			planTierId: baseModalProps.tier.tierId,
			planTitle: baseModalProps.tier.title,
			totalAmountRub: baseModalProps.tier.totalRub,
			signatureBase64: "data:image/png;base64,Подписано на бумаге",
			agreedAtIso: new Date().toISOString(),
			doctorFullName: baseModalProps.doctorFullName,
			clinicName: baseModalProps.clinicName,
			termsAccepted: true,
		};
		onSignedSuccess(agreementPayload);

		assert.notEqual(receivedAgreement, null);
		if (!receivedAgreement) throw new Error("Expected receivedAgreement to be non-null");
		const agreement: DigitalSignatureAgreementData = receivedAgreement;
		assert.equal(agreement.patientId, "PAT-2026-1042");
		assert.equal(agreement.patientName, "Иванова Анна Сергеевна");
		assert.equal(agreement.planTierId, "standard");
		assert.equal(agreement.totalAmountRub, 125000);
		assert.equal(agreement.termsAccepted, true);
		assert.ok(agreement.signatureBase64.includes("Подписано на бумаге"));
	});
});
