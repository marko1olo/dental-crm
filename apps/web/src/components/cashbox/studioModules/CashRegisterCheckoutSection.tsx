/**
 * apps/web/src/components/cashbox/studioModules/CashRegisterCheckoutSection.tsx
 *
 * Dedicated Checkout & Payment Tab Section for CashRegisterStudioModal.
 * Strictly BigInt integer kopecks without float drift (Mandates 8e, 8n, 8am, 8ap, 8bf, 8bm).
 */

import React from "react";
import type { MixedReceiptLineInputSchemaType, WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../i18n/formatDisplayMoney.js";
import type {
	CashboxTenderType,
	ClientPayerType,
	CashChangeResult,
} from "../cashRegisterCatalogData.js";
import {
	usePatientPastDebtKopecks,
	type AppliedDmsSplitKopecks,
} from "./useCashRegisterStudioState.js";
import {
	CheckoutDiscountAndPayerControls,
	CheckoutPaymentMethods,
	CheckoutSplitPaymentPanel,
	CheckoutFiscalReceiptOptions,
	CheckoutMixedVatPreviewPanel,
	CashRegisterPatientAdvancePanel,
} from "./checkout/index.js";
import { useAppStore } from "../../../store/appStore";
import { formatPhoneNumber } from "../../../utils/inputSanitation";
import type { SbpPaymentSuccessResult } from "../../billing/sbp/sbpTypes.js";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";

export interface CashRegisterCheckoutSectionProps {
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly patientPhone?: string | undefined;
	readonly patientAllergies?: unknown;
	readonly doctorFullName?: string | undefined;
	readonly serviceTitle?: string | undefined;
	readonly patientDepositKopecks?: bigint | undefined;
	readonly patientFamilyBalanceKopecks?: bigint | undefined;
	readonly pastDebtKopecks?: bigint | undefined;
	readonly patientFamilyGroupId?: string | null | undefined;
	readonly patientFamilyGroupName?: string | null | undefined;
	readonly onRefreshPatientBalance?: (() => void) | undefined;
	readonly visitId?: string | undefined;
	readonly effectiveTotalKopecks: bigint;
	readonly baseDueKopecks: bigint;
	readonly isFreeCheckoutAmountEditable?: boolean | undefined;
	readonly onChangeBaseDueKopecks?: ((next: bigint | null) => void) | undefined;
	readonly isWarranty: boolean;
	readonly setIsWarranty: (val: boolean) => void;
	readonly discountPercent: number;
	readonly setDiscountPercent: (val: number) => void;
	readonly payerType: ClientPayerType;
	readonly setPayerType: (val: ClientPayerType) => void;
	readonly buyerInn: string;
	readonly setBuyerInn: (val: string) => void;
	readonly method: CashboxTenderType;
	readonly setMethod: (val: CashboxTenderType) => void;
	readonly onOpenSplitPayment?: (() => void) | undefined;
	readonly cashReceivedKopecks: bigint;
	readonly setCashReceivedKopecks: (val: bigint) => void;
	readonly changeResult: CashChangeResult;
	readonly isSplitBalanced: boolean;
	readonly splitDiffKopecks: bigint;
	readonly splitCardKopecks: bigint;
	readonly setSplitCardKopecks: (val: bigint) => void;
	readonly splitCashKopecks: bigint;
	readonly setSplitCashKopecks: (val: bigint) => void;
	readonly splitSbpKopecks: bigint;
	readonly setSplitSbpKopecks: (val: bigint) => void;
	readonly splitDepositKopecks: bigint;
	readonly setSplitDepositKopecks: (val: bigint) => void;
	readonly splitBonusKopecks?: bigint | undefined;
	readonly setSplitBonusKopecks?: ((val: bigint) => void) | undefined;
	readonly splitCertKopecks?: bigint | undefined;
	readonly setSplitCertKopecks?: ((val: bigint) => void) | undefined;
	readonly patientBonusPoints?: number | undefined;
	readonly splitCashReceivedKopecks: bigint;
	readonly setSplitCashReceivedKopecks: (val: bigint) => void;
	readonly splitCashChange: CashChangeResult | null;
	readonly handleBalanceSplit: (field: "cash" | "card" | "sbp" | "deposit" | "bonus" | "certificate") => void;
	readonly installmentMonths: 3 | 6 | 12;
	readonly setInstallmentMonths: (val: 3 | 6 | 12) => void;
	readonly fiscalize: boolean;
	readonly setFiscalize: (val: boolean) => void;
	readonly printFormat: string;
	readonly setPrintFormat: (val: string) => void;
	readonly onExecutePayment: (sbpResult?: SbpPaymentSuccessResult) => void;
	readonly certificateNumber?: string | undefined;
	readonly setCertificateNumber?: ((val: string) => void) | undefined;
	readonly appliedDmsSplit?: AppliedDmsSplitKopecks | null | undefined;
	readonly invoiceId?: string | undefined;
	readonly orderId?: string | undefined;
	readonly clinicId?: string | undefined;
	readonly receiptItems?: readonly MixedReceiptLineInputSchemaType[] | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const CashRegisterCheckoutSection: React.FC<CashRegisterCheckoutSectionProps> = ({
	patientId,
	patientName,
	patientPhone,
	patientAllergies,
	doctorFullName,
	serviceTitle,
	patientDepositKopecks = 0n,
	patientFamilyBalanceKopecks = 0n,
	pastDebtKopecks,
	patientFamilyGroupId,
	patientFamilyGroupName,
	onRefreshPatientBalance,
	visitId,
	effectiveTotalKopecks,
	baseDueKopecks,
	isFreeCheckoutAmountEditable = false,
	onChangeBaseDueKopecks,
	isWarranty,
	setIsWarranty,
	discountPercent,
	setDiscountPercent,
	payerType,
	setPayerType,
	buyerInn,
	setBuyerInn,
	method,
	setMethod,
	onOpenSplitPayment,
	cashReceivedKopecks,
	setCashReceivedKopecks,
	changeResult,
	isSplitBalanced,
	splitDiffKopecks,
	splitCardKopecks,
	setSplitCardKopecks,
	splitCashKopecks,
	setSplitCashKopecks,
	splitSbpKopecks,
	setSplitSbpKopecks,
	splitDepositKopecks,
	setSplitDepositKopecks,
	splitBonusKopecks = 0n,
	setSplitBonusKopecks,
	splitCertKopecks = 0n,
	setSplitCertKopecks,
	patientBonusPoints = 0,
	splitCashReceivedKopecks,
	setSplitCashReceivedKopecks,
	splitCashChange,
	handleBalanceSplit,
	installmentMonths,
	setInstallmentMonths,
	fiscalize,
	setFiscalize,
	printFormat,
	setPrintFormat,
	onExecutePayment,
	certificateNumber,
	setCertificateNumber,
	appliedDmsSplit,
	invoiceId,
	orderId,
	clinicId,
	receiptItems,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
	};
	const zeroLabel = formatMinorDisplayMoney(0n, { ...moneyOpts, trimWholeFraction: true });
	const previewTenders = React.useMemo(() => {
		if (method === "split") {
			return {
				cashKopecks: splitCashKopecks,
				cardKopecks: splitCardKopecks,
				sbpKopecks: splitSbpKopecks,
				advanceKopecks: splitDepositKopecks + splitCertKopecks + splitBonusKopecks,
				creditKopecks: 0n,
			};
		}
		if (method === "cash") {
			return { cashKopecks: effectiveTotalKopecks, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n };
		}
		if (method === "sbp") {
			return { cashKopecks: 0n, cardKopecks: 0n, sbpKopecks: effectiveTotalKopecks, advanceKopecks: 0n, creditKopecks: 0n };
		}
		if (method === "deposit" || method === "certificate") {
			return { cashKopecks: 0n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: effectiveTotalKopecks, creditKopecks: 0n };
		}
		return { cashKopecks: 0n, cardKopecks: effectiveTotalKopecks, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n };
	}, [method, effectiveTotalKopecks, splitCashKopecks, splitCardKopecks, splitSbpKopecks, splitDepositKopecks, splitCertKopecks, splitBonusKopecks]);
	const effectivePastDebtKopecks = usePatientPastDebtKopecks({
		patientId,
		currentInvoiceId: invoiceId,
		currentVisitId: visitId,
		explicitPastDebtKopecks: pastDebtKopecks,
	});
	const [freeAmountDraft, setFreeAmountDraft] = React.useState("");
	const [freeAmountError, setFreeAmountError] = React.useState<string | undefined>(undefined);
	React.useEffect(() => {
		if (!isFreeCheckoutAmountEditable || isWarranty) {
			setFreeAmountDraft("");
			setFreeAmountError(undefined);
		} else if (baseDueKopecks === 0n && freeAmountDraft !== "") {
			setFreeAmountDraft("");
		}
	}, [isFreeCheckoutAmountEditable, isWarranty, invoiceId, patientId]);
	const allergiesList = Array.isArray(patientAllergies)
		? patientAllergies.filter(Boolean)
		: patientAllergies
			? [String(patientAllergies)]
			: [];

	return (
		<div className="space-y-1 sm:space-y-2 pb-4">
			{appliedDmsSplit && (
				<div
					className="p-3 rounded-xl border flex items-center justify-between gap-3 text-xs"
					style={{
						background: "var(--teal-surface)",
						borderColor: "var(--teal-border)",
						color: "var(--ink)",
					}}
					data-testid="cashbox-dms-split-badge"
				>
					<div className="flex items-center gap-2">
						<span className="font-bold text-[var(--primary-text)]">Полис ДМС:</span>
						<span>
							{appliedDmsSplit.insurerName || "Страховая компания"} покрывает{" "}
							<span className="dente-money font-sans tabular-nums">{formatMinorDisplayMoney(appliedDmsSplit.dmsKopecks, moneyOpts)}</span>
						</span>
						{appliedDmsSplit.letterNumber && (
							<span className="text-[var(--ink-muted)]">
								({appliedDmsSplit.letterNumber})
							</span>
						)}
					</div>
					<div className="font-semibold text-right">
						Доплата на кассе:{" "}
						<span className="dente-money font-bold font-sans tabular-nums text-[var(--primary-text)]">
							{formatMinorDisplayMoney(appliedDmsSplit.patientKopecks, moneyOpts)}
						</span>
					</div>
				</div>
			)}

			{patientName ? (
				<div className="py-1 px-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs">
					<div>
						<div className="font-semibold text-sm text-[var(--ink)] flex items-center gap-2">
							<span>{patientName}</span>
							{allergiesList.length > 0 && (
								<span
									className="text-[var(--warning-ink)] font-medium text-xs flex items-center gap-1"
									title="Аллергостатус пациента"
								>
									⚠️ Аллергия: {allergiesList.join(", ")}
								</span>
							)}
						</div>
						<div className="text-[var(--ink-muted)]">
							{patientPhone ? `${formatPhoneNumber(patientPhone)} · ` : ""}Врач: {doctorFullName || "не назначен"}
						</div>
					</div>
					<div className="text-right space-y-0.5">
						<div className="text-[var(--ink-muted)]">{serviceTitle || "Приём стоматолога"}</div>
						{patientId && patientId !== "pat-walkin" && effectivePastDebtKopecks > 0n && (
							<div className="flex flex-wrap items-center justify-end gap-1.5">
								<span
									className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--danger-soft)] border border-[var(--danger-line)]/40 text-[var(--danger-ink)] font-semibold"
									data-testid="cashbox-past-debt-badge"
								>
									<span>Долг:</span>
									<span className="dente-money font-sans tabular-nums">
										{formatMinorDisplayMoney(effectivePastDebtKopecks, moneyOpts)}
									</span>
								</span>
							</div>
						)}
					</div>
				</div>
			) : (
				<div
					className="py-1 px-2.5 rounded-xl bg-[var(--paper-soft)] border border-dashed border-[var(--line)] flex items-center justify-between gap-2 text-xs"
					data-testid="cashbox-empty-patient-state"
				>
					<div className="flex flex-wrap items-center gap-2 text-[var(--ink-muted)] min-w-0">
						<span>Выберите пациента или счёт для расчёта — без выбора оформим свободный чек кассы</span>
						{patientId && patientId !== "pat-walkin" && effectivePastDebtKopecks > 0n && (
							<span
								className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--danger-soft)] border border-[var(--danger-line)]/40 text-[var(--danger-ink)] font-semibold"
								data-testid="cashbox-past-debt-badge"
							>
								<span>Долг:</span>
								<span className="dente-money font-sans tabular-nums">
									{formatMinorDisplayMoney(effectivePastDebtKopecks, moneyOpts)}
								</span>
							</span>
						)}
					</div>
					<DenteButton
						variant="secondary"
						size="md"
						onClick={() => {
							if (typeof window !== "undefined") {
								useAppStore.getState().setOmnibarOpen(true);
							}
						}}
						className="text-xs font-medium max-md:min-h-[44px] max-md:h-11 shrink-0"
					>
						Выбрать пациента
					</DenteButton>
				</div>
			)}

			<CashRegisterPatientAdvancePanel
				patientId={patientId}
				patientName={patientName}
				doctorFullName={doctorFullName}
				visitId={visitId}
				invoiceId={invoiceId}
				serviceTitle={serviceTitle}
				effectiveTotalKopecks={effectiveTotalKopecks}
				patientDepositKopecks={patientDepositKopecks}
				patientFamilyBalanceKopecks={patientFamilyBalanceKopecks}
				pastDebtKopecks={effectivePastDebtKopecks}
				familyGroupId={patientFamilyGroupId}
				familyGroupName={patientFamilyGroupName}
				onRefreshBalance={onRefreshPatientBalance}
				currencyCode={effectiveCurrency}
				locale={effectiveLocale}
			/>

			<div className="py-1.5 px-2.5 sm:py-2.5 sm:px-3.5 rounded-xl sm:rounded-2xl bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col items-center justify-center text-center gap-1">
				<span className="text-xs font-semibold text-[var(--ink-muted)]">
					{isFreeCheckoutAmountEditable && !isWarranty ? "Сумма свободного чека" : "Сумма счёта к оплате"}
				</span>
				{isFreeCheckoutAmountEditable && !isWarranty && onChangeBaseDueKopecks ? (
					<div className="w-full max-w-[240px] flex flex-col items-center gap-1">
						<DenteInput
							type="text"
							inputMode={inputMeta.inputMode}
							value={freeAmountDraft}
							error={freeAmountError}
							onChange={(e) => {
								const raw = e.target.value;
								setFreeAmountDraft(raw);
								const parsed = parseNonNegativeMajorDraft(raw, effectiveCurrency);
								if (parsed.kind === "empty") {
									setFreeAmountError(undefined);
									onChangeBaseDueKopecks(null);
									return;
								}
								if (parsed.kind === "valid") {
									setFreeAmountError(undefined);
									onChangeBaseDueKopecks(parsed.minorUnits);
									return;
								}
								setFreeAmountError(
									effectiveCurrency === "RUB"
										? "Введите сумму цифрами, например 2 500"
										: `Введите сумму цифрами, например ${inputMeta.example}`,
								);
							}}
							placeholder={inputMeta.placeholder}
							rightSlot={
								<span
									aria-hidden="true"
									className="pr-2.5 text-base font-semibold text-[var(--ink-muted)] select-none"
								>
									{inputMeta.symbol}
								</span>
							}
							aria-label={`Сумма свободного чека (${inputMeta.symbol})`}
							data-testid="input-free-checkout-amount"
							className="text-center text-xl sm:text-2xl font-bold font-sans tabular-nums min-h-[44px] border-[var(--line-strong)] bg-[var(--paper)] text-[var(--ink)] placeholder:text-[var(--ink-muted)] placeholder:opacity-65"
						/>
						<span className="sr-only" data-testid="display-total-amount-due">
							{formatMinorDisplayMoney(effectiveTotalKopecks, moneyOpts)}
						</span>
					</div>
				) : (
					<div
						className="dente-money text-lg sm:text-3xl font-bold font-sans tabular-nums text-[var(--ink)] tracking-tight leading-none mt-0.5"
						data-testid="checkout-total-amount"
					>
						<span data-testid="display-total-amount-due">{formatMinorDisplayMoney(effectiveTotalKopecks, moneyOpts)}</span>
					</div>
				)}
				{isWarranty ? (
					<div className="mt-1 px-3 py-0.5 rounded-full bg-[var(--success-soft)] text-[var(--success-ink)] border border-[var(--success-line)] text-xs font-bold">
						100% Гарантийный расчёт врача ({zeroLabel}) · Чек не пробивается
					</div>
				) : effectiveTotalKopecks === 0n ? (
					<div className="text-xs text-[var(--ink-muted)] mt-0 sm:mt-0.5">
						{isFreeCheckoutAmountEditable
							? "Введите сумму выше для оплаты"
							: invoiceId
								? "У счёта нулевая сумма — задайте цену в счёте или отметьте гарантию"
								: "Свободный чек кассы"}
					</div>
				) : (
					<div className="hidden sm:block text-xs text-[var(--ink-muted)] mt-0.5">
						Кассовый чек формируется после оплаты
					</div>
				)}
			</div>

			<CheckoutDiscountAndPayerControls
				isWarranty={isWarranty}
				setIsWarranty={setIsWarranty}
				discountPercent={discountPercent}
				setDiscountPercent={setDiscountPercent}
				setCashReceivedKopecks={setCashReceivedKopecks}
				setSplitCashKopecks={setSplitCashKopecks}
				setSplitCardKopecks={setSplitCardKopecks}
				setMethod={setMethod}
				payerType={payerType}
				setPayerType={setPayerType}
				buyerInn={buyerInn}
				setBuyerInn={setBuyerInn}
			/>

			<CheckoutPaymentMethods
				method={method}
				setMethod={setMethod}
				isWarranty={isWarranty}
				setIsWarranty={setIsWarranty}
				discountPercent={discountPercent}
				setDiscountPercent={setDiscountPercent}
				baseDueKopecks={baseDueKopecks}
				effectiveTotalKopecks={effectiveTotalKopecks}
				onOpenSplitPayment={onOpenSplitPayment}
				cashReceivedKopecks={cashReceivedKopecks}
				setCashReceivedKopecks={setCashReceivedKopecks}
				changeResult={changeResult}
				patientDepositKopecks={patientDepositKopecks}
				patientFamilyBalanceKopecks={patientFamilyBalanceKopecks}
				setSplitCardKopecks={setSplitCardKopecks}
				setSplitCashKopecks={setSplitCashKopecks}
				setSplitSbpKopecks={setSplitSbpKopecks}
				setSplitDepositKopecks={setSplitDepositKopecks}
				installmentMonths={installmentMonths}
				setInstallmentMonths={setInstallmentMonths}
				onExecutePayment={onExecutePayment}
				invoiceId={invoiceId}
				orderId={orderId}
				patientId={patientId}
				patientName={patientName}
				certificateNumber={certificateNumber}
				setCertificateNumber={setCertificateNumber}
				currencyCode={effectiveCurrency}
				locale={effectiveLocale}
			/>

			{method === "split" && (
				<CheckoutSplitPaymentPanel
					effectiveTotalKopecks={effectiveTotalKopecks}
					isSplitBalanced={isSplitBalanced}
					splitDiffKopecks={splitDiffKopecks}
					splitCardKopecks={splitCardKopecks}
					setSplitCardKopecks={setSplitCardKopecks}
					splitCashKopecks={splitCashKopecks}
					setSplitCashKopecks={setSplitCashKopecks}
					splitSbpKopecks={splitSbpKopecks}
					setSplitSbpKopecks={setSplitSbpKopecks}
					splitDepositKopecks={splitDepositKopecks}
					setSplitDepositKopecks={setSplitDepositKopecks}
					splitBonusKopecks={splitBonusKopecks}
					setSplitBonusKopecks={setSplitBonusKopecks}
					splitCertificateKopecks={splitCertKopecks}
					setSplitCertificateKopecks={setSplitCertKopecks}
					certificateNumber={certificateNumber}
					setCertificateNumber={setCertificateNumber}
					patientBonusPoints={patientBonusPoints}
					splitCashReceivedKopecks={splitCashReceivedKopecks}
					setSplitCashReceivedKopecks={setSplitCashReceivedKopecks}
					splitCashChange={splitCashChange}
					handleBalanceSplit={handleBalanceSplit}
					patientDepositKopecks={patientDepositKopecks}
					patientFamilyBalanceKopecks={patientFamilyBalanceKopecks}
					currencyCode={effectiveCurrency}
					locale={effectiveLocale}
				/>
			)}

			<CheckoutMixedVatPreviewPanel
				effectiveTotalKopecks={effectiveTotalKopecks}
				fiscalize={fiscalize && !isWarranty}
				serviceTitle={serviceTitle}
				clinicId={clinicId}
				receiptItems={receiptItems}
				tenders={previewTenders}
			/>

			<CheckoutFiscalReceiptOptions
				fiscalize={fiscalize}
				setFiscalize={setFiscalize}
				printFormat={printFormat}
				setPrintFormat={setPrintFormat}
			/>
		</div>
	);
};
