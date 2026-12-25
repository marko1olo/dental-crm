import type { Dashboard, Patient, Payment } from "@dental/shared";
import { useCallback } from "react";
import { money as formatMoney } from "../../AppHelpers";
import { useAppLogicContext } from "../../contexts/AppLogicContext";
import { motionSafeScrollIntoView } from "../../motionPreference";
import { isPlainRecord } from "../../utils/typeGuards.js";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler.js";
import {
	type FinanceViewComponentProps, type PendingCheckout, type TreatmentPlanItem,
	type TreatmentPlanScenario, EMPTY_CLINICAL_RULE_SUMMARY, noLabels,
} from "./types.js";
import { useFinanceModalsNavigation } from "./hooks/useFinanceModalsNavigation.js";
import { useFinanceCashShift } from "./hooks/useFinanceCashShift.js";
import { useFinanceTransactionsData } from "./hooks/useFinanceTransactionsData.js";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { useClinicDomainInvalidation } from "../../lib/query/index.js";
import {
	clearScopedPendingCheckout,
	useFinancePendingCheckoutAndPayment,
} from "./hooks/useFinancePendingCheckoutAndPayment.js";

export interface PendingInvoiceSummary {
	readonly id: string;
	readonly patientId: string;
	readonly patientName?: string | undefined;
	readonly visitId?: string | null | undefined;
	readonly invoiceNumber?: string | undefined;
	readonly number?: string | undefined;
	readonly totalAmountRub: number;
}

function isPendingInvoiceSummary(value: unknown): value is PendingInvoiceSummary {
	if (!isPlainRecord(value)) return false;
	if (typeof value.id !== "string" || value.id.length === 0) return false;
	if (typeof value.patientId !== "string" || value.patientId.length === 0) return false;
	if (typeof value.totalAmountRub !== "number" || !Number.isFinite(value.totalAmountRub)) return false;
	if (value.patientName !== undefined && typeof value.patientName !== "string") return false;
	if (value.visitId !== undefined && value.visitId !== null && typeof value.visitId !== "string") return false;
	if (value.invoiceNumber !== undefined && typeof value.invoiceNumber !== "string") return false;
	if (value.number !== undefined && typeof value.number !== "string") return false;
	return true;
}

export function parsePendingInvoicesPayload(raw: unknown): PendingInvoiceSummary[] {
	const unwrapped = unwrapApiEnvelope(raw);
	const candidates: unknown = Array.isArray(unwrapped)
		? unwrapped
		: isPlainRecord(unwrapped) && Array.isArray(unwrapped.invoices)
			? unwrapped.invoices
			: isPlainRecord(raw) && Array.isArray(raw.invoices)
				? raw.invoices
				: [];
	if (!Array.isArray(candidates)) return [];
	return candidates.filter(isPendingInvoiceSummary);
}

export function clearPendingCheckoutStorage(
	setPendingCheckout: (value: PendingCheckout | null) => void,
	setLocalPaymentAmount: (value: string) => void,
	orgId?: string | null,
) {
	clearScopedPendingCheckout(orgId);
	setPendingCheckout(null);
	setLocalPaymentAmount("");
}

export function resolveEffectiveBillingSummary({ pendingCheckout, billingSummary }: { pendingCheckout?: PendingCheckout | null | undefined; billingSummary?: Partial<NonNullable<Dashboard["billingSummary"]>> | null | undefined }): Dashboard["billingSummary"] | null {
	if (pendingCheckout?.totalDueRub && pendingCheckout.totalDueRub > 0) {
		return {
			totalDueRub: pendingCheckout.totalDueRub,
			totalPlannedRub: pendingCheckout.totalDueRub + (billingSummary?.totalPaidRub ?? 0),
			totalPaidRub: billingSummary?.totalPaidRub ?? 0,
			totalDiscountRub: billingSummary?.totalDiscountRub ?? 0,
			draftDocumentAmountRub: billingSummary?.draftDocumentAmountRub ?? 0,
			insuranceCoverageRub: billingSummary?.insuranceCoverageRub ?? 0,
			taxDeductionEligibleRub: billingSummary?.taxDeductionEligibleRub || pendingCheckout.totalDueRub,
			openTreatmentItems: (pendingCheckout.services || []).length || 1,
			unpaidDocuments: 1,
		};
	}
	if (!billingSummary) return null;
	return {
		totalDueRub: billingSummary.totalDueRub ?? 0,
		totalPaidRub: billingSummary.totalPaidRub ?? 0,
		totalPlannedRub: billingSummary.totalPlannedRub ?? 0,
		totalDiscountRub: billingSummary.totalDiscountRub ?? 0,
		draftDocumentAmountRub: billingSummary.draftDocumentAmountRub ?? 0,
		insuranceCoverageRub: billingSummary.insuranceCoverageRub ?? 0,
		taxDeductionEligibleRub: billingSummary.taxDeductionEligibleRub ?? 0,
		openTreatmentItems: billingSummary.openTreatmentItems ?? 0,
		unpaidDocuments: billingSummary.unpaidDocuments ?? 0,
	};
}

export function resolveEffectivePatient({ pendingCheckout, dashboard, documentPatient, activePatient, selectedPatientId, organizationId }: { pendingCheckout?: PendingCheckout | null | undefined; dashboard?: Dashboard | null | undefined; documentPatient?: Partial<Patient> | { id: string; fullName: string; [key: string]: unknown } | null | undefined; activePatient?: Partial<Patient> | { id: string; fullName: string; [key: string]: unknown } | null | undefined; selectedPatientId?: string | null | undefined; organizationId?: string | null | undefined }): Patient | null {
	if (pendingCheckout?.patientId) {
		const found = dashboard?.patients?.find((p) => p.id === pendingCheckout.patientId);
		if (found) return found;
		if (documentPatient?.id === pendingCheckout.patientId) return documentPatient as Patient;
		const resolvedOrganizationId =
			(typeof organizationId === "string" && organizationId.trim()) ||
			dashboard?.clinicSettings?.profile?.organizationId?.trim() ||
			"";
		const nowIso = new Date().toISOString();
		const fallbackPatient: Patient = {
			id: pendingCheckout.patientId,
			organizationId: resolvedOrganizationId,
			status: "active",
			fullName: pendingCheckout.patientName?.trim() || "",
			birthDate: null,
			gender: null,
			phone: pendingCheckout.patientPhone || null,
			email: null,
			notes: null,
			administrativeProfile: null,
			balanceRub: 0,
			balanceKopecks: 0,
			createdAt: nowIso,
			updatedAt: nowIso,
		};
		return fallbackPatient;
	}
	if (documentPatient) return documentPatient as Patient;
	if (activePatient) return activePatient as Patient;
	if (selectedPatientId && dashboard?.patients) {
		const found = dashboard.patients.find((p) => p.id === selectedPatientId);
		if (found) return found;
	}
	return dashboard?.patients?.[0] ?? null;
}

/**
 * useFinanceView — Тонкий фасад экрана финансов клиники (Мандат 8b: лимит строк <=300).
 */
export function useFinanceView(rawProps?: FinanceViewComponentProps) {
	const logicContext = useAppLogicContext();
	const props = { ...logicContext, ...rawProps } as ReturnType<typeof useAppLogicContext> & FinanceViewComponentProps;

	const {
		activePayments = (props.activePayments ?? props.dashboard?.payments ?? []) as Payment[],
		activeTreatmentPlanItems = (props.activeTreatmentPlanItems ?? props.dashboard?.treatmentPlanItems ?? []) as TreatmentPlanItem[],
		activeTreatmentPlanScenarios = (props.activeTreatmentPlanScenarios ?? props.dashboard?.treatmentPlanScenarios ?? []) as TreatmentPlanScenario[],
		billingSummary = props.billingSummary ?? props.patientBillingSummary ?? null,
		clinicalRuleEvaluations = props.clinicalRuleEvaluations ?? props.patientClinicalRuleEvaluations ?? [],
		clinicalRuleActionLabels = props.clinicalRuleActionLabels ?? noLabels(),
		clinicalRuleSeverityLabels = props.clinicalRuleSeverityLabels ?? noLabels(),
		clinicalRuleSummary = props.clinicalRuleSummary ?? props.patientClinicalRuleSummary ?? EMPTY_CLINICAL_RULE_SUMMARY,
		dashboard = props.dashboard,
		documentPatient = props.documentPatient ?? null,
		formatDateTime = props.formatDateTime ?? ((val: string) => val || ""),
		isPaymentSaving = props.isPaymentSaving ?? false,
		money = props.money ?? formatMoney,
		onRecordPayment = props.onRecordPayment ?? props.recordPayment ?? (() => {}),
		paymentAmount = props.paymentAmount ?? "",
	} = props;

	const invalidateDomains = useClinicDomainInvalidation();
	const refreshFinanceDomains = useCallback(
		() => invalidateDomains(["billing", "invoices", "patients"]),
		[invalidateDomains],
	);
	const reloadAfterFamilyPayment = useCallback(() => {
		void refreshFinanceDomains();
	}, [refreshFinanceDomains]);
	const createDocumentProp = props.onCreateDocument ? { onCreateDocument: props.onCreateDocument } : {};
	const modals = useFinanceModalsNavigation();

	const handleOpenCashboxCheckout = useCallback(() => {
		modals.setIsSplitPaymentOpen(true);
	}, [modals.setIsSplitPaymentOpen]);

	const setSelectedPatientIdProp = props.setSelectedPatientId ?? logicContext?.setSelectedPatientId;
	const handleSelectPatientId = useCallback(
		(id: string) => {
			if (typeof setSelectedPatientIdProp === "function") {
				setSelectedPatientIdProp(id);
			}
		},
		[setSelectedPatientIdProp],
	);

	const checkoutState = useFinancePendingCheckoutAndPayment({
		billingSummary,
		dashboard,
		documentPatient,
		paymentAmount,
		onRecordPayment,
		setPaymentAmount: props.setPaymentAmount,
		setSelectedPatientId: handleSelectPatientId,
		activePatient: props.activePatient ?? logicContext?.activePatient,
		selectedPatientId: (props.selectedPatientId ?? logicContext?.selectedPatientId) ?? undefined,
		onOpenSplitPayment: handleOpenCashboxCheckout,
	});

	const {
		effectiveBillingSummary,
		effectivePatient,
		effectivePaymentAmount,
		handleAmountChange,
		handleRecordPayment,
		isLoadingQueue,
		markCheckoutSettled,
		pendingCheckout,
		pendingQueue,
		queueError,
		reloadPendingQueue,
		selectPendingCheckoutForPayment,
		setPendingCheckout,
	} = checkoutState;

	const cashShift = useFinanceCashShift({
		activePayments,
		dashboard,
		paymentFiscalCashierName: props.paymentFiscalCashierName,
		onCashIn: props.onCashIn,
		onCashOut: props.onCashOut,
		onCloseShift: props.onCloseShift,
		onOpenShift: props.onOpenShift,
		loadDashboard: refreshFinanceDomains,
	});

	const txData = useFinanceTransactionsData({
		activePayments,
		activeTreatmentPlanItems,
		activeTreatmentPlanScenarios,
		clinicalRuleEvaluations,
		clinicalRuleSummary,
	});

	const remainingDebtProp = effectiveBillingSummary ? { remainingDebt: effectiveBillingSummary.totalDueRub } : {};
	const focusPaymentCapture = () => {
		const rawAmountInput = document.getElementById("payment-amount-input");
		const amountInput = rawAmountInput instanceof HTMLInputElement ? rawAmountInput : null;
		const paymentCapture = document.getElementById("payment-capture");
		motionSafeScrollIntoView(amountInput ?? paymentCapture, { block: "center" });
		amountInput?.focus({ preventScroll: true });
	};

	return {
		activePatient: effectivePatient,
		activePayments: txData.activePayments,
		activeTreatmentPlanItems: txData.activeTreatmentPlanItems,
		activeTreatmentPlanScenarios: txData.activeTreatmentPlanScenarios,
		advanceOffsetRub: cashShift.advanceOffsetRub,
		billingSummary,
		cardSumRub: cashShift.cardSumRub,
		cashDayTotals: cashShift.cashDayTotals,
		cashInDrawerRub: cashShift.cashInDrawerRub,
		clinicalRuleActionLabels,
		clinicalRuleEvaluations,
		clinicalRuleSeverityLabels,
		clinicalRuleSummary,
		createDocumentProp,
		dashboard,
		documentPatient,
		effectiveBillingSummary,
		effectivePatient,
		focusPaymentCapture,
		formatDateTime,
		handleCashIn: cashShift.handleCashIn,
		handleCashOut: cashShift.handleCashOut,
		handleCloseShift: cashShift.handleCloseShift,
		handleOpenShift: cashShift.handleOpenShift,
		handlePrintXReport: cashShift.handlePrintXReport,
		hasActiveClinicalRules: txData.hasActiveClinicalRules,
		isBillingActOpen: modals.isBillingActOpen,
		isCashShiftOpen: modals.isCashShiftOpen,
		isCashboxOpen: modals.isCashboxOpen,
		isFamilyBillingOpen: modals.isFamilyBillingOpen,
		isFinanceOptionsOpen: modals.isFinanceOptionsOpen,
		isInvoicesOpen: modals.isInvoicesOpen,
		isPaymentSaving,
		isPnlOpen: modals.isPnlOpen,
		isQuickExpenseOpen: modals.isQuickExpenseOpen,
		isShiftOpen: cashShift.isShiftOpen,
		isSplitPaymentOpen: modals.isSplitPaymentOpen,
		isTaxModalOpen: modals.isTaxModalOpen,
		isAccountingExportOpen: modals.isAccountingExportOpen,
		setIsAccountingExportOpen: modals.setIsAccountingExportOpen,
		isShiftTimesheetOpen: modals.isShiftTimesheetOpen,
		isTimesheetT13Open: modals.isTimesheetT13Open,
		loadDashboard: refreshFinanceDomains,
		money,
		onGoToDocuments: props.onGoToDocuments ?? (() => { navigateClinicHash({ view: "documents", preserveParams: true }); }),
		onGoToPrices: props.onGoToPrices ?? (() => { props.setSettingsTab?.("prices"); navigateClinicHash({ view: "settings", subTab: "prices", preserveParams: true }); }),
		onGoToVisit: props.onGoToVisit ?? (() => { navigateClinicHash({ view: "visit", preserveParams: true }); }),
		onRecordPayment: handleRecordPayment,
		paymentAmount: effectivePaymentAmount,
		paymentFeedback: props.paymentFeedback ?? "",
		paymentFiscalCashierName: props.paymentFiscalCashierName ?? "",
		paymentFiscalFd: props.paymentFiscalFd ?? "",
		paymentFiscalFn: props.paymentFiscalFn ?? "",
		paymentFiscalFpd: props.paymentFiscalFpd ?? "",
		paymentFiscalReceiptIssuedAt: props.paymentFiscalReceiptIssuedAt ?? "",
		paymentFiscalReceiptLabel: props.paymentFiscalReceiptLabel ?? props.paymentFiscalReceiptLabelForUi ?? (() => ""),
		paymentFiscalReceiptNumber: props.paymentFiscalReceiptNumber ?? "",
		paymentFiscalReceiptUrl: props.paymentFiscalReceiptUrl ?? "",
		paymentMethod: props.paymentMethod ?? "cash",
		paymentMethodLabels: props.paymentMethodLabels ?? noLabels(),
		paymentPatientContextMessage: props.paymentPatientContextMessage ?? "",
		paymentPatientContextReady: props.paymentPatientContextReady ?? true,
		paymentPayerBirthDate: props.paymentPayerBirthDate ?? "",
		paymentPayerFullName: props.paymentPayerFullName ?? "",
		paymentPayerIdentityDocument: props.paymentPayerIdentityDocument ?? "",
		paymentPayerInn: props.paymentPayerInn ?? "",
		paymentPayerRelationship: props.paymentPayerRelationship ?? "",
		paymentTaxDeductionCode: props.paymentTaxDeductionCode ?? "",
		isLoadingQueue,
		markCheckoutSettled,
		pendingCheckout,
		pendingQueue,
		queueError,
		reloadPendingQueue,
		reloadAfterFamilyPayment,
		selectPendingCheckoutForPayment,
		remainingDebtProp,
		sbpSumRub: cashShift.sbpSumRub,
		scenarioPriorityLabels: props.scenarioPriorityLabels ?? noLabels(),
		scenarioStrategyLabels: props.scenarioStrategyLabels ?? noLabels(),
		serviceCategoryLabels: props.serviceCategoryLabels ?? noLabels(),
		serviceTitle: props.serviceTitle ?? ((id: string) => id),
		setIsBillingActOpen: modals.setIsBillingActOpen, setIsCashShiftOpen: modals.setIsCashShiftOpen,
		setIsCashboxOpen: modals.setIsCashboxOpen, setIsFamilyBillingOpen: modals.setIsFamilyBillingOpen,
		setIsFinanceOptionsOpen: modals.setIsFinanceOptionsOpen, setIsInvoicesOpen: modals.setIsInvoicesOpen,
		setIsPnlOpen: modals.setIsPnlOpen, setIsQuickExpenseOpen: modals.setIsQuickExpenseOpen,
		setIsSplitPaymentOpen: modals.setIsSplitPaymentOpen, setIsTaxModalOpen: modals.setIsTaxModalOpen,
		setIsShiftTimesheetOpen: modals.setIsShiftTimesheetOpen,
		setIsTimesheetT13Open: modals.setIsTimesheetT13Open,
		setPaymentAmount: handleAmountChange,
		setPaymentFiscalCashierName: props.setPaymentFiscalCashierName ?? (() => {}),
		setPaymentFiscalFd: props.setPaymentFiscalFd ?? (() => {}),
		setPaymentFiscalFn: props.setPaymentFiscalFn ?? (() => {}),
		setPaymentFiscalFpd: props.setPaymentFiscalFpd ?? (() => {}),
		setPaymentFiscalReceiptIssuedAt: props.setPaymentFiscalReceiptIssuedAt ?? (() => {}),
		setPaymentFiscalReceiptNumber: props.setPaymentFiscalReceiptNumber ?? (() => {}),
		setPaymentFiscalReceiptUrl: props.setPaymentFiscalReceiptUrl ?? (() => {}),
		setPaymentMethod: props.setPaymentMethod ?? (() => {}),
		setPaymentPayerBirthDate: props.setPaymentPayerBirthDate ?? (() => {}),
		setPaymentPayerFullName: props.setPaymentPayerFullName ?? (() => {}),
		setPaymentPayerIdentityDocument: props.setPaymentPayerIdentityDocument ?? (() => {}),
		setPaymentPayerInn: props.setPaymentPayerInn ?? (() => {}),
		setPaymentPayerRelationship: props.setPaymentPayerRelationship ?? (() => {}),
		setPaymentTaxDeductionCode: props.setPaymentTaxDeductionCode ?? (() => {}),
		setPendingCheckout,
		shiftNumber: cashShift.shiftNumber,
		staffRoleLabels: props.staffRoleLabels ?? noLabels(),
		taxDeductionPayments: txData.taxDeductionPayments,
		treatmentStatusLabels: props.treatmentStatusLabels ?? noLabels(),
	};
}

export type FinanceViewState = ReturnType<typeof useFinanceView>;
