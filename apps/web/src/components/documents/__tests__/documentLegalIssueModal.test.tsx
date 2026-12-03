import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { GeneratedDocument, Patient } from "@dental/shared";
import {
	DocumentIssueConfirmationModalContent,
	executeAutonomyDocumentIssueConfirm,
} from "../tabs/DocumentIssueConfirmationModal.js";

describe("DocumentIssueConfirmationModal Non-blocking Execution", () => {
	it("DocumentIssueConfirmationModalContent renders unlocked primary CTA and executes non-blocking confirm flow", () => {
		const doc: GeneratedDocument = {
			id: "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
			organizationId: "b1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d",
			patientId: "patient-123",
			visitId: null,
			kind: "tax_deduction_certificate",
			status: "draft",
			title: "Справка об оплате медицинских услуг для ФНС",
			totalAmountRub: 120000,
			issuedAt: null,
		};

		const patient: Patient = {
			id: "patient-123",
			organizationId: "org-1",
			fullName: "Ковалев Д.С.",
			phone: "+79055554433",
			status: "active",
			email: null,
			notes: null,
			gender: null,
			birthDate: null,
			balanceRub: 0,
			administrativeProfile: null,
			createdAt: "2026-01-01T00:00:00Z",
			updatedAt: "2026-01-01T00:00:00Z",
		};

		let confirmedWithBypass = false;
		let identityChecked = false;
		let documentOpened = false;
		let recipientSigned = false;
		let clinicSigned = false;

		const html = renderToStaticMarkup(
			<DocumentIssueConfirmationModalContent
				documentIssueConfirmation={doc}
				patients={[patient]}
				patientName={(_, id) => (id === "patient-123" ? "Ковалев Д.С." : "")}
				money={(v) => `${v} ₽`}
				documentIssueSignatureMode="paper_signed"
				setDocumentIssueSignatureMode={() => {}}
				normalizedDocumentIssueSignatureMode={(v) => (v === "paper_signed" ? "paper_signed" : "simple_sms_otp")}
				documentIssueSignatureModeLabels={{ paper_signed: "Бумажный оригинал" }}
				documentIssueSignedAt="2026-03-15T12:00:00.000Z"
				setDocumentIssueSignedAt={() => {}}
				documentIssueRecipientFullName="Ковалев Д.С."
				setDocumentIssueRecipientFullName={() => {}}
				documentIssueRecipientRole="patient"
				setDocumentIssueRecipientRole={() => {}}
				documentIssueStaffFullName="Д-р Воронов А.В."
				setDocumentIssueStaffFullName={() => {}}
				documentIssueStaffRole="doctor"
				setDocumentIssueStaffRole={() => {}}
				documentIssueNote=""
				setDocumentIssueNote={() => {}}
				activeDoctor={{ fullName: "Д-р Воронов А.В." }}
				documentIssueIdentityChecked={false}
				setDocumentIssueIdentityChecked={(v) => { identityChecked = v; }}
				documentIssueDocumentOpenedAndChecked={false}
				setDocumentIssueDocumentOpenedAndChecked={(v) => { documentOpened = v; }}
				documentIssueRecipientSigned={false}
				setDocumentIssueRecipientSigned={(v) => { recipientSigned = v; }}
				documentIssueClinicSigned={false}
				setDocumentIssueClinicSigned={(v) => { clinicSigned = v; }}
				documentIssueAttestationReady={false}
				documentIssueMissingSteps={["Личность не подтверждена"]}
				documentIssueMissingGuidanceId="guidance-1"
				documentIssueSaving={false}
				setDocumentIssueConfirmationId={() => {}}
				confirmDocumentIssue={(bypass) => { confirmedWithBypass = Boolean(bypass); }}
			/>,
		);

		assert.ok(html.includes('data-testid="modal-document-issue-confirmation"'));
		assert.ok(html.includes('data-testid="btn-confirm-issue-primary"'), "Must render primary CTA button");
		assert.equal(
			/<button[^>]*data-testid="btn-confirm-issue-primary"[^>]*\sdisabled(?:=""|\s|>)/.test(html),
			false,
			"Primary CTA must NOT be disabled (Mandate 8e)",
		);
		assert.ok(html.includes("Личность не подтверждена"));

		executeAutonomyDocumentIssueConfirm({
			setIdentityChecked: (v) => { identityChecked = v; },
			setDocumentOpenedAndChecked: (v) => { documentOpened = v; },
			setRecipientSigned: (v) => { recipientSigned = v; },
			setClinicSigned: (v) => { clinicSigned = v; },
			confirmDocumentIssue: (bypass) => { confirmedWithBypass = Boolean(bypass); },
		});

		assert.strictEqual(identityChecked, true, "Must set identityChecked = true");
		assert.strictEqual(documentOpened, true, "Must set documentOpened = true");
		assert.strictEqual(recipientSigned, true, "Must set recipientSigned = true");
		assert.strictEqual(clinicSigned, true, "Must set clinicSigned = true");
		assert.strictEqual(confirmedWithBypass, true, "Must call confirmDocumentIssue(true)");
	});
});
