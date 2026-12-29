import type React from "react";
import { useState } from "react";
import { rublesToKopecks } from "@dental/shared";
import { CashRegisterStudioModal } from "../../components/cashbox/CashRegisterStudioModal";
import { LoyaltyStudioModal } from "../../components/loyalty/LoyaltyStudioModal";
import { showToast } from "../../components/GlobalToast";
import { CashboxQuickCard } from "./CashboxQuickCard";
import type { FinanceViewState } from "./useFinanceView";

function readOptionalNumericProp(target: object | null, key: string): number | undefined {
	if (!target) return undefined;
	const value: unknown = Reflect.get(target, key);
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readNumericProp(target: object | null, key: string): number {
	return readOptionalNumericProp(target, key) ?? 0;
}

export type FinanceCashboxSectionState = Pick<
	FinanceViewState,
	| "effectivePatient"
	| "documentPatient"
	| "activePatient"
	| "paymentAmount"
	| "effectiveBillingSummary"
	| "isShiftOpen"
	| "shiftNumber"
	| "handleOpenShift"
	| "handleCloseShift"
	| "handlePrintXReport"
	| "paymentFiscalCashierName"
	| "dashboard"
	| "setPaymentAmount"
	| "loadDashboard"
> & {
	readonly pendingCheckout?: FinanceViewState["pendingCheckout"] | undefined;
	readonly markCheckoutSettled?: FinanceViewState["markCheckoutSettled"] | undefined;
	readonly debtBreakdown?: FinanceViewState["debtBreakdown"] | undefined;
	readonly setIsInvoicesOpen?: FinanceViewState["setIsInvoicesOpen"] | undefined;
};

export interface FinanceCashboxSectionProps {
	readonly s: FinanceCashboxSectionState;
}

export function FinanceCashboxSection({ s }: FinanceCashboxSectionProps): React.JSX.Element {
	const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
	const [isLoyaltyModalOpen, setIsLoyaltyModalOpen] = useState(false);

	const patient = s.effectivePatient ?? s.documentPatient ?? s.activePatient ?? null;
	const patientDepositRub = readOptionalNumericProp(patient, "depositRub");
	const patientFamilyBalanceRub = readOptionalNumericProp(patient, "familyBalanceRub");
	const patientLoyaltyPoints = readNumericProp(patient, "loyaltyPointsBalance");
	const summaryAmount = Number(s.paymentAmount) > 0 ? Number(s.paymentAmount) : (s.effectiveBillingSummary?.totalDueRub ?? 0);
	const patientName: string | null = patient?.fullName ?? null;

	const openPaymentModal = () => {
		setIsPaymentModalOpen(true);
	};

	return (
		<div className="finance-cashbox-container pb-2" data-testid="cash-shift-panel-container">
			<CashboxQuickCard
				summaryAmount={summaryAmount}
				patientName={patientName}
				hasPatient={Boolean(patient?.id)}
				selectedInvoiceNumber={s.pendingCheckout?.receiptNumber}
				debtBreakdown={s.debtBreakdown}
				onOpenInvoices={s.setIsInvoicesOpen ? () => s.setIsInvoicesOpen?.(true) : undefined}
				onOpenLoyaltyModal={() => {
					if (!patient?.id) {
						showToast("Бонусы и сертификаты доступны для выбранного пациента.", "info");
						return;
					}
					setIsLoyaltyModalOpen(true);
				}}
				onOpenPaymentModal={openPaymentModal}
			/>

			{isLoyaltyModalOpen && patient?.id && (
				<LoyaltyStudioModal
					key={patient.id}
					isOpen={isLoyaltyModalOpen}
					onClose={() => setIsLoyaltyModalOpen(false)}
					clinicName={s.dashboard?.clinicSettings?.profile?.clinicName ?? s.dashboard?.clinicName}
					patientId={patient.id}
					patientName={patientName ?? ""}
					contextLabel="Касса"
					initialPointsBalance={patientLoyaltyPoints}
					currentInvoiceAmountKop={rublesToKopecks(summaryAmount)}
					onRedeemSuccess={(redeemedPointsRub: number) => {
						if (typeof s.setPaymentAmount === "function" && summaryAmount > 0) {
							const nextAmt = Math.max(0, summaryAmount - redeemedPointsRub);
							s.setPaymentAmount(nextAmt.toString());
						}
					}}
				/>
			)}

			{isPaymentModalOpen && (
				<CashRegisterStudioModal
					key={s.pendingCheckout?.invoiceId || patient?.id || "cashbox-section"}
					isOpen={isPaymentModalOpen}
					mode="checkout"
					initialTab="checkout"
					containerTestId="cash-register-checkout-modal"
					submitButtonTestId="btn-confirm-checkout-payment"
					title="Касса · Оплата приёма"
					totalDueKopecks={rublesToKopecks(summaryAmount)}
					amountKopecks={rublesToKopecks(summaryAmount)}
					invoiceId={s.pendingCheckout?.invoiceId}
					visitId={s.pendingCheckout?.visitId}
					serviceTitle={
						s.pendingCheckout?.services
							?.map((srv) => srv.name || srv.title)
							.filter((val): val is string => Boolean(val && val.trim().length > 0))
							.join(", ") || undefined
					}
					defaultMethod="card"
					patientId={patient?.id || undefined}
					patientName={patientName || undefined}
					patientPhone={patient?.phone || undefined}
					patientDepositKopecks={patientDepositRub !== undefined ? rublesToKopecks(patientDepositRub) : undefined}
					patientFamilyBalanceKopecks={patientFamilyBalanceRub !== undefined ? rublesToKopecks(patientFamilyBalanceRub) : undefined}
					isShiftOpen={s.isShiftOpen}
					shiftNumber={s.shiftNumber}
					onOpenShiftAction={s.handleOpenShift}
					onCloseShiftAction={s.handleCloseShift}
					onPrintXReportAction={s.handlePrintXReport}
					cashierFullName={s.paymentFiscalCashierName || undefined}
					clinicLegalName={s.dashboard?.clinicSettings?.profile?.legalName ?? s.dashboard?.clinicSettings?.profile?.clinicName ?? s.dashboard?.clinicName ?? undefined}
					onClose={() => setIsPaymentModalOpen(false)}
					onSuccess={() => {
						setIsPaymentModalOpen(false);
						s.markCheckoutSettled?.(s.pendingCheckout?.invoiceId);
						void s.loadDashboard?.();
					}}
					onPaymentComplete={() => {
						setIsPaymentModalOpen(false);
						s.markCheckoutSettled?.(s.pendingCheckout?.invoiceId);
						void s.loadDashboard?.();
					}}
				/>
			)}
		</div>
	);
}
