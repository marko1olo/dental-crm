import type React from "react";
import { Suspense } from "react";
import { kopecksToRubles, resolveClinicDisplayName, rublesToKopecks } from "@dental/shared";
import { parseStrictRublesToKopecks } from "../../../utils/strictNumberParsing";
import { lazyWithRetry } from "../../../lib/lazyWithRetry";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { DenteModalLoadingFallback } from "../../../components/ui";
import { CashRegisterStudioModal } from "../../../components/cashbox/CashRegisterStudioModal";
import { FinanceInvoicesModal } from "../../../components/finance/FinanceInvoicesModal";
import { QuickExpenseModal } from "../../../components/finance/QuickExpenseModal";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { FinancePatientModalsSubhost } from "./FinancePatientModalsSubhost";
import type { FinanceViewState } from "../useFinanceView";

function resolvePatientDepositRub(patient: unknown): number {
	if (!patient || typeof patient !== "object") return 0;
	if ("depositRub" in patient && typeof (patient as { depositRub?: unknown }).depositRub === "number") {
		return (patient as { depositRub: number }).depositRub;
	}
	if ("balanceRub" in patient && typeof (patient as { balanceRub?: unknown }).balanceRub === "number") {
		const bal = (patient as { balanceRub: number }).balanceRub;
		return bal > 0 ? bal : 0;
	}
	return 0;
}

function resolvePatientFamilyBalanceRub(patient: unknown): number {
	if (!patient || typeof patient !== "object") return 0;
	if ("familyBalanceRub" in patient && typeof (patient as { familyBalanceRub?: unknown }).familyBalanceRub === "number") {
		return (patient as { familyBalanceRub: number }).familyBalanceRub;
	}
	return 0;
}

const ManagerialPnlDashboardModal = lazyWithRetry(() =>
	import("../../../components/finance/pnl/ManagerialPnlDashboardModal").then(
		(m) => ({ default: m.ManagerialPnlDashboardModal }),
	),
);

const Billing1CExportModal = lazyWithRetry(() =>
	import("../../../components/finance/Billing1CExportModal").then((m) => ({
		default: m.Billing1CExportModal,
	})),
);

export interface FinanceModalCheckoutTargetInput {
	readonly paymentAmount: string;
	readonly pendingCheckout?: {
		readonly invoiceId?: string | undefined;
		readonly totalDueRub?: number | undefined;
		readonly totalDueKopecks?: number | undefined;
	} | null | undefined;
	readonly effectiveBillingSummary?: {
		readonly totalDueRub?: number | undefined;
	} | null | undefined;
}

export interface FinanceModalCheckoutTarget {
	readonly totalDueKopecks: number;
	readonly invoiceId: string | undefined;
}

export function resolveFinanceModalCheckoutTarget(
	input: FinanceModalCheckoutTargetInput,
): FinanceModalCheckoutTarget {
	const parsedManualKopecks = parseStrictRublesToKopecks(input.paymentAmount);
	const manualKopecks =
		parsedManualKopecks !== null && parsedManualKopecks > 0
			? parsedManualKopecks
			: null;

	const pending = input.pendingCheckout;
	const pendingKopecks =
		pending && typeof pending.totalDueKopecks === "number" && Number.isFinite(pending.totalDueKopecks) && pending.totalDueKopecks > 0
			? Math.round(pending.totalDueKopecks)
			: pending && typeof pending.totalDueRub === "number" && Number.isFinite(pending.totalDueRub) && pending.totalDueRub > 0
				? rublesToKopecks(pending.totalDueRub)
				: null;

	if (pending?.invoiceId && pendingKopecks !== null) {
		if (manualKopecks === null) {
			return { totalDueKopecks: pendingKopecks, invoiceId: pending.invoiceId };
		}
		if (manualKopecks <= pendingKopecks) {
			return { totalDueKopecks: manualKopecks, invoiceId: pending.invoiceId };
		}
		return { totalDueKopecks: manualKopecks, invoiceId: undefined };
	}

	if (manualKopecks !== null) {
		return { totalDueKopecks: manualKopecks, invoiceId: pending?.invoiceId };
	}

	if (pendingKopecks !== null) {
		return { totalDueKopecks: pendingKopecks, invoiceId: pending?.invoiceId };
	}

	const summaryDueRub = input.effectiveBillingSummary?.totalDueRub ?? 0;
	const safeSummaryDueRub = Number.isFinite(summaryDueRub) && summaryDueRub > 0 ? summaryDueRub : 0;
	return {
		totalDueKopecks: rublesToKopecks(safeSummaryDueRub),
		invoiceId: undefined,
	};
}

export type FinanceModalsHostState = Pick<
	FinanceViewState,
	| "paymentAmount"
	| "pendingCheckout"
	| "effectiveBillingSummary"
	| "activePatient"
	| "documentPatient"
	| "effectivePatient"
	| "dashboard"
	| "taxDeductionPayments"
	| "isPnlOpen"
	| "setIsPnlOpen"
	| "isInvoicesOpen"
	| "setIsInvoicesOpen"
	| "isCashboxOpen"
	| "setIsCashboxOpen"
	| "isShiftOpen"
	| "paymentFiscalCashierName"
	| "handleCloseShift"
	| "markCheckoutSettled"
	| "loadDashboard"
	| "isQuickExpenseOpen"
	| "setIsQuickExpenseOpen"
	| "isSplitPaymentOpen"
	| "setIsSplitPaymentOpen"
	| "isAccountingExportOpen"
	| "setIsAccountingExportOpen"
	| "isBillingActOpen"
	| "setIsBillingActOpen"
	| "isFamilyBillingOpen"
	| "setIsFamilyBillingOpen"
	| "isTaxModalOpen"
	| "setIsTaxModalOpen"
	| "isShiftTimesheetOpen"
	| "setIsShiftTimesheetOpen"
	| "isTimesheetT13Open"
	| "setIsTimesheetT13Open"
>;

export interface FinanceModalsHostProps {
	readonly s: FinanceModalsHostState;
	readonly isDoctorPayrollOpen?: boolean;
	readonly onCloseDoctorPayroll?: () => void;
}

export function FinanceModalsHost({
	s,
	isDoctorPayrollOpen,
	onCloseDoctorPayroll,
}: FinanceModalsHostProps): React.JSX.Element {
	const checkoutTarget = resolveFinanceModalCheckoutTarget({
		paymentAmount: s.paymentAmount,
		pendingCheckout: s.pendingCheckout,
		effectiveBillingSummary: s.effectiveBillingSummary,
	});
	const totalDueKopecks = checkoutTarget.totalDueKopecks;
	const totalBill = kopecksToRubles(totalDueKopecks);
	const activeInvoiceId = checkoutTarget.invoiceId;
	const activeVisitId = s.pendingCheckout?.visitId;
	const activeServiceTitle = s.pendingCheckout?.services
		?.map((srv) => srv.name || srv.title)
		.filter((val): val is string => Boolean(val && val.trim().length > 0))
		.join(", ") || undefined;
	const docPat = s.documentPatient;
	const effPat = s.effectivePatient;
	const clinicSettings = s.dashboard?.clinicSettings;
	const profile = clinicSettings?.profile;
	const clinicName = resolveClinicDisplayName(profile?.clinicName || s.dashboard?.clinicName);
	const clinicLegalName = profile?.legalName || clinicName;
	const clinicInn = profile?.inn || "";
	const clinicKpp = profile?.kpp || "";
	const depositRub = resolvePatientDepositRub(docPat);
	const effDepositRub = resolvePatientDepositRub(effPat);
	const isOverlayCashboxActive = useModalOrchestratorStore(
		(st) => st.active?.kind === "cashbox",
	);

	return (
		<>
			{s.isPnlOpen && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<ManagerialPnlDashboardModal isOpen={s.isPnlOpen} onClose={() => s.setIsPnlOpen(false)} />
				</Suspense>
			)}

			<FinanceInvoicesModal
				isOpen={s.isInvoicesOpen}
				onClose={() => {
					s.setIsInvoicesOpen(false);
					if (
						typeof window !== "undefined" &&
						window.location.hash.toLowerCase().includes("invoices")
					) {
						navigateClinicHash({ view: "finance", preserveParams: true });
					}
				}}
				patientId={docPat?.id}
				patientName={docPat?.fullName}
			/>

			<CashRegisterStudioModal
				key={`studio-${activeInvoiceId || docPat?.id || "cashbox-studio"}`}
				isOpen={s.isCashboxOpen && !isOverlayCashboxActive}
				onClose={() => s.setIsCashboxOpen(false)}
				mode="studio"
				isShiftOpen={s.isShiftOpen}
				cashierFullName={s.paymentFiscalCashierName?.trim() || undefined}
				clinicName={clinicName}
				clinicLegalName={clinicLegalName}
				cashierInn={profile?.inn ?? undefined}
				onCloseShiftAction={s.handleCloseShift}
				totalDueKopecks={totalDueKopecks}
				amountKopecks={totalDueKopecks}
				invoiceId={activeInvoiceId}
				visitId={activeVisitId}
				serviceTitle={activeServiceTitle}
				patientId={effPat?.id ?? docPat?.id}
				patientName={effPat?.fullName ?? docPat?.fullName}
				patientPhone={(effPat?.phone ?? docPat?.phone) ?? undefined}
				patientDepositKopecks={rublesToKopecks(effPat ? effDepositRub : depositRub)}
				patientFamilyBalanceKopecks={rublesToKopecks(resolvePatientFamilyBalanceRub(effPat ?? docPat))}
				onSuccess={() => {
					s.markCheckoutSettled(activeInvoiceId);
					void s.loadDashboard?.();
					s.setIsCashboxOpen(false);
				}}
				onPaymentComplete={() => {
					s.markCheckoutSettled(activeInvoiceId);
					void s.loadDashboard?.();
					s.setIsCashboxOpen(false);
				}}
				containerTestId="modal-finance-cashbox"
				title="Касса и чеки"
			/>

			{s.isQuickExpenseOpen && (
				<QuickExpenseModal
					isOpen={s.isQuickExpenseOpen}
					onClose={() => s.setIsQuickExpenseOpen(false)}
					onSuccess={() => void s.loadDashboard?.()}
				/>
			)}

			{s.isSplitPaymentOpen && (
				<CashRegisterStudioModal
					key={`split-${activeInvoiceId || effPat?.id || "cashbox-split"}`}
					isOpen={s.isSplitPaymentOpen}
					onClose={() => s.setIsSplitPaymentOpen(false)}
					mode="checkout"
					initialTab="checkout"
					defaultMethod="card"
					totalDueKopecks={totalDueKopecks}
					amountKopecks={totalDueKopecks}
					invoiceId={activeInvoiceId}
					visitId={activeVisitId}
					serviceTitle={activeServiceTitle}
					patientId={effPat?.id}
					patientName={effPat?.fullName}
					patientPhone={effPat?.phone ?? undefined}
					patientDepositKopecks={rublesToKopecks(effDepositRub)}
					patientFamilyBalanceKopecks={rublesToKopecks(resolvePatientFamilyBalanceRub(effPat))}
					cashierFullName={s.paymentFiscalCashierName || undefined}
					onSuccess={() => {
						s.markCheckoutSettled(activeInvoiceId);
						void s.loadDashboard?.();
						s.setIsSplitPaymentOpen(false);
					}}
					onPaymentComplete={() => {
						s.markCheckoutSettled(activeInvoiceId);
						void s.loadDashboard?.();
						s.setIsSplitPaymentOpen(false);
					}}
				/>
			)}

			{s.isAccountingExportOpen && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<Billing1CExportModal
						isOpen={s.isAccountingExportOpen}
						onClose={() => s.setIsAccountingExportOpen(false)}
						items={[]}
						patientName={docPat?.fullName || effPat?.fullName || "Пациент клиники"}
						patientId={docPat?.id || effPat?.id}
						patientPhone={docPat?.phone ?? effPat?.phone ?? undefined}
						clinicName={clinicName}
						clinicInn={clinicInn}
						clinicKpp={clinicKpp}
						totalRub={totalBill}
					/>
				</Suspense>
			)}

			<FinancePatientModalsSubhost
				s={s}
				isDoctorPayrollOpen={isDoctorPayrollOpen}
				onCloseDoctorPayroll={onCloseDoctorPayroll}
			/>
		</>
	);
}

export default FinanceModalsHost;
