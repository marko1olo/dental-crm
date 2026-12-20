import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { TreatmentPlanSignatureModal } from "../TreatmentPlanSignatureModal";
import { TreatmentPlanContractSignatures } from "../TreatmentPlanContractSignatures";
import { sampleTier } from "./helpers/stagesDispatchAndPepTestHelpers";

describe("TreatmentPlanSignature — PEP & QR Modes", () => {
	it("renders 3 signing methods (SMS PEP 63-FZ, QR code, Paper) in TreatmentPlanSignatureModal", () => {
		const html = renderToString(
			<TreatmentPlanSignatureModal
				isOpen={true}
				tier={sampleTier}
				patientName="Петров Иван Васильевич"
				patientId="PAT-2026-0042"
				initialSignMethod="sms"
				onClose={() => {}}
				onSignedSuccess={() => {}}
			/>,
		);

		assert.ok(html.includes('data-testid="signature-method-sms"'));
		assert.ok(html.includes('data-testid="signature-method-qr"'));
		assert.ok(html.includes('data-testid="signature-method-paper"'));
		assert.ok(html.includes('data-testid="request-sms-btn"'));
		assert.ok(html.includes("Простая электронная подпись (ПЭП) по СМС"));
	});

	it("renders dynamic QR code and instructions when initialSignMethod is qr", () => {
		const html = renderToString(
			<TreatmentPlanSignatureModal
				isOpen={true}
				tier={sampleTier}
				patientName="Петров Иван Васильевич"
				patientId="PAT-2026-0042"
				initialSignMethod="qr"
				onClose={() => {}}
				onSignedSuccess={() => {}}
			/>,
		);

		assert.ok(html.includes('data-testid="qr-code-svg-container"'));
		assert.ok(html.includes("<svg"));
		assert.ok(html.includes("Сканирование QR-кода пациентом"));
	});

	it("labels handwritten signatureBase64 honestly as manual signature without fake ЭЦП/УКЭП", () => {
		const signedHtml = renderToString(
			<TreatmentPlanContractSignatures
				tier={sampleTier}
				doctorFullName="Д-р Иванов А.А."
				qrPayload="https://dente.clinic/verify/plan-1"
				patientName="Петров Иван Васильевич"
				signedAgreement={{
					method: "paper",
					signatureBase64: "data:image/png;base64,iVBORw0KGgo=",
					agreedAtIso: "2026-09-01T12:00:00.000Z",
					signerFullName: "Петров Иван Васильевич",
					verificationHash: "abc123",
				}}
			/>,
		);
		assert.ok(signedHtml.includes("Подписано вручную"));
		assert.equal(signedHtml.includes("ЭЦП"), false, "Handwritten canvas signature must not be labeled ЭЦП");
		assert.equal(signedHtml.includes("УКЭП"), false, "Handwritten canvas signature must not be labeled УКЭП");

		const unsignedHtml = renderToString(
			<TreatmentPlanContractSignatures
				tier={sampleTier}
				doctorFullName="Д-р Иванов А.А."
				qrPayload="https://dente.clinic/verify/plan-1"
				patientName="Петров Иван Васильевич"
				signedAgreement={null}
			/>,
		);
		assert.equal(unsignedHtml.includes("ЭЦП"), false);
		assert.equal(unsignedHtml.includes("УКЭП"), false);
		assert.ok(unsignedHtml.includes("Подпись:"));
	});
});
