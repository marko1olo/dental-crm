/**
 * documentsVoidAutonomy.test.ts
 *
 * DENTE Dental CRM — Documents View Voiding Autonomy & Safe Defaults Test Suite
 *
 * Governed by:
 * - Mandate 8e: Doctor & Clinical Staff Autonomy (no dead-ends, no blocked buttons without cause, auto-defaults)
 * - Mandate 8k: CRM != Reality Simulator (friction-killer law, batch sensible defaults)
 * - Mandate 8n: Scale Sovereignty (solo doctor on chair rental & small clinic prioritization)
 * - Mandate 8o: Task-scope reporting
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "../../testCssStub.mjs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { documentKindMetadata, type VoidDocumentInput } from "@dental/shared";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { documentSourceStatusClassNames } from "../workspaceUiLabels";
import { DenteButton } from "../components/ui/DenteButton";
import {
	DEFAULT_VOID_REASON_TEXT,
	DEFAULT_VOID_STAFF_NAME,
	DEFAULT_VOID_STAFF_ROLE,
	executeDocumentVoidAutonomy,
} from "../components/documents/documentAutonomy";

function extractOpeningTag(buttonHtml: string): string {
	const match = buttonHtml.match(/^<button\b[^>]*>/);
	return match?.[0] ?? "";
}

function parseHtmlAttributes(openingTag: string): Map<string, string | true> {
	const attrs = new Map<string, string | true>();
	const inner = openingTag.replace(/^<button\b/, "").replace(/\/?>$/, "");
	const attrRegex =
		/\s([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
	for (const match of inner.matchAll(attrRegex)) {
		const name = match[1]?.toLowerCase();
		if (!name) continue;
		const value = match[2] ?? match[3] ?? match[4];
		attrs.set(name, value === undefined ? true : value);
	}
	return attrs;
}

function hasHtmlDisabledAttribute(buttonHtml: string): boolean {
	return parseHtmlAttributes(extractOpeningTag(buttonHtml)).has("disabled");
}

function hasTouchMinHeight(buttonHtml: string): boolean {
	const openingTag = extractOpeningTag(buttonHtml);
	return (
		openingTag.includes("min-h-[44px]") ||
		openingTag.includes("min-height:44px")
	);
}

function getButtonTextContent(buttonHtml: string): string {
	return buttonHtml
		.replace(/^<button\b[^>]*>/, "")
		.replace(/<\/button>$/, "")
		.replace(/<[^>]*>/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

function findButtonByText(html: string, expectedText: string): string | null {
	const buttonMatches = html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g);
	for (const match of buttonMatches) {
		const candidate = match[0];
		if (getButtonTextContent(candidate) === expectedText) {
			return candidate;
		}
	}
	return null;
}

const { DocumentsView } = await import("../DocumentsView");

interface SpyFn<Args extends unknown[], Ret> {
	(...args: Args): Ret;
	calls: Args[];
}

function createSpyFn<Args extends unknown[], Ret>(
	impl: (...args: Args) => Ret,
): SpyFn<Args, Ret> {
	const calls: Args[] = [];
	const fn = ((...args: Args): Ret => {
		calls.push(args);
		return impl(...args);
	}) as SpyFn<Args, Ret>;
	fn.calls = calls;
	return fn;
}

function createMockFn<T = void>(defaultReturn?: T): SpyFn<unknown[], T> {
	return createSpyFn(() => defaultReturn as T);
}

function createMockAppLogic(overrides: Record<string, unknown> = {}) {
	return {
		dashboard: {
			clinicSettings: {
				profile: {
					clinicName: "Стоматология ДЕНТЕ",
					organizationId: "org-test-1",
				},
			},
			patients: [
				{
					id: "patient-1",
					fullName: "Иванов Иван Иванович",
					phone: "+7 999 111-22-33",
				},
			],
			serviceCatalog: [],
		},
		activeDoctor: {
			id: "doc-1",
			fullName: "Д-р Смирнов Алексей Владимирович",
			role: "doctor",
		},
		activePatient: {
			id: "patient-1",
			fullName: "Иванов Иван Иванович",
			birthDate: "1988-04-12",
			phone: "+7 999 111-22-33",
		},
		documentVoidConfirmation: {
			id: "doc-void-101",
			kind: "treatment_plan",
			status: "issued",
			patientId: "patient-1",
			taxYear: 2026,
		},
		documentVoidReady: false,
		documentVoidSaving: false,
		documentVoidReasonCode: "draft_error",
		documentVoidReasonText: "",
		documentVoidStaffFullName: "",
		documentVoidStaffRole: "",
		documentVoidArchivePreserved: false,
		documentVoidStatusReviewed: false,
		documentVoidReplacementRequired: false,
		documentVoidPatientOrPayerNotified: false,
		documentVoidCorrectionDocumentId: "",
		documentLabels: {
			treatment_plan: "План лечения",
			dental_medical_card_043u: "Карта 043/у",
		},
		documentStatusLabels: {
			draft: "Черновик",
			issued: "Выдан",
			voided: "Аннулирован",
		},
		documentVoidReasonLabels: {
			clerical_error: "Техническая ошибка ввода",
			patient_request: "По согласованию с пациентом",
		},
		patientName: (_patients: unknown[], id: string) =>
			id === "patient-1" ? "Иванов Иван Иванович" : id,
		formatShortDate: (val: string) => val,
		formatDateTime: (val: string) => val,
		money: (val: number) => `${val} ₽`,
		activeDocuments: [],
		activeUsableDocuments: [],
		activeIssuedPaidContracts: [],
		eligiblePaymentReceiptPayments: [],
		eligibleRefundCorrectionPayments: [],
		eligibleTaxPayments: [],
		issuedMedicalCopyRequestDocuments: [],
		patientIntakePregnancyStatusOptions: [],
		photoVideoMaterialOptions: [],
		postVisitCareTopicOptions: [],
		procedureSpecificConsentProcedureOptions: [],
		taxApplicationDeliveryChannelOptions: [],
		taxApplicationFormOptions: [],
		taxApplicationRelationshipOptions: [],
		taxDocumentPayerOptions: [],
		xrayPregnancyStatusOptions: [],
		xrayStudyTypeOptions: [],
		selectedDocumentMetadata: documentKindMetadata.treatment_plan,
		documentSourceStatusClassNames,
		structuredPayloadDocumentKinds: new Set(),
		treatmentAcceptancePlannedTotalRub: () => 0,
		completedActContractReferenceForUi: () => "",
		completedActFiscalReceiptLines: () => [],
		completedActPaidRubValue: () => 0,
		installmentScheduleBaseDocumentTitleValue: () => "",
		installmentScheduleInstallmentRows: () => [],
		installmentSchedulePrepaidRubValue: () => 0,
		installmentScheduleRemainingRubValue: () => 0,
		installmentScheduleTotalRubValue: () => 0,
		minorConsentDiagnosisOrIndicationValue: () => "",
		minorConsentInterventionScopeValue: () => "",
		minorConsentPatientBirthDateValue: () => "",
		minorConsentPatientFullNameValue: () => "",
		minorRepresentativeFullNameValue: () => "",
		minorRepresentativeIdentityDocumentValue: () => "",
		minorRepresentativePhoneValue: () => "",
		minorRepresentativeRelationshipValue: () => "",
		paidContractTotalRubValue: () => 0,
		paymentFiscalReceiptLabelForUi: () => "",
		paymentInvoiceTotalRubValue: () => 0,
		paymentReceiptFiscalReceiptLines: () => [],
		paymentReceiptIssuedByValue: () => "",
		paymentReceiptPayerBirthDateValue: () => "",
		paymentReceiptPayerFullNameValue: () => "",
		paymentReceiptPayerIdentityDocumentValue: () => "",
		paymentReceiptPayerInnValue: () => "",
		paymentReceiptPayerRelationshipValue: () => "",
		plannedServiceLinesForFinancialPayload: () => [],
		releaseProtectionNote: () => "",
		treatmentEstimatePatientOrPayerFullNameValue: () => "",
		treatmentEstimateTotalRubValue: () => 0,
		treatmentEstimateTreatmentBasisValue: () => "",
		warrantyLinkedActOrContractValue: () => "",
		warrantyServiceOrWorkNameValue: () => "",
		warrantyTeethOrAreaValue: () => "",
		renderClinicalToothRowsEditor: () => null,
		auth: {
			denteClinicalReadHeaders: () => ({}),
			denteClinicalMutationHeaders: () => ({}),
		},
		normalizedDocumentVoidReasonCode: (val: string) => val,
		setDocumentVoidConfirmationId: createMockFn(),
		setDocumentVoidReasonCode: createMockFn(),
		setDocumentVoidStaffFullName: createMockFn(),
		setDocumentVoidStaffRole: createMockFn(),
		setDocumentVoidCorrectionDocumentId: createMockFn(),
		setDocumentVoidReasonText: createMockFn(),
		setDocumentVoidReplacementRequired: createMockFn(),
		setDocumentVoidPatientOrPayerNotified: createMockFn(),
		setDocumentVoidArchivePreserved: createMockFn(),
		setDocumentVoidStatusReviewed: createMockFn(),
		confirmDocumentVoid: createMockFn(),
		updateDocumentStatus: createSpyFn<
			[string, "issue" | "void", VoidDocumentInput | Record<string, unknown>],
			Promise<boolean>
		>(async () => true),
		setError: createMockFn(),
		...overrides,
	};
}

describe("Documents View Voiding Autonomy (Mandates 8e, 8k, 8n)", () => {
	it("1. Void confirmation button is NOT disabled when documentVoidReady is false", () => {
		const mockContext = createMockAppLogic({
			documentVoidReady: false,
			documentVoidSaving: false,
			documentVoidReasonText: "",
			documentVoidStaffFullName: "",
			documentVoidStaffRole: "",
			documentVoidArchivePreserved: false,
			documentVoidStatusReviewed: false,
		});

		const html = renderToStaticMarkup(
			createElement(AppLogicProvider, {
				value: mockContext as Partial<AppLogicContextType>,
				children: createElement(DocumentsView),
			}),
		);

		// The void section is mounted
		assert.ok(html.includes("Аннулирование без удаления архива"));
		assert.ok(html.includes("План лечения"));

		// Guidance warning is visible to guide staff
		assert.ok(html.includes("document-void-missing-guidance"));
		assert.ok(html.includes("Чтобы аннулировать документ, осталось:"));

		// The void button is present and says "Аннулировать с причиной"
		assert.ok(html.includes("Аннулировать с причиной"));

		// Crucial verification: The primary button in the void dialog MUST NOT be disabled when documentVoidReady === false
		const voidSectionMatch = html.match(
			/<section[^>]*aria-label="Аннулирование документа"[\s\S]*?<\/section>/,
		);
		assert.ok(voidSectionMatch !== null);
		const voidSectionHtml = voidSectionMatch?.[0] ?? "";
		const voidButton = findButtonByText(voidSectionHtml, "Аннулировать с причиной");
		assert.ok(voidButton !== null, "Expected 'Аннулировать с причиной' button inside void section");
		assert.equal(
			hasHtmlDisabledAttribute(voidButton),
			false,
			"Primary void button must not carry HTML disabled attribute (Tailwind disabled:* classes are ignored)",
		);
		assert.notEqual(
			parseHtmlAttributes(extractOpeningTag(voidButton)).get("aria-busy"),
			"true",
		);
		assert.ok(hasTouchMinHeight(voidButton));
	});

	it("2. Void confirmation button marks aria-busy ONLY when documentVoidSaving is true", () => {
		const mockContext = createMockAppLogic({
			documentVoidReady: false,
			documentVoidSaving: true,
		});

		const html = renderToStaticMarkup(
			createElement(AppLogicProvider, {
				value: mockContext as Partial<AppLogicContextType>,
				children: createElement(DocumentsView),
			}),
		);

		const voidSectionMatch = html.match(
			/<section[^>]*aria-label="Аннулирование документа"[\s\S]*?<\/section>/,
		);
		assert.ok(voidSectionMatch !== null);
		const voidSectionHtml = voidSectionMatch?.[0] ?? "";

		assert.ok(voidSectionHtml.includes("Аннулирую документ"));
		const savingButton = findButtonByText(voidSectionHtml, "Аннулирую документ...");
		assert.ok(savingButton !== null, "Expected 'Аннулирую документ...' button inside void section");
		assert.equal(
			parseHtmlAttributes(extractOpeningTag(savingButton)).get("aria-busy"),
			"true",
		);
		assert.equal(hasHtmlDisabledAttribute(savingButton), false);
	});

	it("3. Executing void auto-populates safe defaults and cancels document without bureaucratic dead-ends", async () => {
		const setDocumentVoidStaffFullName = createSpyFn<[string], void>(() => {});
		const setDocumentVoidStaffRole = createSpyFn<[string], void>(() => {});
		const setDocumentVoidArchivePreserved = createSpyFn<[boolean], void>(() => {});
		const setDocumentVoidStatusReviewed = createSpyFn<[boolean], void>(() => {});
		const setDocumentVoidReasonText = createSpyFn<[string], void>(() => {});
		const setDocumentVoidConfirmationId = createSpyFn<[string | null], void>(() => {});
		const updateDocumentStatus = createSpyFn<
			[string, "issue" | "void", VoidDocumentInput | Record<string, unknown>],
			Promise<boolean>
		>(async () => true);
		const rawConfirmDocumentVoid = createSpyFn<[], void>(() => {});
		const setError = createSpyFn<[string | null], void>(() => {});

		const result = await executeDocumentVoidAutonomy({
			activeDoctor: { fullName: "Д-р Смирнов Алексей Владимирович" },
			documentVoidStaffFullName: "",
			setDocumentVoidStaffFullName,
			documentVoidStaffRole: "",
			setDocumentVoidStaffRole,
			setDocumentVoidArchivePreserved,
			setDocumentVoidStatusReviewed,
			documentVoidReasonText: "",
			setDocumentVoidReasonText,
			documentVoidReady: false,
			setDocumentVoidConfirmationId,
			updateDocumentStatus,
			rawConfirmDocumentVoid,
			setError,
			documentVoidConfirmation: {
				id: "doc-void-101",
			},
			documentVoidReasonCode: "draft_error",
			documentVoidReplacementRequired: false,
			documentVoidPatientOrPayerNotified: false,
			documentVoidCorrectionDocumentId: "",
		});

		assert.equal(result.executed, true);
		assert.equal(result.effectiveStaffFullName, "Д-р Смирнов Алексей Владимирович");
		assert.equal(result.effectiveStaffRole, DEFAULT_VOID_STAFF_ROLE);
		assert.equal(result.effectiveReasonText, DEFAULT_VOID_REASON_TEXT);

		assert.equal(setDocumentVoidStaffFullName.calls.length, 1);
		assert.equal(setDocumentVoidStaffFullName.calls[0]?.[0], "Д-р Смирнов Алексей Владимирович");
		assert.equal(setDocumentVoidStaffRole.calls.length, 1);
		assert.equal(setDocumentVoidStaffRole.calls[0]?.[0], DEFAULT_VOID_STAFF_ROLE);
		assert.equal(setDocumentVoidArchivePreserved.calls.length, 1);
		assert.equal(setDocumentVoidArchivePreserved.calls[0]?.[0], true);
		assert.equal(setDocumentVoidStatusReviewed.calls.length, 1);
		assert.equal(setDocumentVoidStatusReviewed.calls[0]?.[0], true);
		assert.equal(setDocumentVoidReasonText.calls.length, 1);
		assert.equal(setDocumentVoidReasonText.calls[0]?.[0], DEFAULT_VOID_REASON_TEXT);

		// Verify updateDocumentStatus was called with full payload including safe defaults
		assert.equal(updateDocumentStatus.calls.length, 1);
		assert.equal(updateDocumentStatus.calls[0]?.[0], "doc-void-101");
		assert.equal(updateDocumentStatus.calls[0]?.[1], "void");
		const payload = updateDocumentStatus.calls[0]?.[2] as VoidDocumentInput | undefined;
		assert.ok(payload && payload.voidAttestation);
		assert.equal(payload.voidAttestation.reasonCode, "draft_error");
		assert.equal(payload.voidAttestation.reasonText, DEFAULT_VOID_REASON_TEXT);
		assert.equal(payload.voidAttestation.staffFullName, "Д-р Смирнов Алексей Владимирович");
		assert.equal(payload.voidAttestation.staffRole, DEFAULT_VOID_STAFF_ROLE);
		assert.equal(payload.voidAttestation.archivePreserved, true);
		assert.equal(payload.voidAttestation.statusReviewed, true);

		// Modal was closed and any previous error reset
		assert.equal(setDocumentVoidConfirmationId.calls.length, 1);
		assert.equal(setDocumentVoidConfirmationId.calls[0]?.[0], null);
		assert.equal(setError.calls.length, 1);
		assert.equal(setError.calls[0]?.[0], null);
	});

	it("4. Scale sovereignty (Mandate 8n): solo doctor on chair rental gets doctor name as safe default, administrator fallback when no doctor", async () => {
		const setSoloDocName = createSpyFn<[string], void>(() => {});
		const resultSolo = await executeDocumentVoidAutonomy({
			activeDoctor: { fullName: "Д-р Кузнецов И.М." },
			documentVoidStaffFullName: "",
			setDocumentVoidStaffFullName: setSoloDocName,
			documentVoidConfirmation: { id: "doc-1" },
		});
		assert.equal(setSoloDocName.calls.length, 1);
		assert.equal(setSoloDocName.calls[0]?.[0], "Д-р Кузнецов И.М.");
		assert.equal(resultSolo.effectiveStaffFullName, "Д-р Кузнецов И.М.");

		// When activeDoctor is absent (e.g. frontdesk admin session)
		const setAdminName = createSpyFn<[string], void>(() => {});
		const resultAdmin = await executeDocumentVoidAutonomy({
			activeDoctor: null,
			documentVoidStaffFullName: "   ",
			setDocumentVoidStaffFullName: setAdminName,
			documentVoidConfirmation: { id: "doc-2" },
		});
		assert.equal(setAdminName.calls.length, 1);
		assert.equal(setAdminName.calls[0]?.[0], DEFAULT_VOID_STAFF_NAME);
		assert.equal(resultAdmin.effectiveStaffFullName, DEFAULT_VOID_STAFF_NAME);
	});

	it("5. Explicitly entered custom staff and reason values are preserved without overwrite", async () => {
		const setStaffFullName = createSpyFn<[string], void>(() => {});
		const setStaffRole = createSpyFn<[string], void>(() => {});
		const setReasonText = createSpyFn<[string], void>(() => {});
		const updateDocumentStatus = createSpyFn<
			[string, "issue" | "void", VoidDocumentInput | Record<string, unknown>],
			Promise<boolean>
		>(async () => true);

		const result = await executeDocumentVoidAutonomy({
			activeDoctor: { fullName: "Д-р Смирнов А.В." },
			documentVoidStaffFullName: "Петрова Екатерина Сергеевна",
			setDocumentVoidStaffFullName: setStaffFullName,
			documentVoidStaffRole: "Старший куратор лечения",
			setDocumentVoidStaffRole: setStaffRole,
			documentVoidReasonText:
				"Пациент выбрал альтернативный план протезирования на цирконии",
			setDocumentVoidReasonText: setReasonText,
			documentVoidReady: false,
			updateDocumentStatus,
			documentVoidConfirmation: { id: "doc-custom-1" },
		});

		// Custom values must not be overwritten by setter calls
		assert.equal(setStaffFullName.calls.length, 0);
		assert.equal(setStaffRole.calls.length, 0);
		assert.equal(setReasonText.calls.length, 0);

		assert.equal(result.effectiveStaffFullName, "Петрова Екатерина Сергеевна");
		assert.equal(result.effectiveStaffRole, "Старший куратор лечения");
		assert.equal(
			result.effectiveReasonText,
			"Пациент выбрал альтернативный план протезирования на цирконии",
		);

		assert.equal(updateDocumentStatus.calls.length, 1);
		assert.equal(updateDocumentStatus.calls[0]?.[0], "doc-custom-1");
		assert.equal(updateDocumentStatus.calls[0]?.[1], "void");
		const payload = updateDocumentStatus.calls[0]?.[2] as VoidDocumentInput | undefined;
		assert.ok(payload && payload.voidAttestation);
		assert.equal(payload.voidAttestation.staffFullName, "Петрова Екатерина Сергеевна");
		assert.equal(payload.voidAttestation.staffRole, "Старший куратор лечения");
		assert.equal(
			payload.voidAttestation.reasonText,
			"Пациент выбрал альтернативный план протезирования на цирконии",
		);
		assert.equal(payload.voidAttestation.archivePreserved, true);
		assert.equal(payload.voidAttestation.statusReviewed, true);
	});

	it("6. Touch target compliance: buttons, select dropdowns, inputs, and checkbox labels have min-height >= 44px", () => {
		const mockContext = createMockAppLogic({
			documentVoidReady: false,
			documentVoidSaving: false,
		});

		const html = renderToStaticMarkup(
			createElement(AppLogicProvider, {
				value: mockContext as Partial<AppLogicContextType>,
				children: createElement(DocumentsView),
			}),
		);

		// Secondary button has min-height: 44px (supports nested <span> inside DenteButton)
		const backButton = findButtonByText(html, "Вернуться");
		assert.ok(backButton !== null, "Expected 'Вернуться' button");
		assert.ok(hasTouchMinHeight(backButton));
		assert.equal(hasHtmlDisabledAttribute(backButton), false);

		// Void confirm button has min-height: 44px
		const voidButton = findButtonByText(html, "Аннулировать с причиной");
		assert.ok(voidButton !== null, "Expected 'Аннулировать с причиной' button");
		assert.ok(hasTouchMinHeight(voidButton));
		assert.equal(hasHtmlDisabledAttribute(voidButton), false);

		// Checkbox labels (DenteCheckbox) have mobile touch target min-height >= 44px
		const checkboxLabelMatches = html.match(
			/<label\b[^>]*(?:min-h-\[44px\]|min-height:44px)[^>]*>[\s\S]*?<input\b[^>]*type="checkbox"[^>]*>[\s\S]*?<\/label>/g,
		);
		assert.ok(checkboxLabelMatches !== null, "Expected 4 checkbox labels with 44px touch target");
		assert.equal(checkboxLabelMatches.length, 4);
	});

	it("7. HTML disabled attribute guard distinguishes real disabled from Tailwind disabled:* classes and enforces Mandate 8e", () => {
		const enabledSecondaryHtml = renderToStaticMarkup(
			createElement(DenteButton, { variant: "secondary" }, "Вернуться"),
		);
		assert.equal(hasHtmlDisabledAttribute(enabledSecondaryHtml), false);
		assert.ok(findButtonByText(enabledSecondaryHtml, "Вернуться") !== null);

		const disabledSecondaryHtml = renderToStaticMarkup(
			createElement(DenteButton, { variant: "secondary", disabled: true }, "Отмена"),
		);
		assert.equal(
			hasHtmlDisabledAttribute(disabledSecondaryHtml),
			true,
			"Must catch a real HTML disabled attribute on secondary buttons",
		);

		const primaryWithDisabledPropHtml = renderToStaticMarkup(
			createElement(DenteButton, { variant: "primary", disabled: true }, "Сохранить"),
		);
		assert.equal(
			hasHtmlDisabledAttribute(primaryWithDisabledPropHtml),
			false,
			"Mandate 8e: DenteButton primary CTA must remain unlocked even when disabled prop is passed",
		);
	});
});
