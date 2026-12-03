import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { DocumentAuditFacts, GeneratedDocument, Patient } from "@dental/shared";
import { DocumentAuditFactsModalContent } from "../tabs/DocumentAuditFactsModal.js";
import { DocumentIssueConfirmationModalContent } from "../tabs/DocumentIssueConfirmationModal.js";
import { PaidContractRequiredFieldsPanel } from "../PaidContractRequiredFieldsPanel.js";

const CARTOON_EMOJI_RE = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

describe("Document Legal Audit and Issue Modals: Runtime Rendering & Compliance", () => {
	const samplePatient: Patient = {
		id: "11111111-1111-4111-8111-111111111111",
		organizationId: "22222222-2222-4222-8222-222222222222",
		fullName: "Волков Дмитрий Сергеевич",
		phone: "+7 999 000 11 22",
		birthDate: "1988-05-12",
		status: "active",
		email: null,
		notes: null,
		gender: "male",
		balanceRub: 0,
		administrativeProfile: null,
		createdAt: "2026-01-10T10:00:00.000Z",
		updatedAt: "2026-01-10T10:00:00.000Z",
	};

	it("1. DocumentAuditFactsModalContent renders cleanly with theme tokens, attestation & 0 emojis", () => {
		const facts: DocumentAuditFacts = {
			documentId: "33333333-3333-4333-8333-333333333333",
			organizationId: "22222222-2222-4222-8222-222222222222",
			patientId: samplePatient.id,
			kind: "treatment_contract",
			status: "issued",
			title: "Договор на оказание платных медицинских услуг",
			createdAt: "2026-05-01T10:00:00.000Z",
			issuedAt: "2026-05-01T10:05:00.000Z",
			generatedAt: "2026-05-01T10:00:00.000Z",
			immutableSnapshotReady: true,
			sourceStatus: "official_workflow",
			sourceAuthority: "Минздрав РФ",
			sourceReference: "Прейскурант услуг",
			voidAttestation: null,
			releaseJournalEntry: null,
			signatureAttestation: {
				mode: "qualified_ukep",
				signedAt: "2026-05-01T10:05:00.000Z",
				recipientFullName: "Волков Дмитрий Сергеевич",
				recipientRole: "patient",
				staffFullName: "Соколова А.А.",
				staffRole: "doctor",
			},
		};

		const html = renderToString(
			React.createElement(DocumentAuditFactsModalContent, {
				documentAuditFacts: facts,
				documentIssueSignatureModeLabels: { qualified_ukep: "УКЭП ГОСТ", paper: "Бумага" },
				documentVoidReasonLabels: { typo: "Опечатка" },
				loadDocumentAuditFacts: () => {},
				setDocumentAuditFacts: () => {},
				openIssuedDocumentHtml: () => {},
				downloadIssuedDocumentHtml: () => {},
				downloadIssuedDocumentPdf: () => {},
			}),
		);

		assert.ok(html.includes('data-testid="modal-document-audit-facts"'), "Audit modal must render via SSR");
		assert.ok(html.includes("Волков Дмитрий Сергеевич"));
		assert.equal(CARTOON_EMOJI_RE.test(html), false, "Audit modal rendered text must contain 0 cartoon emojis");
	});

	it("2. DocumentIssueConfirmationModalContent respects Mandate 8e autonomy (unlocked confirm CTA) and 0 emojis", () => {
		const docRecord: GeneratedDocument = {
			id: "44444444-4444-4444-8444-444444444444",
			organizationId: "22222222-2222-4222-8222-222222222222",
			patientId: samplePatient.id,
			visitId: null,
			kind: "treatment_contract",
			status: "draft",
			title: "Договор № 12",
			totalAmountRub: 15000,
			issuedAt: null,
			createdAt: "2026-05-01T10:00:00.000Z",
			updatedAt: "2026-05-01T10:00:00.000Z",
		};

		const html = renderToString(
			React.createElement(DocumentIssueConfirmationModalContent, {
				documentIssueConfirmation: docRecord,
				patients: [samplePatient],
				documentIssueSignatureMode: "paper_signed",
				setDocumentIssueSignatureMode: () => {},
				normalizedDocumentIssueSignatureMode: () => "paper_signed",
				documentIssueSignatureModeLabels: { paper_signed: "Бумажная подпись", simple_sms_otp: "ПЭП по СМС" },
				documentIssueSignedAt: "2026-05-01",
				setDocumentIssueSignedAt: () => {},
				documentIssueRecipientFullName: samplePatient.fullName,
				setDocumentIssueRecipientFullName: () => {},
				documentIssueRecipientRole: "Пациент",
				setDocumentIssueRecipientRole: () => {},
				documentIssueStaffFullName: "Соколова А.А.",
				setDocumentIssueStaffFullName: () => {},
				documentIssueStaffRole: "Врач",
				setDocumentIssueStaffRole: () => {},
				documentIssueNote: "",
				setDocumentIssueNote: () => {},
				documentIssueIdentityChecked: false,
				setDocumentIssueIdentityChecked: () => {},
				documentIssueDocumentOpenedAndChecked: false,
				setDocumentIssueDocumentOpenedAndChecked: () => {},
				documentIssueRecipientSigned: false,
				setDocumentIssueRecipientSigned: () => {},
				documentIssueClinicSigned: false,
				setDocumentIssueClinicSigned: () => {},
				documentIssueAttestationReady: false,
				documentIssueMissingSteps: [],
				documentIssueMissingGuidanceId: "",
				documentIssueSaving: false,
				setDocumentIssueConfirmationId: () => {},
				confirmDocumentIssue: () => {},
			}),
		);

		assert.ok(html.includes('data-testid="modal-document-issue-confirmation"'), "Issue confirmation modal must render via SSR");
		assert.ok(html.includes('data-testid="btn-confirm-issue-primary"'));
		assert.equal(/data-testid="btn-confirm-issue-primary"[^>]*disabled/.test(html), false, "Primary CTA must NOT be disabled (Mandate 8e)");
		assert.equal(CARTOON_EMOJI_RE.test(html), false, "Issue confirmation modal must contain 0 cartoon emojis");
	});

	it("3. PaidContractRequiredFieldsPanel renders blank contract print action with >= 44px touch target", () => {
		const html = renderToString(
			React.createElement(PaidContractRequiredFieldsPanel, {
				review: {
					readyForPrint: false,
					readyForContract: false,
					requiredCount: 4,
					filledCount: 1,
					missing: ["Паспорт пациента"],
					filled: ["ФИО пациента"],
				},
				fieldsBlockTitle: "Заполнение реквизитов",
				patient: { fullName: samplePatient.fullName },
				doctorName: "Соколова А.А.",
			}),
		);
		assert.ok(html.includes('data-testid="btn-missing-fields-print-blank-contract"'));
		assert.ok(html.includes("min-h-[44px]"));
		assert.equal(CARTOON_EMOJI_RE.test(html), false);
	});
});
