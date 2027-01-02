/**
 * apps/web/src/components/cashbox/CashRegisterStudioModal.tsx
 *
 * Canonical Unified SSOT Cash Register Studio & Fiscal Terminal Modal.
 * Integer Kopeck Math (BigInt amountKopecks), live clinic KKT/OFD settings,
 * native Mobile Bottom Sheet Apple HIG, single Primary CTA var(--primary).
 */

import React from "react";
import { X, AlertTriangle } from "lucide-react";
import type { MixedReceiptLineInputSchemaType } from "@dental/shared";
import { DenteButton } from "../ui/DenteButton.js";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface.js";
import type { CashboxTenderType, CashRegisterStudioTab } from "./cashRegisterCatalogData.js";
import {
	useCashRegisterStudioState,
	CashRegisterStudioHeader,
	CashRegisterCheckoutSection,
	CashRegisterShiftSection,
	CashRegisterTapeSection,
	CashRegisterStudioFooter,
} from "./studioModules/index.js";

export interface ZReportSummaryPayload {
	readonly shiftNumber?: number | undefined;
	readonly zReportNumber?: string | undefined;
	readonly incomeTotalKopecks?: bigint | number | undefined;
	readonly cashInDrawerKopecks?: bigint | number | undefined;
	/** @deprecated Legacy ruble fallback */
	readonly incomeTotalRub?: number | undefined;
	/** @deprecated Legacy ruble fallback */
	readonly cashInDrawerRub?: number | undefined;
	readonly closedAt?: string | undefined;
	readonly [key: string]: unknown;
}

export interface CashRegisterStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialTab?: CashRegisterStudioTab | "reconciliation" | "drawer" | "history" | undefined;
	readonly mode?: "checkout" | "shift" | "studio" | undefined;
	readonly shiftId?: string | undefined;
	readonly shiftNumber?: number | undefined;
	readonly userRole?: string | null | undefined;
	readonly cashierFullName?: string | undefined;
	readonly cashierInn?: string | undefined;
	readonly clinicLegalName?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly kktRegNumber?: string | undefined;
	readonly ofdName?: string | undefined;
	readonly isShiftOpen?: boolean | undefined;
	readonly initialChangeFundKopecks?: bigint | number | undefined;
	readonly netRevenueKopecks?: bigint | number | undefined;
	readonly cashInDrawerKopecks?: bigint | number | undefined;
	readonly cardSumKopecks?: bigint | number | undefined;
	readonly sbpSumKopecks?: bigint | number | undefined;
	readonly advanceOffsetKopecks?: bigint | number | undefined;
	readonly totalDueKopecks?: bigint | number | undefined;
	readonly amountKopecks?: bigint | number | undefined;
	readonly patientDepositKopecks?: bigint | number | undefined;
	readonly patientFamilyBalanceKopecks?: bigint | number | undefined;
	readonly onOpenShiftAction?: (() => Promise<void> | void) | undefined;
	readonly onOpenShift?: (() => Promise<void> | void) | undefined;
	readonly onCloseShiftAction?: (() => Promise<void> | void) | undefined;
	readonly onCloseShift?: ((zReportSummary?: ZReportSummaryPayload) => Promise<void> | void) | undefined;
	readonly onPrintXReportAction?: (() => Promise<void> | void) | undefined;
	readonly onPrintXReport?: (() => Promise<void> | void) | undefined;
	readonly initialWarranty100?: boolean | undefined;
	readonly invoiceId?: string | undefined;
	readonly orderId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly clinicId?: string | undefined;
	readonly receiptItems?: readonly MixedReceiptLineInputSchemaType[] | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly patientPhone?: string | undefined;
	readonly patientAllergies?: unknown;
	readonly patientBonusPoints?: number | undefined;
	readonly doctorFullName?: string | undefined;
	readonly serviceTitle?: string | undefined;
	readonly defaultMethod?: CashboxTenderType | undefined;
	readonly initialPaymentMethod?: CashboxTenderType | undefined;
	readonly printFormat?: string | undefined;
	readonly onOpenSplitPayment?: (() => void) | undefined;
	readonly onSuccess?: ((result?: unknown) => void) | undefined;
	readonly onPaymentComplete?: (() => void) | undefined;
	readonly onConfirmPayment?: ((details?: unknown) => void) | undefined;
	readonly containerTestId?: string | undefined;
	readonly submitButtonTestId?: string | undefined;
	readonly title?: string | undefined;
}

export const CashRegisterStudioModal: React.FC<CashRegisterStudioModalProps> = (props) => {
	const {
		isOpen,
		shiftNumber = 1,
		cashierFullName = "",
		patientName,
		patientPhone,
		patientAllergies,
		doctorFullName,
		serviceTitle,
		containerTestId = "cash-register-studio-modal",
		submitButtonTestId = "btn-confirm-checkout-payment",
		title = "Касса и чеки",
	} = props;

	const state = useCashRegisterStudioState(props);
	const resolvedCashierName = cashierFullName.trim();
	const cashierSuffix = resolvedCashierName ? ` · ${resolvedCashierName}` : "";

	const effectiveShiftNumber = state.effectiveShiftNumber || shiftNumber;
	const isValidShiftNumber =
		typeof effectiveShiftNumber === "number" && Number.isFinite(effectiveShiftNumber) && effectiveShiftNumber > 0;
	const subtitle = !state.shiftStatusLoaded
		? `Касса${cashierSuffix}`
		: state.isShiftActive
			? isValidShiftNumber
				? `Смена №${effectiveShiftNumber} активна${cashierSuffix}`
				: `Смена активна${cashierSuffix}`
			: state.activeTab === "checkout"
				? `Приём оплаты${cashierSuffix}`
				: `Смена закрыта${cashierSuffix}`;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={state.handleClose}
			title={title}
			subtitle={subtitle}
			size="xl"
			mobilePresentation="bottom-sheet"
			initialFocus="surface"
			fillBody={true}
			testId={containerTestId}
			footer={
				<CashRegisterStudioFooter
					activeTab={state.activeTab}
					isShiftActive={state.isShiftActive}
					isSubmitting={state.isSubmitting}
					effectiveTotalKopecks={state.effectiveTotalKopecks}
					calculatedNetRevenueKopecks={state.calculatedNetRevenueKopecks}
					shiftNumber={effectiveShiftNumber}
					isWarranty={state.isWarranty}
					submitButtonTestId={submitButtonTestId}
					onClose={state.handleClose}
					onExecutePayment={state.handleExecutePayment}
					onToggleShift={state.handleToggleShift}
					onPrintXReport={state.handlePrintXReport}
					onCopyTape={state.handleCopyTape}
				/>
			}
		>
			<div className="flex flex-col flex-1 min-h-0 overflow-hidden">
				<div className="shrink-0 pb-2">
					<CashRegisterStudioHeader
						isShiftActive={state.isShiftActive}
						shiftNumber={effectiveShiftNumber}
						cashierFullName={resolvedCashierName}
						activeTab={state.activeTab}
						onTabChange={state.setActiveTab}
					/>
				</div>

				<div className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4 pb-6 pr-0.5">
				{state.errorMessage && (
					<div
						className="p-3.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-3 animate-in fade-in duration-150"
						style={{
							backgroundColor: "var(--danger-soft)",
							borderColor: "var(--danger)",
							color: "var(--danger)",
						}}
						role="alert"
						data-testid="cashbox-payment-error-alert"
					>
						<div className="flex items-start gap-2 min-w-0 flex-1">
							<AlertTriangle className="w-4 h-4 shrink-0 text-[var(--danger)] mt-0.5" />
							<div className="min-w-0 space-y-0.5">
								<div className="font-bold">Чек не пробит, деньги не списаны</div>
								<div className="break-words">{state.errorMessage}</div>
							</div>
						</div>
						<div className="flex items-center gap-1.5 shrink-0">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void state.handleExecutePayment()}
								data-testid="cashbox-payment-retry-btn"
							>
								Повторить
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => state.setErrorMessage(null)}
								className="p-1 rounded-lg hover:opacity-80 transition-opacity shrink-0 text-[var(--danger)]"
								aria-label="Закрыть ошибку"
								leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
							/>
						</div>
					</div>
				)}

				{state.activeTab === "checkout" && (
					<CashRegisterCheckoutSection
						patientId={props.patientId}
						patientName={patientName}
						patientPhone={patientPhone}
						patientAllergies={patientAllergies}
						doctorFullName={doctorFullName}
						serviceTitle={serviceTitle}
						patientDepositKopecks={state.patientDepositKopecks}
						patientFamilyBalanceKopecks={state.patientFamilyBalanceKopecks}
						patientFamilyGroupId={state.patientFamilyGroupId}
						patientFamilyGroupName={state.patientFamilyGroupName}
						onRefreshPatientBalance={state.refreshPatientBalance}
						visitId={props.visitId}
						effectiveTotalKopecks={state.effectiveTotalKopecks}
						baseDueKopecks={state.baseDueKopecks}
						// Keep !props.invoiceId: backend acquireLockAndReplayStage.ts:242-265 rejects 0n invoice payments
						// (when !isAdvanceDeposit) with 409 invoice_already_paid.
						isFreeCheckoutAmountEditable={state.rawBaseDueKopecks === 0n && !props.invoiceId && !state.appliedDmsSplit}
						onChangeBaseDueKopecks={state.setCustomBaseDueKopecks}
						isWarranty={state.isWarranty}
						setIsWarranty={state.setIsWarranty}
						discountPercent={state.discountPercent}
						setDiscountPercent={state.setDiscountPercent}
						payerType={state.payerType}
						setPayerType={state.setPayerType}
						buyerInn={state.buyerInn}
						setBuyerInn={state.setBuyerInn}
						method={state.method}
						setMethod={state.setMethod}
						onOpenSplitPayment={props.onOpenSplitPayment}
						cashReceivedKopecks={state.cashReceivedKopecks}
						setCashReceivedKopecks={state.setCashReceivedKopecks}
						changeResult={state.changeResult}
						isSplitBalanced={state.isSplitBalanced}
						splitDiffKopecks={state.splitDiffKopecks}
						splitCardKopecks={state.splitCardKopecks}
						setSplitCardKopecks={state.setSplitCardKopecks}
						splitCashKopecks={state.splitCashKopecks}
						setSplitCashKopecks={state.setSplitCashKopecks}
						splitSbpKopecks={state.splitSbpKopecks}
						setSplitSbpKopecks={state.setSplitSbpKopecks}
						splitDepositKopecks={state.splitDepositKopecks}
						setSplitDepositKopecks={state.setSplitDepositKopecks}
						splitBonusKopecks={state.splitBonusKopecks}
						setSplitBonusKopecks={state.setSplitBonusKopecks}
						splitCertKopecks={state.splitCertKopecks}
						setSplitCertKopecks={state.setSplitCertKopecks}
						patientBonusPoints={props.patientBonusPoints}
						splitCashReceivedKopecks={state.splitCashReceivedKopecks}
						setSplitCashReceivedKopecks={state.setSplitCashReceivedKopecks}
						splitCashChange={state.splitCashChange}
						handleBalanceSplit={state.handleBalanceSplit}
						installmentMonths={state.installmentMonths}
						setInstallmentMonths={state.setInstallmentMonths}
						fiscalize={state.fiscalize}
						setFiscalize={state.setFiscalize}
						printFormat={state.printFormat}
						setPrintFormat={state.setPrintFormat}
						certificateNumber={state.certificateNumber}
						setCertificateNumber={state.setCertificateNumber}
						onExecutePayment={state.handleExecutePayment}
						appliedDmsSplit={state.appliedDmsSplit}
						isShiftActive={state.isShiftActive}
						shiftStatusLoaded={state.shiftStatusLoaded}
						invoiceId={props.invoiceId}
						orderId={props.orderId}
						clinicId={props.clinicId}
						receiptItems={props.receiptItems}
					/>
				)}

				{state.activeTab === "shift" && (
					<CashRegisterShiftSection
						shiftNumber={effectiveShiftNumber}
						kktRegNumber={state.effectiveKktRegNumber}
						ofdName={state.effectiveOfdName}
						cashierFullName={resolvedCashierName || undefined}
						isShiftActive={state.isShiftActive}
						isSubmitting={state.isSubmitting}
						calculatedNetRevenueKopecks={state.calculatedNetRevenueKopecks}
						initialCashDrawerKopecks={state.initialCashDrawerKopecks}
						initialCardSumKopecks={state.initialCardSumKopecks}
						initialSbpSumKopecks={state.initialSbpSumKopecks}
						initialAdvanceSumKopecks={state.initialAdvanceSumKopecks}
						countedCashInput={state.countedCashInput}
						setCountedCashInput={state.setCountedCashInput}
						onToggleShift={state.handleToggleShift}
						clinicId={props.clinicId}
						patientId={props.patientId}
						patientName={patientName}
						visitId={props.visitId}
						invoiceId={props.invoiceId}
						shiftId={props.shiftId}
						userRole={props.userRole}
						fiscalMetaError={state.fiscalMetaError}
						onRetryFiscalMeta={state.retryLoadFiscalMeta}
					/>
				)}

				{state.activeTab === "tape" && (
					<CashRegisterTapeSection
						tapeText={state.tapeText}
						isCopied={state.isCopied}
						onCopyTape={state.handleCopyTape}
						operationsError={state.recentOperationsError}
						onRetryOperations={state.retryLoadRecentOperations}
						recentOperations={state.recentOperations}
					/>
				)}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};

export default CashRegisterStudioModal;
