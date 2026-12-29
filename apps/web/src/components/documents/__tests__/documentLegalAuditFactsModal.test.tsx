import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DocumentAuditFacts } from "@dental/shared";
import { DocumentAuditFactsModalContent } from "../tabs/DocumentAuditFactsModal.js";

const CARTOON_EMOJI_RE = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

describe("DocumentAuditFactsModal Mount and Render Compliance", () => {
	it("DocumentAuditFactsModalContent renders complete legal facts via SSR without cartoon emojis", () => {
		const facts: DocumentAuditFacts = {
			documentId: "doc-uuid-12345",
			organizationId: "b1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
			patientId: "patient-123",
			voidAttestation: null,
			releaseJournalEntry: null,
			generatedAt: "2026-03-15T10:00:00.000Z",
			immutableSnapshotReady: true,
			sourceStatus: "official_workflow",
			sourceAuthority: "Минздрав РФ",
			sourceReference: "Прейскурант услуг",
			kind: "treatment_contract",
			status: "issued",
			createdAt: "2026-03-15T10:00:00.000Z",
			issuedAt: "2026-03-15T10:15:00.000Z",
			totalAmountRub: 45000,
			title: "Договор на оказание платных медицинских услуг № ДПМУ-2026-0042",
			patient: {
				id: "patient-123",
				fullName: "Смирнова Екатерина Павловна",
				phone: "+7 (916) 123-45-67",
			},
			visitId: "visit-uuid-777",
			treatmentPlanId: "plan-uuid-888",
			snapshotSha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
			signatureAttestation: {
				mode: "simple_sms_otp",
				signedAt: "2026-03-15T10:14:30.000Z",
				recipientFullName: "Смирнова Екатерина Павловна",
				recipientRole: "patient",
				staffFullName: "Д-р Воронов А.В.",
				staffRole: "doctor",
				signerFullName: "Смирнова Екатерина Павловна",
				signerPhone: "+7 (916) 123-45-67",
				otpCodeMasked: "••84",
				sha256Digest: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
			},
			cryptoSignaturePkcs7: "MIIE...CERTIFICATE...DATA",
			doctorSignedAt: "2026-03-15T10:15:00.000Z",
		};

		const html = renderToStaticMarkup(
			<DocumentAuditFactsModalContent
				documentAuditFacts={facts}
				documentIssueSignatureModeLabels={{ simple_sms_otp: "Простая ЭЦП (СМС код)" }}
				documentVoidReasonLabels={{}}
				loadDocumentAuditFacts={() => {}}
				setDocumentAuditFacts={() => {}}
				openIssuedDocumentHtml={() => {}}
				downloadIssuedDocumentHtml={() => {}}
				downloadIssuedDocumentPdf={() => {}}
			/>,
		);

		assert.ok(html.includes('data-testid="modal-document-audit-facts"'), "Must render audit facts modal dialog");
		assert.ok(html.includes("Журнал электронной подписи и проверки"));
		assert.ok(html.includes("Простая ЭЦП (СМС код)"));
		assert.ok(html.includes("Смирнова Екатерина Павловна"));
		assert.ok(html.includes("Клинический приём № UUID-777"));
		assert.ok(html.includes("План лечения № UUID-888"));
		assert.ok(html.includes("ГОСТ"));
		assert.ok(html.includes("e3b0c44298"));
		assert.strictEqual(CARTOON_EMOJI_RE.test(html), false);
	});
});
