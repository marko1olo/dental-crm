import { useState } from "react";
import { canViewAllDoctorPayrolls, kopecksToRubles } from "@dental/shared";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { useAppStore } from "../../store/appStore";
import { FinanceOperationsToolbar } from "./FinanceOperationsToolbar";
import { FinanceSummaryCards } from "./FinanceSummaryCards";
import { FinanceCashboxSection } from "./FinanceCashboxSection";
import { FinanceTransactionsSection } from "./FinanceTransactionsSection";
import { FinanceModalsHost } from "./modalModules/FinanceModalsHost";
import { DoctorPayrollTab } from "./DoctorPayrollTab";
import { FinanceTabsNavBar, type FinanceActiveTab } from "./FinanceTabsNavBar";
import { InterBranchClearingPanel } from "../../features/network-hq/InterBranchClearingPanel";
import { useActiveBranchContext } from "../../features/network-hq/useNetworkHqApi";
import { FinanceToolbarMenu } from "../../components/finance/toolbar/FinanceToolbarMenu";
import { CashShiftJournalView } from "../../components/shift/CashShiftJournalView";
import { PendingCheckoutBanner } from "./PendingCheckoutBanner";
import type { FinanceViewComponentProps } from "./types";
import { resolveActiveClinicQueryOrgId } from "../../lib/query/index.js";
import { clearPendingCheckoutStorage, useFinanceView } from "./useFinanceView";

export function FinanceView(rawProps?: FinanceViewComponentProps) {
	const s = useFinanceView(rawProps);
	const { hasPayrollModule } = useWorkspaceProfile();
	const isCompactViewport = useIsMobile(769);
	const { isSoloDoctor, isMultiBranch } = useActiveBranchContext();
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const canShowPayroll =
		!isSoloDoctor &&
		(hasPayrollModule || isDemoShowcaseMode()) &&
		canViewAllDoctorPayrolls(selectedWorkspaceRole);
	const canShowClearing = !isSoloDoctor && isMultiBranch;
	const [activeTab, setActiveTab] = useState<FinanceActiveTab>("cashbox");
	const [isDoctorPayrollOpen, setIsDoctorPayrollOpen] = useState(false);
	const effectiveActiveTab: FinanceActiveTab =
		(activeTab === "doctor_payroll" && !canShowPayroll) ||
		(activeTab === "clearing" && !canShowClearing)
			? "cashbox"
			: activeTab;

	const activeOrgId =
		s.dashboard?.clinicSettings?.profile?.organizationId?.trim() ||
		resolveActiveClinicQueryOrgId();

	return (
		<div className="finance-panel border-0 bg-transparent p-0 shadow-none pb-32 max-sm:pb-48 max-w-full min-w-0 overflow-x-hidden" id="finance">
			<FinanceOperationsToolbar
				pendingCheckout={s.pendingCheckout}
				pendingQueue={s.pendingQueue}
				queueError={s.queueError}
				isLoadingQueue={s.isLoadingQueue}
				onRetryPendingQueue={() => {
					void s.reloadPendingQueue();
				}}
				onPayCheckoutItem={s.selectPendingCheckoutForPayment}
				onResetPendingCheckout={() => {
					clearPendingCheckoutStorage(s.setPendingCheckout, () => {}, activeOrgId);
				}}
				showPendingBanner={false}
				showMenu={!isCompactViewport}
				effectivePatient={s.effectivePatient}
				effectiveBillingSummary={s.effectiveBillingSummary}
				debtBreakdown={s.debtBreakdown}
				isCashShiftOpen={s.isCashShiftOpen}
				onToggleCashShift={() => s.setIsCashShiftOpen((prev) => !prev)}
				isShiftOpen={s.isShiftOpen}
				onPayDebtQuick={() => {
					const openKop = s.debtBreakdown?.openInvoicesKopecks ?? 0;
					const quickAmountRub = openKop > 0
						? kopecksToRubles(openKop)
						: (s.effectiveBillingSummary?.totalDueRub ?? 0);
					if (quickAmountRub > 0) {
						s.setPaymentAmount(String(quickAmountRub));
						s.focusPaymentCapture();
					}
				}}
				money={s.money}
				onOpenInvoices={() => s.setIsInvoicesOpen(true)}
				isFinanceOptionsOpen={s.isFinanceOptionsOpen}
				onToggleFinanceOptions={() => s.setIsFinanceOptionsOpen((prev) => !prev)}
				onCloseFinanceOptions={() => s.setIsFinanceOptionsOpen(false)}
				onOpenPnl={() => s.setIsPnlOpen(true)}
				onGoToDocuments={s.onGoToDocuments}
				onOpenCashbox={() => s.setIsCashboxOpen(true)}
				onOpenBillingAct={() => s.setIsBillingActOpen(true)}
				onOpenQuickExpense={() => s.setIsQuickExpenseOpen(true)}
				onOpenTaxCertificate={() => s.setIsTaxModalOpen(true)}
				onOpenT13Timesheet={() => setIsDoctorPayrollOpen(true)}
				onOpenFamilyBilling={() => s.setIsFamilyBillingOpen(true)}
				onOpenSplitPayment={() => s.setIsSplitPaymentOpen(true)}
				onOpenDoctorPayroll={() => setIsDoctorPayrollOpen(true)}
				onOpenAccountingExport={() => s.setIsAccountingExportOpen(true)}
				shiftNumber={s.shiftNumber}
				paymentFiscalCashierName={s.paymentFiscalCashierName}
				cashInDrawerRub={s.cashInDrawerRub}
				cardSumRub={s.cardSumRub}
				sbpSumRub={s.sbpSumRub}
				advanceOffsetRub={s.advanceOffsetRub}
				onOpenShift={s.handleOpenShift}
				onCloseShift={s.handleCloseShift}
				onCashIn={s.handleCashIn}
				onCashOut={s.handleCashOut}
				onPrintXReport={s.handlePrintXReport}
			/>

			<FinanceTabsNavBar
				activeTab={effectiveActiveTab}
				onSelectTab={setActiveTab}
				mobileActionsSlot={
					isCompactViewport ? (
						<FinanceToolbarMenu
							isFinanceOptionsOpen={s.isFinanceOptionsOpen}
							onToggleFinanceOptions={() => s.setIsFinanceOptionsOpen((prev) => !prev)}
							onCloseFinanceOptions={() => s.setIsFinanceOptionsOpen(false)}
							onOpenPnl={() => s.setIsPnlOpen(true)}
							onGoToDocuments={s.onGoToDocuments}
							onOpenCashbox={() => s.setIsCashboxOpen(true)}
							onOpenBillingAct={() => s.setIsBillingActOpen(true)}
							onOpenQuickExpense={() => s.setIsQuickExpenseOpen(true)}
							onOpenTaxCertificate={() => s.setIsTaxModalOpen(true)}
							onOpenT13Timesheet={() => setIsDoctorPayrollOpen(true)}
							onOpenFamilyBilling={() => s.setIsFamilyBillingOpen(true)}
							onOpenSplitPayment={() => s.setIsSplitPaymentOpen(true)}
							onOpenAccountingExport={() => s.setIsAccountingExportOpen(true)}
							onOpenInvoices={() => s.setIsInvoicesOpen(true)}
							isCashShiftOpen={s.isCashShiftOpen}
							onToggleCashShift={() => s.setIsCashShiftOpen((prev) => !prev)}
						/>
					) : undefined
				}
			/>

			{effectiveActiveTab === "doctor_payroll" ? (
				<DoctorPayrollTab clinicName={s.dashboard?.clinicSettings?.profile?.clinicName ?? s.dashboard?.clinicName} />
			) : effectiveActiveTab === "clearing" ? (
				<InterBranchClearingPanel defaultPatientId={s.effectivePatient?.id} />
			) : effectiveActiveTab === "shift_journal" ? (
				<div className="pt-2">
					<CashShiftJournalView
						clinicName={s.dashboard?.clinicSettings?.profile?.clinicName ?? s.dashboard?.clinicName}
						clinicInn={s.dashboard?.clinicSettings?.profile?.inn ?? undefined}
						clinicAddress={s.dashboard?.clinicSettings?.profile?.address ?? undefined}
						clinicTimezone={s.dashboard?.clinicSettings?.profile?.timezone ?? undefined}
						cashierFullName={s.paymentFiscalCashierName}
						onOpenShiftCloseModal={() => s.setIsCashShiftOpen(true)}
						onOpenNewShift={() => s.handleOpenShift()}
					/>
				</div>
			) : (
				<>
					{(Boolean(s.pendingCheckout) || (s.pendingQueue !== undefined && s.pendingQueue.length > 0) || Boolean(s.queueError)) && (
						<PendingCheckoutBanner
							pendingCheckout={s.pendingCheckout}
							pendingQueue={s.pendingQueue}
							queueError={s.queueError}
							isLoadingQueue={s.isLoadingQueue}
							onRetryQueue={() => {
								void s.reloadPendingQueue();
							}}
							onPayCheckoutItem={s.selectPendingCheckoutForPayment}
							onResetPendingCheckout={() => {
								clearPendingCheckoutStorage(s.setPendingCheckout, () => {}, activeOrgId);
							}}
							onOpenSplitPayment={() => s.setIsSplitPaymentOpen(true)}
							money={s.money}
						/>
					)}
					<FinanceSummaryCards
						activePaymentsCount={(s.activePayments ?? []).length}
						billingSummary={s.effectiveBillingSummary}
						debtBreakdown={s.debtBreakdown}
						money={s.money}
						onGoToVisit={s.onGoToVisit}
						priorityLabels={s.scenarioPriorityLabels}
						scenarios={s.activeTreatmentPlanScenarios ?? []}
						strategyLabels={s.scenarioStrategyLabels}
						onOpenTaxCertificateModal={() => s.setIsTaxModalOpen(true)}
						dayPayments={s.dashboard?.payments ?? s.activePayments ?? []}
						methodLabels={s.paymentMethodLabels}
					/>
					<FinanceCashboxSection s={s} />
					<FinanceTransactionsSection s={s} />
				</>
			)}

			<FinanceModalsHost s={s} isDoctorPayrollOpen={isDoctorPayrollOpen} onCloseDoctorPayroll={() => setIsDoctorPayrollOpen(false)} />
		</div>
	);
}

export * from "./types";
export { useFinanceView } from "./useFinanceView";
export { FinanceOperationsToolbar } from "./FinanceOperationsToolbar";
export { FinanceSummaryCards } from "./FinanceSummaryCards";
export { FinanceTransactionsTable } from "./FinanceTransactionsTable";
export { DoctorPayrollTab } from "./DoctorPayrollTab";
export default FinanceView;
