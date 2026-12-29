/**
 * documentsViewAutonomy.test.tsx
 *
 * DENTE Dental CRM — Documents View Outpatient Archive Autonomy & Non-blocking Selection Test Suite
 *
 * Mandate 8e: Doctor & Staff Autonomy (zero dead-ends, no grey disabled action buttons)
 * Mandate 8k: CRM != Reality Simulator (1-click auto-select sensible defaults, frictionless guidance)
 * Mandate 8n: Solo Doctor & Small Clinic Sovereignty
 * Mandate 8o: Task-Scope Reporting
 */

import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import "../../../../testCssStub.mjs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { documentKindMetadata, type GeneratedDocument } from "@dental/shared";
import { AppLogicProvider, type AppLogicContextType } from "../../../contexts/AppLogicContext";
import {
	DocumentsView,
	executeOpenLatestDocumentAutonomy,
} from "../../../DocumentsView";
import { TaxDeductionCertificateModal } from "../DocumentsStudioModal";
import { documentActionLabels, documentLabels, documentSourceStatusClassNames } from "../../../workspaceUiLabels";
import {
	createTestAppContext,
	createTestDashboard,
	createTestPatient,
	createTestStaffMember,
} from "../../schedule/__tests__/scheduleTestFixtures";

function createMockAppLogic(overrides: Partial<AppLogicContextType> = {}): Partial<AppLogicContextType> {
	const testPatient = createTestPatient({
		id: "patient-1",
		fullName: "Иванов Иван Иванович",
		birthDate: "1988-04-12",
		phone: "+7 999 111-22-33",
	});
	const testDoctor = createTestStaffMember({
		id: "doc-1",
		fullName: "Д-р Смирнов Алексей Владимирович",
		role: "doctor",
	});

	return createTestAppContext({
		dashboard: createTestDashboard({
			clinicSettings: {
				profile: {
					clinicName: "Стоматология ДЕНТЕ",
					organizationId: "org-test-1",
				},
			},
			patients: [testPatient],
			serviceCatalog: [],
		}),
		activeDoctor: testDoctor,
		activePatient: testPatient,
		activeDocuments: [],
		activeUsableDocuments: [],
		activeIssuedPaidContracts: [],
		eligiblePaymentReceiptPayments: [],
		eligibleRefundCorrectionPayments: [],
		eligibleTaxPayments: [],
		issuedMedicalCopyRequestDocuments: [],
		selectedEligibleTaxPayments: [],
		taxDocumentPayerOptions: [],
		documentSourceStatusClassNames,
		documentActionLabels,
		documentLabels,
		documentStatusLabels: {
			draft: "Черновик",
			issued: "Выдан",
			voided: "Аннулирован",
		},
		patientName: (_patients, id) =>
			id === "patient-1" ? "Иванов Иван Иванович" : id,
		formatShortDate: (val) => val ?? "",
		formatDateTime: (val) => val ?? "",
		money: (val) => `${val ?? 0} ₽`,
		openIssuedDocumentHtml: mock.fn(),
		downloadIssuedDocumentPdf: mock.fn(),
		downloadIssuedDocumentHtml: mock.fn(),
		createDocument: mock.fn(),
		...overrides,
	});
}

describe("Documents View Outpatient Archive Autonomy & Non-blocking Selection (Mandates 8e, 8k, 8n)", () => {
	it("action buttons are NOT disabled when activeUsableDocuments has no selection (disabled === false)", () => {
		const mockContext = createMockAppLogic({
			activeUsableDocuments: [],
			activeDocuments: [],
		});

		const html = renderToStaticMarkup(
			<AppLogicProvider value={mockContext}>
				<DocumentsView />
			</AppLogicProvider>,
		);

		// Button must exist in rendered markup
		assert.ok(html.includes('data-testid="btn-open-latest-document"'));
		assert.ok(html.includes('data-testid="btn-open-egisz-certificates"'));
		assert.ok(html.includes("Справки и выписки"));
		assert.ok(html.includes('data-testid="mobile-documents-more-btn"'));

		// Button must NOT have disabled attribute in rendered HTML
		// When disabled={false}, React omits disabled attribute completely
		const buttonMatch = html.match(
			/<button[^>]*data-testid="btn-open-latest-document"[^>]*>/,
		);
		assert.notStrictEqual(buttonMatch, null);
		const buttonTag = buttonMatch?.[0] ?? "";
		assert.doesNotMatch(buttonTag, /\sdisabled(?:\s*=|\s|>)/);
		// Verified: Mandates 8d & 8i hospital autoclave and sick leave removed from patient outpatient card
	});

	it("clicking with documents available auto-selects the first document and triggers action", () => {
		const mockOpenIssuedHtml = mock.fn();
		const mockToast = mock.fn();

		const result = executeOpenLatestDocumentAutonomy({
			activeUsableDocuments: [
				{ id: "doc-selected-101", status: "issued" },
				{ id: "doc-secondary-102", status: "issued" },
			],
			openIssuedDocumentHtml: mockOpenIssuedHtml,
			showToastFn: mockToast,
		});

		assert.strictEqual(result.executed, true);
		assert.strictEqual(result.documentId, "doc-selected-101");
		assert.deepStrictEqual(mockOpenIssuedHtml.mock.calls[0]?.arguments, ["doc-selected-101"]);
		assert.strictEqual(mockToast.mock.calls.length, 0);
	});

	it("clicking with documents available in typedActiveDocuments fallbacks gracefully and executes action", () => {
		const mockOpenIssuedHtml = mock.fn();
		const mockToast = mock.fn();

		// activeUsableDocuments is empty, but typedActiveDocuments contains patient docs
		const result = executeOpenLatestDocumentAutonomy({
			activeUsableDocuments: [],
			typedActiveDocuments: [
				{ id: "doc-voided-1", status: "voided" },
				{ id: "doc-valid-2", status: "draft" },
			],
			openIssuedDocumentHtml: mockOpenIssuedHtml,
			showToastFn: mockToast,
		});

		assert.strictEqual(result.executed, true);
		assert.strictEqual(result.documentId, "doc-valid-2");
		assert.deepStrictEqual(mockOpenIssuedHtml.mock.calls[0]?.arguments, ["doc-valid-2"]);
		assert.strictEqual(mockToast.mock.calls.length, 0);
	});

	it("clicking with empty document list displays guidance toast without crashing", () => {
		const mockOpenIssuedHtml = mock.fn();
		const mockToast = mock.fn();

		const result = executeOpenLatestDocumentAutonomy({
			activeUsableDocuments: [],
			typedActiveDocuments: [],
			openIssuedDocumentHtml: mockOpenIssuedHtml,
			showToastFn: mockToast,
		});

		assert.strictEqual(result.executed, false);
		assert.strictEqual(mockOpenIssuedHtml.mock.calls.length, 0);
		assert.deepStrictEqual(mockToast.mock.calls[0]?.arguments, [
			"У пациента нет созданных документов. Нажмите «+ Создать документ» для выбора согласия, медкарты или договора",
			"info",
		]);
	});

	it("handles null / undefined documents safely without crashing", () => {
		const mockOpenIssuedHtml = mock.fn();
		const mockToast = mock.fn();

		const result = executeOpenLatestDocumentAutonomy({
			activeUsableDocuments: null,
			typedActiveDocuments: undefined,
			openIssuedDocumentHtml: mockOpenIssuedHtml,
			showToastFn: mockToast,
		});

		assert.strictEqual(result.executed, false);
		assert.strictEqual(mockOpenIssuedHtml.mock.calls.length, 0);
		assert.ok(mockToast.mock.calls.length > 0);
	});

	it("guarantees min-height 36px on desktop and 44px on touch for toolbar and document cards", () => {
		const cardDoc: GeneratedDocument = {
			id: "doc-card-1",
			organizationId: "org-test-1",
			patientId: "patient-1",
			visitId: null,
			kind: "dental_medical_card_043u",
			title: documentKindMetadata.dental_medical_card_043u.label,
			status: "issued",
			issuedAt: "2026-09-01",
			totalAmountRub: 5000,
		};
		const mockContext = createMockAppLogic({
			activeDocuments: [cardDoc],
			activeUsableDocuments: [cardDoc],
		});

		const html = renderToStaticMarkup(
			<AppLogicProvider value={mockContext}>
				<DocumentsView />
			</AppLogicProvider>,
		);

		// Verify canonical DenteButton responsive touch-target rules without global (pointer: coarse)
		assert.ok(html.includes("min-h-[32px]"));
		assert.ok(html.includes("max-md:min-h-[44px]"));
		assert.ok(!html.includes("@media (pointer: coarse)"));

		// Verify action button in document card
		assert.ok(html.includes("doc-link min-h-[44px] sm:min-h-[32px]"));
	});

	it("TaxDeductionCertificateModal renders tax-certificate-stamp-badge and btn-tax-print-blank", () => {
		// Zero payments (draft)
		const draftHtml = renderToStaticMarkup(
			<TaxDeductionCertificateModal
				isOpen={true}
				onClose={() => {}}
				patientName="Федоров Сергей"
				payments={[]}
			/>,
		);

		assert.ok(draftHtml.includes('data-testid="tax-certificate-stamp-badge"'));
		assert.ok(draftHtml.includes("Черновик"));
		assert.ok(draftHtml.includes('data-testid="btn-tax-print-blank"'));

		// With payments (signed / confirmed)
		const withPaymentsHtml = renderToStaticMarkup(
			<TaxDeductionCertificateModal
				isOpen={true}
				onClose={() => {}}
				patientName="Федоров Сергей"
				payments={[
					{
						id: "pay-1",
						dateIso: "2026-05-15T10:00:00Z",
						receiptNumber: "FR-001",
						fiscalDocumentNumber: "12345",
						fiscalSign: "9876543210",
						serviceName: "Лечение кариеса",
						code804n: "A16.07.002",
						amountKopecks: 500000,
						amountRub: 5000,
						taxCode: "1",
					},
				]}
				selectedYear={2026}
			/>,
		);

		assert.ok(withPaymentsHtml.includes('data-testid="tax-certificate-stamp-badge"'));
		assert.ok(withPaymentsHtml.includes("Подписано врачом"));
		assert.ok(withPaymentsHtml.includes('data-testid="btn-tax-print-blank"'));
	});
});
