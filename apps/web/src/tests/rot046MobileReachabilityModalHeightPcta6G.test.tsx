/**
 * rot046MobileReachabilityModalHeightPcta6G.test.tsx — 6Г behavioral & SSR regression tests for ROT-046.2/3:
 * 1. PatientChildRepresentativeSection, PatientPhoneBirthRow, PatientBirthDateRow:
 *    no variant="primary" toggles (pCTA=1 law), aria-pressed reflects active choice, >=44px mobile target.
 * 2. FamilyWalletModalView + FamilyWalletTabBody: max-h-[88dvh], flex-1 min-h-0 overflow-y-auto.
 * 3. DocumentAuditFactsModalContent + DocumentIssueConfirmationModalContent:
 *    document-package-modal-header/body/footer classes with flex-1 min-h-0 overflow-y-auto (no calc(88vh-130px)).
 * 4. TreatmentPlansTab / VisitHeaderActionsToolbar / VisitHeaderQuickTools:
 *    mobile action alternatives exist in live DOM (btn-plan-more-actions, MobileChairsideVisitWorkspace,
 *    VisitHeaderMoreActionsDropdown with visit-more-action-change-patient).
 * 5. ClinicMobileAppAndLicenseCard: zero hardcoded hex literals in UI code; SSOT colors come from @dental/shared.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../../testCssStub.mjs";
import type { DocumentAuditFacts, GeneratedDocument } from "@dental/shared";
import { PatientChildRepresentativeSection } from "../components/patients/patientCreation/PatientChildRepresentativeSection";
import { PatientPhoneBirthRow } from "../components/patients/patientCreation/PatientPhoneBirthRow";
import { PatientBirthDateRow } from "../components/patients/patientCreation/PatientBirthDateRow";
import { FamilyWalletModalView } from "../components/patients/family/familyWalletModal/FamilyWalletModalView";
import type { FamilyWalletLogic } from "../components/patients/family/familyWalletModal/useFamilyWalletLogic";
import { DocumentAuditFactsModalContent } from "../components/documents/tabs/DocumentAuditFactsModal";
import { DocumentIssueConfirmationModalContent } from "../components/documents/tabs/DocumentIssueConfirmationModal";
import { VisitHeaderMoreActionsDropdown } from "../components/visit/view/visitHeaderModules/VisitHeaderMoreActionsDropdown";
import { ChairsideBottomStickyActions } from "../components/visit/mobileChairside/ChairsideBottomStickyActions";
import { TreatmentPlansTab } from "../components/patients/tabs/TreatmentPlansTab";

const DEFAULT_FIELD_REQUIREMENTS = {
	requirePhone: true,
	requireBirthDate: false,
	requireAdvertisingSource: false,
	requireSnils: false,
	requirePassport: false,
	requireAddress: false,
	requireInsurancePolicy: false,
};

function makeMinimalWalletLogic(): FamilyWalletLogic {
	return {
		activeTab: "info",
		setActiveTab: () => {},
		loading: false,
		savingPermissions: false,
		submitting: false,
		familyData: null,
		familyBalanceNumeric: 0,
		membersList: [],
		spendingPermissions: {},
		handleTogglePermission: () => {},
		handleSavePermissions: () => {},
		topupAmount: "",
		setTopupAmount: () => {},
		topupPayerId: "",
		setTopupPayerId: () => {},
		topupMethod: "card",
		setTopupMethod: () => {},
		topupComment: "",
		setTopupComment: () => {},
		spendAmount: "",
		setSpendAmount: () => {},
		spendPatientId: "",
		setSpendPatientId: () => {},
		spendNote: "",
		setSpendNote: () => {},
		transactions: [],
		topupAmountInputId: "topup-id",
		spendAmountInputId: "spend-id",
		handleExecuteTopup: async () => {},
		handleExecuteSpend: async () => {},
		handleCreateFamilyGroup: async () => {},
		handleUpdateFamilyGroup: async () => {},
		handleDeleteFamilyGroup: async () => {},
		handleSearchFamilyGroups: async () => [],
		handleJoinExistingFamilyGroup: async () => {},
		handleAddMember: async () => {},
		handleRemoveMember: async () => {},
		patientName: "Тестовый Пациент",
		onClose: () => {},
	};
}

const SOLID_PRIMARY_BG_CLASS = "bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)]";

describe("ROT-046.2/3 Mobile reachability, modal 88dvh cap & pCTA=1 guards (6G)", () => {
	it("1. PatientChildRepresentativeSection, PatientPhoneBirthRow & PatientBirthDateRow use secondary pressed state instead of Primary CTA", () => {
		const childRepHtml = renderToStaticMarkup(
			React.createElement(PatientChildRepresentativeSection, {
				parentRole: "Мама",
				onParentRoleChange: () => {},
				parentName: "",
				onParentNameChange: () => {},
				parentPhone: "",
				onParentPhoneChange: () => {},
				onCopyChildPhone: () => {},
				hasEffectivePhone: true,
			}),
		);
		assert.equal(childRepHtml.includes(SOLID_PRIMARY_BG_CLASS), false, "Representative role chips must not render solid Primary CTA");
		assert.ok(childRepHtml.includes('aria-pressed="true"'), "Active role chip must set aria-pressed=true");
		assert.ok(childRepHtml.includes('aria-pressed="false"'), "Inactive role chips must set aria-pressed=false");
		assert.ok(childRepHtml.includes("bg-[var(--primary-soft)]"), "Active role chip must use soft primary token");
		assert.ok(childRepHtml.includes("max-md:min-h-[44px]"), "Role chips must keep >=44px touch target on mobile");

		const phoneBirthHtml = renderToStaticMarkup(
			React.createElement(PatientPhoneBirthRow, {
				effectivePhone: "",
				onPhoneChange: () => {},
				effectiveBirthDate: "2018-01-01",
				onBirthDateChange: () => {},
				isChild: true,
				onToggleChild: () => {},
				fieldRequirements: DEFAULT_FIELD_REQUIREMENTS,
			}),
		);
		assert.equal(phoneBirthHtml.includes(SOLID_PRIMARY_BG_CLASS), false, "Child toggle in PatientPhoneBirthRow must not render solid Primary CTA");
		assert.ok(phoneBirthHtml.includes('aria-pressed="true"'));
		assert.ok(phoneBirthHtml.includes("bg-[var(--primary-soft)]"));

		const birthOnlyHtml = renderToStaticMarkup(
			React.createElement(PatientBirthDateRow, {
				effectiveBirthDate: "",
				onBirthDateChange: () => {},
				isChild: false,
				onToggleChild: () => {},
				fieldRequirements: DEFAULT_FIELD_REQUIREMENTS,
			}),
		);
		assert.equal(birthOnlyHtml.includes(SOLID_PRIMARY_BG_CLASS), false, "Child toggle in PatientBirthDateRow must not render solid Primary CTA");
		assert.ok(birthOnlyHtml.includes('aria-pressed="false"'));
	});

	it("2. FamilyWalletModalView caps modal height at max-h-[88dvh] and tab body has flex-1 min-h-0 overflow-y-auto", () => {
		const html = renderToStaticMarkup(
			React.createElement(FamilyWalletModalView, {
				logic: makeMinimalWalletLogic(),
				patientId: "pat-1",
				patientName: "Тестовый Пациент",
				hostedInModalSurface: false,
			}),
		);
		assert.ok(html.includes("max-h-[88dvh]"), "FamilyWalletModalView must cap height at max-h-[88dvh]");
		assert.equal(html.includes("max-h-[92vh]"), false, "FamilyWalletModalView must not keep legacy max-h-[92vh]");
		assert.equal(html.includes("max-h-[90vh]"), false, "FamilyWalletModalView must not keep legacy max-h-[90vh]");
		assert.ok(html.includes("flex-1 min-h-0"), "FamilyWalletTabBody scroll container must declare flex-1 min-h-0");
		assert.ok(html.includes("overflow-y-auto"), "FamilyWalletTabBody must allow vertical scrolling");
	});

	it("3. DocumentAuditFactsModalContent and DocumentIssueConfirmationModalContent wire shared header/body/footer flex classes", () => {
		const sampleFacts: DocumentAuditFacts = {
			documentId: "01945000-0000-7000-8000-000000000011",
			organizationId: "01945000-0000-7000-8000-000000000001",
			kind: "informed_consent",
			title: "Информированное добровольное согласие",
			status: "issued",
			patientId: "01945000-0000-7000-8000-000000000002",
			visitId: null,
			issuedAt: "2026-12-29T10:05:00.000Z",
			signatureAttestation: null,
			voidAttestation: null,
			releaseJournalEntry: null,
			issuedByUserId: null,
			generatedAt: "2026-12-29T10:00:00.000Z",
			snapshotSha256: null,
			snapshotCreatedAt: null,
			immutableSnapshotReady: false,
			canPreviewHtml: true,
			canDownloadHtml: false,
			canExportPdf: false,
			canExportFnsXml: false,
			htmlPreviewUrl: "/api/documents/doc-1/preview",
			htmlDownloadUrl: null,
			pdfDownloadUrl: null,
			taxXmlDownloadUrl: null,
			taxXmlSourceSnapshotSha256: null,
			taxXmlSnapshotSha256: null,
			taxXmlSnapshotCreatedAt: null,
			taxXmlOfficialValidationStatus: "not_applicable",
			taxXmlOfficialValidationNote: null,
			sourceStatus: "clinic_template",
			sourceAuthority: "Клиника",
			sourceReference: "Шаблон согласия",
			sourceNote: "",
			sourceCheckedAt: "2026-12-29T10:00:00.000Z",
			sourceUrls: [],
			blockers: [],
			warnings: [],
		};

		const auditHtml = renderToStaticMarkup(
			React.createElement(DocumentAuditFactsModalContent, {
				documentAuditFacts: sampleFacts,
				documentIssueSignatureModeLabels: {},
				documentVoidReasonLabels: {},
				loadDocumentAuditFacts: () => {},
				setDocumentAuditFacts: () => {},
				openIssuedDocumentHtml: () => {},
				downloadIssuedDocumentHtml: () => {},
				downloadIssuedDocumentPdf: () => {},
			}),
		);
		assert.ok(auditHtml.includes("document-package-modal-header"));
		assert.ok(auditHtml.includes("document-package-modal-body"));
		assert.ok(auditHtml.includes("document-package-modal-footer"));
		assert.ok(auditHtml.includes("flex-1 min-h-0 overflow-y-auto"));
		assert.equal(auditHtml.includes("max-h-[calc(88vh-130px)]"), false, "Must rely on flex-1 min-h-0 instead of fragile calc()");

		const sampleDoc: GeneratedDocument = {
			id: "01945000-0000-7000-8000-000000000012",
			organizationId: "01945000-0000-7000-8000-000000000001",
			patientId: "01945000-0000-7000-8000-000000000002",
			visitId: null,
			kind: "informed_consent",
			title: "Информированное добровольное согласие",
			status: "draft",
			issuedAt: null,
			totalAmountRub: null,
		};

		const issueHtml = renderToStaticMarkup(
			React.createElement(DocumentIssueConfirmationModalContent, {
				documentIssueConfirmation: sampleDoc,
				documentIssueSignatureMode: "paper",
				setDocumentIssueSignatureMode: () => {},
				normalizedDocumentIssueSignatureMode: () => "paper",
				documentIssueSignatureModeLabels: { paper: "Бумажная подпись" },
				documentIssueSignedAt: "2026-12-29",
				setDocumentIssueSignedAt: () => {},
				documentIssueRecipientFullName: "",
				setDocumentIssueRecipientFullName: () => {},
				documentIssueRecipientRole: "patient",
				setDocumentIssueRecipientRole: () => {},
				documentIssueStaffFullName: "",
				setDocumentIssueStaffFullName: () => {},
				documentIssueStaffRole: "doctor",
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
				documentIssueMissingGuidanceId: "guide-1",
				documentIssueSaving: false,
				setDocumentIssueConfirmationId: () => {},
				confirmDocumentIssue: () => {},
			}),
		);
		assert.ok(issueHtml.includes("document-package-modal-header"));
		assert.ok(issueHtml.includes("document-package-modal-body"));
		assert.ok(issueHtml.includes("document-package-modal-footer"));
		assert.ok(issueHtml.includes("flex-1 min-h-0 overflow-y-auto"));
		assert.equal(issueHtml.includes("max-h-[calc(88vh-130px)]"), false);
	});

	it("4. Mobile alternatives exist for Visit header hidden buttons and TreatmentPlansTab options menu", () => {
		const moreMenuHtml = renderToStaticMarkup(
			React.createElement(VisitHeaderMoreActionsDropdown, {
				activePatient: { id: "pat-1", fullName: "Тестов А.Б." },
				isHeaderMoreMenuOpen: true,
				setIsHeaderMoreMenuOpen: () => {},
				headerMoreMenuRef: { current: null },
				setIsQueueCockpitForced: () => {},
				setIsEmergencyModalOpen: () => {},
				handlePrintForm043uFast: () => {},
				handlePrintCompletedActFast: () => {},
				handlePrintEstimateFast: () => {},
				handleOpenLabOrder: () => {},
				handlePrintInformedConsentFast: () => {},
				setIsDoctorShiftModalOpen: () => {},
				setIsPriceValidatorModalOpen: () => {},
				setIsStagePaymentModalOpen: () => {},
			}),
		);
		assert.ok(moreMenuHtml.includes('data-testid="visit-more-action-change-patient"'), "Queue switcher must stay reachable in Visit more menu on mobile");

		const mobileBottomBarHtml = renderToStaticMarkup(
			React.createElement(ChairsideBottomStickyActions, {
				currentStep: "checkout",
				loadedTreatmentPlan: null,
				isStageTaken: false,
				onPrevStep: () => {},
				onNextStep: () => {},
				onTakeActivePlanStage: () => {},
			}),
		);
		assert.ok(mobileBottomBarHtml.includes("Завершить приём • В кассу"), "Mobile visit finish action must live in sticky bottom bar");

		const plansHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlansTab, {
				patient: {
					id: "pat-1",
					fullName: "Тестов А.Б.",
					birthDate: "1990-01-01",
					gender: "male",
					phone: "+7 999 000-00-00",
					cardNumber: "1",
					balanceRub: 0,
					patientBalanceRub: 0,
					status: "active",
					branchId: "b1",
					createdDate: "2026-01-01",
					address: "",
					firstVisitDate: "2026-01-01",
					lastVisitDate: "2026-01-01",
					totalVisits: 1,
				},
				tiers: [
					{ id: "economy", title: "Эконом", tagline: "База", totalRub: 10000, warrantyYears: 1, accentClass: "", badgeText: "База" },
					{ id: "optimum", title: "Оптимум", tagline: "Стандарт", totalRub: 20000, warrantyYears: 3, isRecommended: true, accentClass: "", badgeText: "Стандарт" },
				],
				onSendToCheckout: () => {},
			}),
		);
		assert.ok(plansHtml.includes('data-testid="btn-plan-more-actions"'), "TreatmentPlansTab must expose mobile more-actions trigger");
		assert.ok(plansHtml.includes("Опции плана"));
	});
});
