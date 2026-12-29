import { useState } from "react";
import type { Dashboard, Patient } from "@dental/shared";
import { CashFlowModal } from "../../components/finance/CashFlowModal";
import { CashShiftClosingModal } from "../../components/shift/CashShiftClosingModal";
import { FinanceToolbar } from "../../components/finance/FinanceToolbar";
import type { PendingCheckout } from "./types.js";
import type { PatientDebtBreakdown } from "./useFinanceView.js";
import { PendingCheckoutBanner } from "./PendingCheckoutBanner.js";

export interface FinanceOperationsToolbarProps {
	pendingCheckout: PendingCheckout | null;
	pendingQueue?: readonly PendingCheckout[] | undefined;
	queueError?: string | null | undefined;
	isLoadingQueue?: boolean | undefined;
	onRetryPendingQueue?: (() => void) | undefined;
	onPayCheckoutItem?: ((item: PendingCheckout) => void) | undefined;
	onResetPendingCheckout: () => void;
	effectivePatient: Patient | null;
	effectiveBillingSummary: Dashboard["billingSummary"] | null;
	debtBreakdown?: PatientDebtBreakdown | null | undefined;
	isCashShiftOpen: boolean;
	onToggleCashShift: () => void;
	isShiftOpen: boolean;
	onPayDebtQuick: () => void;
	money: (value: number | null) => string;
	onOpenInvoices: () => void;
	isFinanceOptionsOpen: boolean;
	onToggleFinanceOptions: () => void;
	onCloseFinanceOptions: () => void;
	onOpenPnl: () => void;
	onGoToDocuments: () => void;
	onOpenCashbox: () => void;
	onOpenBillingAct: () => void;
	onOpenQuickExpense: () => void;
	onOpenTaxCertificate: () => void;
	onOpenT13Timesheet?: (() => void) | undefined;
	onOpenFamilyBilling?: (() => void) | undefined;
	onOpenSplitPayment?: (() => void) | undefined;
	onOpenDoctorPayroll?: (() => void) | undefined;
	onOpenAccountingExport?: (() => void) | undefined;
	shiftNumber: number;
	paymentFiscalCashierName: string;
	cashInDrawerRub: number;
	cardSumRub: number;
	sbpSumRub: number;
	advanceOffsetRub: number;
	showPendingBanner?: boolean | undefined;
	showMenu?: boolean | undefined;
	onOpenShift: () => Promise<void>;
	onCloseShift: () => Promise<void>;
	onCashIn: (amountRub: number, basis: string, typeAlias?: string) => Promise<void>;
	onCashOut: (amountRub: number, basis: string, recipientFio?: string, typeAlias?: string) => Promise<void>;
	onPrintXReport: () => Promise<void>;
}

export function FinanceOperationsToolbar(props: FinanceOperationsToolbarProps) {
	const [isCashFlowModalOpen, setIsCashFlowModalOpen] = useState(false);
	const {
		pendingCheckout, pendingQueue, queueError, isLoadingQueue, onRetryPendingQueue, onPayCheckoutItem,
		onResetPendingCheckout, showPendingBanner = true, effectivePatient, effectiveBillingSummary, debtBreakdown,
		isCashShiftOpen, onToggleCashShift, isShiftOpen, onPayDebtQuick, money,
		onOpenInvoices, isFinanceOptionsOpen, onToggleFinanceOptions, onCloseFinanceOptions,
		onOpenPnl, onGoToDocuments, onOpenCashbox, onOpenBillingAct, onOpenQuickExpense,
		onOpenTaxCertificate, onOpenT13Timesheet, onOpenFamilyBilling, onOpenSplitPayment,
		onOpenAccountingExport,
		shiftNumber, paymentFiscalCashierName, cashInDrawerRub, cardSumRub, sbpSumRub,
		advanceOffsetRub, onOpenShift, onCloseShift, onCashIn, onCashOut, onPrintXReport,
		showMenu = true,
	} = props;

	const hasBannerContent =
		Boolean(pendingCheckout) ||
		(pendingQueue !== undefined && pendingQueue.length > 0) ||
		Boolean(queueError);

	return (
		<>
			{showPendingBanner && hasBannerContent && (
				<PendingCheckoutBanner
					pendingCheckout={pendingCheckout}
					pendingQueue={pendingQueue}
					queueError={queueError}
					isLoadingQueue={isLoadingQueue}
					onRetryQueue={onRetryPendingQueue}
					onPayCheckoutItem={onPayCheckoutItem}
					onResetPendingCheckout={onResetPendingCheckout}
					onOpenSplitPayment={onOpenSplitPayment}
					money={money}
				/>
			)}

			<FinanceToolbar
				documentPatient={effectivePatient}
				billingSummary={effectiveBillingSummary}
				debtBreakdown={debtBreakdown}
				isCashShiftOpen={isCashShiftOpen}
				onToggleCashShift={onToggleCashShift}
				isShiftOpen={isShiftOpen}
				onPayDebtQuick={onPayDebtQuick}
				money={money}
				onOpenInvoices={onOpenInvoices}
				isFinanceOptionsOpen={isFinanceOptionsOpen}
				onToggleFinanceOptions={onToggleFinanceOptions}
				onCloseFinanceOptions={onCloseFinanceOptions}
				onOpenPnl={onOpenPnl}
				onGoToDocuments={onGoToDocuments}
				onOpenCashbox={onOpenCashbox}
				onOpenBillingAct={onOpenBillingAct}
				onOpenQuickExpense={onOpenQuickExpense}
				onOpenTaxCertificate={onOpenTaxCertificate}
				onOpenT13Timesheet={onOpenT13Timesheet}
				onOpenFamilyBilling={onOpenFamilyBilling}
				onOpenSplitPayment={onOpenSplitPayment}
				onOpenCashFlow={() => setIsCashFlowModalOpen(true)}
				onOpenAccountingExport={onOpenAccountingExport}
				showMenu={showMenu}
			/>

			{isCashFlowModalOpen && (
				<CashFlowModal
					isOpen={isCashFlowModalOpen}
					initialMode="transfer"
					cashInDrawerRub={cashInDrawerRub}
					onCashIn={onCashIn}
					onCashOut={onCashOut}
					onClose={() => setIsCashFlowModalOpen(false)}
				/>
			)}

			{isCashShiftOpen && (
				<CashShiftClosingModal
					isOpen={isCashShiftOpen}
					onClose={onToggleCashShift}
					shiftNumber={shiftNumber}
					cashierFullName={paymentFiscalCashierName || undefined}
					cashInDrawerRub={cashInDrawerRub}
					incomeElectronicRub={cardSumRub}
					incomeSbpRub={sbpSumRub}
					advanceOffsetRub={advanceOffsetRub}
					onShiftClosed={async () => {
						await onCloseShift();
						onToggleCashShift();
					}}
				/>
			)}
		</>
	);
}
