import type { Dashboard, Patient, Payment, PaymentMethod } from "@dental/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { money as formatMoney } from "../../AppHelpers";
import { useAppLogicContext } from "../../contexts/AppLogicContext";
import { motionSafeScrollIntoView } from "../../motionPreference";
import { rubAmountForInput } from "../../rubAmountInput.js";
import { isPlainRecord } from "../../utils/typeGuards.js";
import { parseJsonEnvelope, unwrapApiEnvelope } from "../../lib/apiResponseHandler.js";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import {
	type FinanceViewComponentProps, type PendingCheckout, type TreatmentPlanItem,
	type TreatmentPlanScenario, EMPTY_CLINICAL_RULE_SUMMARY, noLabels,
} from "./types.js";
import { useFinanceModalsNavigation } from "./hooks/useFinanceModalsNavigation.js";
import { useFinanceCashShift } from "./hooks/useFinanceCashShift.js";
import { useFinanceTransactionsData } from "./hooks/useFinanceTransactionsData.js";
import { onClinicEvent } from "../../lib/clinicEventBus";
import { navigateClinicHash, subscribeClinicHashRoute } from "../../router/hashRouteBus";
import { useClinicDomainInvalidation } from "../../lib/query/index.js";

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

function isPendingInvoicesArray(value: unknown): value is PendingInvoiceSummary[] {
	return Array.isArray(value) && value.every(isPendingInvoiceSummary);
}

function isPendingInvoicesEnvelopeBody(value: unknown): value is { invoices: PendingInvoiceSummary[] } {
	return isPlainRecord(value) && Array.isArray(value.invoices);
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
) {
	if (typeof window !== "undefined") {
		window.sessionStorage?.removeItem("dente_pending_checkout");
		window.localStorage?.removeItem("dente_pending_checkout");
	}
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
			fullName: pendingCheckout.patientName || "Пациент",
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

	const [pendingCheckout, setPendingCheckout] = useState<PendingCheckout | null>(() => {
		if (typeof window === "undefined") return null;
		try {
			const raw = sessionStorage.getItem("dente_pending_checkout") || localStorage.getItem("dente_pending_checkout");
			return raw ? JSON.parse(raw) : null;
		} catch (err) {
			clientLogger.warn("[FinanceView] Не удалось прочитать dente_pending_checkout", err, { module: "Finance" });
			return null;
		}
	});

	useEffect(() => {
		const syncPendingCheckout = () => {
			try {
				const raw = sessionStorage.getItem("dente_pending_checkout") || localStorage.getItem("dente_pending_checkout");
				if (raw) {
					const parsed = JSON.parse(raw);
					setPendingCheckout(parsed);
					if (parsed?.autoOpen) modals.setIsSplitPaymentOpen(true);
				}
			} catch (err) {
				clientLogger.warn("[FinanceView] Ошибка парсинга pending checkout", err, { module: "Finance" });
			}
		};
		const unsubClinicEv_0 = onClinicEvent("pending-checkout:ready", () => { syncPendingCheckout(); });
		const unsubRoute = subscribeClinicHashRoute(
			() => {
				syncPendingCheckout();
			},
			{ immediate: true },
		);
		return () => {
			unsubClinicEv_0();
			unsubRoute();
		};
	}, [modals.setIsSplitPaymentOpen]);

	const effectiveBillingSummary = useMemo(
		() => resolveEffectiveBillingSummary({ pendingCheckout, billingSummary }),
		[billingSummary, pendingCheckout],
	);

	const effectivePatient = useMemo(
		() =>
			resolveEffectivePatient({
				pendingCheckout,
				dashboard,
				documentPatient,
				activePatient: props.activePatient || logicContext?.activePatient,
				selectedPatientId: props.selectedPatientId || logicContext?.selectedPatientId,
			}),
		[documentPatient, pendingCheckout, props, logicContext, dashboard],
	);

	useEffect(() => {
		let isMounted = true;
		const loadUnpaidInvoicesFromDb = async () => {
			try {
				const res = await fetch("/api/invoices/pending", {
					headers: denteClinicalReadHeaders(),
				});
				if (!res.ok) {
					clientLogger.warn("[FinanceView] Ошибка ответа при загрузке неоплаченных счетов", { status: res.status }, { module: "Finance" });
					return;
				}
				const payload = await parseJsonEnvelope(
					res,
					(candidate): candidate is PendingInvoiceSummary[] | { invoices: PendingInvoiceSummary[] } =>
						isPendingInvoicesArray(candidate) || isPendingInvoicesEnvelopeBody(candidate),
					"Не удалось загрузить неоплаченные счета",
				);
				if (!isMounted) return;
				const invoices = parsePendingInvoicesPayload(payload);
				if (invoices.length === 0) return;

				const targetPatientId = effectivePatient?.id;
				const matchedInvoice = targetPatientId
					? invoices.find((inv) => inv.patientId === targetPatientId)
					: invoices[0];

				if (matchedInvoice) {
					const invoiceLabel = matchedInvoice.invoiceNumber || matchedInvoice.number;
					setPendingCheckout((current) => {
						if (current?.totalDueRub && current.totalDueRub > 0 && current.patientId === matchedInvoice.patientId) {
							return current.invoiceId ? current : { ...current, invoiceId: matchedInvoice.id };
						}
						return {
							patientId: matchedInvoice.patientId,
							patientName: matchedInvoice.patientName || "Пациент",
							visitId: matchedInvoice.visitId || undefined,
							invoiceId: matchedInvoice.id,
							services: [
								{
									name: invoiceLabel
										? `Стоматологические услуги (${invoiceLabel})`
										: "Стоматологические услуги",
									priceRub: matchedInvoice.totalAmountRub,
									quantity: 1,
								},
							],
							totalDueRub: matchedInvoice.totalAmountRub,
							receiptNumber: invoiceLabel,
							timestamp: Date.now(),
						};
					});
				}
			} catch (err) {
				clientLogger.warn("[FinanceView] Ошибка загрузки неоплаченных счетов из БД", err, { module: "Finance" });
			}
		};

		void loadUnpaidInvoicesFromDb();

		const handleRefresh = () => void loadUnpaidInvoicesFromDb();
		const unsubClinicEv_1 = onClinicEvent("invoice:created", () => { handleRefresh(); });
		const unsubClinicEv_2 = onClinicEvent("cashbox:refresh", () => { handleRefresh(); });
		const unsubClinicEv_3 = onClinicEvent("invoices:updated", () => { handleRefresh(); });

		return () => {
			isMounted = false;
			unsubClinicEv_1();
			unsubClinicEv_2();
			unsubClinicEv_3();
		};
	}, [effectivePatient?.id]);

	const [localPaymentAmount, setLocalPaymentAmount] = useState<string>(() => {
		if (pendingCheckout?.totalDueRub && pendingCheckout.totalDueRub > 0) return rubAmountForInput(pendingCheckout.totalDueRub);
		if (effectiveBillingSummary?.totalDueRub && effectiveBillingSummary.totalDueRub > 0) return rubAmountForInput(effectiveBillingSummary.totalDueRub);
		return "";
	});

	const effectivePaymentAmount = paymentAmount || localPaymentAmount;
	const handleAmountChange = useCallback((val: string) => {
		setLocalPaymentAmount(val);
		props.setPaymentAmount?.(val);
	}, [props.setPaymentAmount]);

	useEffect(() => {
		if (pendingCheckout?.totalDueRub && pendingCheckout.totalDueRub > 0) {
			const target = rubAmountForInput(pendingCheckout.totalDueRub);
			if (paymentAmount !== target && localPaymentAmount !== target) {
				setLocalPaymentAmount(target);
				props.setPaymentAmount?.(target);
			}
		} else if (effectiveBillingSummary?.totalDueRub && effectiveBillingSummary.totalDueRub > 0) {
			const target = rubAmountForInput(effectiveBillingSummary.totalDueRub);
			if (!paymentAmount && !localPaymentAmount) {
				setLocalPaymentAmount(target);
				props.setPaymentAmount?.(target);
			}
		}
	}, [pendingCheckout, effectiveBillingSummary, paymentAmount, localPaymentAmount, props.setPaymentAmount]);

	useEffect(() => {
		if (effectivePatient?.id && logicContext?.selectedPatientId !== effectivePatient.id) {
			(props.setSelectedPatientId ?? logicContext?.setSelectedPatientId)?.(effectivePatient.id);
		}
	}, [effectivePatient, logicContext, props]);

	const handleRecordPayment = useCallback(async () => {
		await onRecordPayment();
		clearPendingCheckoutStorage(setPendingCheckout, setLocalPaymentAmount);
	}, [onRecordPayment]);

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
		pendingCheckout,
		reloadAfterFamilyPayment,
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
