/**
 * apps/web/src/components/cashbox/studioModules/checkout/CheckoutPaymentMethods.tsx
 *
 * Dedicated Payment Method Selection & Tender Detail Panels for CashRegisterCheckoutSection.
 * Strictly integer kopecks (BigInt) without float drift (Mandates 8e, 8n, 8am, 8ap, 8bm).
 */

import React, { useEffect, useRef, useState } from "react";
import { CreditCard, Gift, ShieldCheck, Wallet } from "lucide-react";
import { majorToMinorUnits, minorToMajorNumber, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext.js";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../../i18n/formatDisplayMoney.js";
import { useIsMobile } from "../../../../hooks/useIsMobile.js";
import { requireSafeKopecksNumber } from "../../../../utils/strictNumberParsing.js";
import { DenteButton } from "../../../ui/DenteButton.js";
import { DenteInput } from "../../../ui/DenteInput.js";
import { scrollElementIntoLocalContainer } from "../../../../utils/localScroll";
import {
	type CashboxTenderType,
	type CashChangeResult,
	CASHBOX_TENDER_PRESETS,
	CASH_STUDIO_QUICK_BILLS,
	formatMinorUnitsForInput,
	rubToKopecks,
} from "../../cashRegisterCatalogData.js";
import { SbpDynamicQrCard } from "../../../billing/SbpDynamicQrCard.js";
import type { SbpPaymentSuccessResult } from "../../../billing/sbp/sbpTypes.js";

export interface CashQuickBillState {
	readonly cashReceivedKopecks: bigint;
	readonly hasManualCashEntry: boolean;
}

/**
 * Накопительный расчёт внесённых купюр в кассе (BigInt копейки):
 * пока стоит автозаполненное «Без сдачи» (!hasManualCashEntry), первое нажатие
 * начинает набор купюр с номинала; каждое следующее — прибавляет к сумме.
 */
export function computeQuickBillCashTransition(
	state: CashQuickBillState,
	nominalRub: number,
	currencyCode?: WorldCurrencyCode | undefined,
): CashQuickBillState {
	const billKopecks =
		currencyCode && currencyCode !== "RUB"
			? majorToMinorUnits(nominalRub, currencyCode)
			: rubToKopecks(nominalRub);
	if (billKopecks <= 0n) {
		return state;
	}
	if (!state.hasManualCashEntry) {
		return {
			cashReceivedKopecks: billKopecks,
			hasManualCashEntry: true,
		};
	}
	return {
		cashReceivedKopecks: state.cashReceivedKopecks + billKopecks,
		hasManualCashEntry: true,
	};
}

export interface MethodSwitchTransitionResult {
	readonly nextIsWarranty: boolean;
	readonly nextDiscountPercent: number;
	readonly resetManualCashEntry: boolean;
	readonly nextCashReceivedKopecks?: bigint | undefined;
	readonly nextSplitCardKopecks?: bigint | undefined;
	readonly shouldResetOtherSplits: boolean;
}

/**
 * Детерминированный переход состояния при смене способа оплаты в кассе.
 * Гарантирует использование effectiveTotalKopecks (с учётом скидки) вместо baseDueKopecks.
 */
export function computeMethodSwitchCheckoutTransition(params: {
	readonly nextMethod: CashboxTenderType;
	readonly isWarranty: boolean;
	readonly discountPercent: number;
	readonly baseDueKopecks: bigint;
	readonly effectiveTotalKopecks: bigint;
}): MethodSwitchTransitionResult {
	const { nextMethod, isWarranty, discountPercent, baseDueKopecks, effectiveTotalKopecks } = params;
	if (nextMethod === "warranty") {
		return {
			nextIsWarranty: true,
			nextDiscountPercent: 100,
			resetManualCashEntry: true,
			nextCashReceivedKopecks: 0n,
			shouldResetOtherSplits: false,
		};
	}
	const resetFromWarranty = isWarranty || discountPercent === 100;
	const nextEffectiveDueKopecks = resetFromWarranty ? baseDueKopecks : effectiveTotalKopecks;
	if (nextMethod === "cash") {
		return {
			nextIsWarranty: false,
			nextDiscountPercent: resetFromWarranty ? 0 : discountPercent,
			resetManualCashEntry: true,
			nextCashReceivedKopecks: nextEffectiveDueKopecks,
			shouldResetOtherSplits: false,
		};
	}
	if (nextMethod === "split") {
		return {
			nextIsWarranty: false,
			nextDiscountPercent: resetFromWarranty ? 0 : discountPercent,
			resetManualCashEntry: false,
			nextSplitCardKopecks: nextEffectiveDueKopecks,
			shouldResetOtherSplits: true,
		};
	}
	return {
		nextIsWarranty: false,
		nextDiscountPercent: resetFromWarranty ? 0 : discountPercent,
		resetManualCashEntry: false,
		shouldResetOtherSplits: false,
	};
}

export function shouldSyncAutoCashReceived(params: {
	readonly method: CashboxTenderType;
	readonly hasManualCashEntry: boolean;
	readonly isWarranty: boolean;
	readonly cashReceivedKopecks: bigint;
	readonly effectiveTotalKopecks: bigint;
}): boolean {
	return (
		params.method === "cash" &&
		!params.hasManualCashEntry &&
		!params.isWarranty &&
		params.cashReceivedKopecks !== params.effectiveTotalKopecks
	);
}

export interface CheckoutPaymentMethodsProps {
	readonly method: CashboxTenderType;
	readonly setMethod: (val: CashboxTenderType) => void;
	readonly isWarranty: boolean;
	readonly setIsWarranty: (val: boolean) => void;
	readonly discountPercent: number;
	readonly setDiscountPercent: (val: number) => void;
	readonly baseDueKopecks: bigint;
	readonly effectiveTotalKopecks: bigint;
	readonly onOpenSplitPayment?: (() => void) | undefined;
	readonly cashReceivedKopecks: bigint;
	readonly setCashReceivedKopecks: (val: bigint) => void;
	readonly changeResult: CashChangeResult;
	readonly patientDepositKopecks?: bigint | undefined;
	readonly patientFamilyBalanceKopecks?: bigint | undefined;
	readonly setSplitCardKopecks: (val: bigint) => void;
	readonly setSplitCashKopecks: (val: bigint) => void;
	readonly setSplitSbpKopecks: (val: bigint) => void;
	readonly setSplitDepositKopecks: (val: bigint) => void;
	readonly installmentMonths: 3 | 6 | 12;
	readonly setInstallmentMonths: (val: 3 | 6 | 12) => void;
	readonly onExecutePayment: (sbpResult?: SbpPaymentSuccessResult) => void;
	readonly invoiceId?: string | undefined;
	readonly orderId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly certificateNumber?: string | undefined;
	readonly setCertificateNumber?: ((val: string) => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const CheckoutPaymentMethods: React.FC<CheckoutPaymentMethodsProps> = ({
	method,
	setMethod,
	isWarranty,
	setIsWarranty,
	discountPercent,
	setDiscountPercent,
	baseDueKopecks,
	effectiveTotalKopecks,
	onOpenSplitPayment,
	cashReceivedKopecks,
	setCashReceivedKopecks,
	changeResult,
	patientDepositKopecks = 0n,
	patientFamilyBalanceKopecks = 0n,
	setSplitCardKopecks,
	setSplitCashKopecks,
	setSplitSbpKopecks,
	setSplitDepositKopecks,
	installmentMonths,
	setInstallmentMonths,
	onExecutePayment,
	invoiceId,
	orderId,
	patientId,
	patientName,
	certificateNumber,
	setCertificateNumber,
	currencyCode,
	locale,
}) => {
	const isCompactScreen = useIsMobile(640);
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
	const availableBalanceKopecks = patientDepositKopecks + patientFamilyBalanceKopecks;
	const [cashReceivedDraft, setCashReceivedDraft] = useState<string | null>(null);
	const [cashReceivedError, setCashReceivedError] = useState<string | undefined>(undefined);
	const [hasManualCashEntry, setHasManualCashEntry] = useState<boolean>(false);
	const cashReceivedDisplay = cashReceivedDraft ?? formatMinorUnitsForInput(cashReceivedKopecks, effectiveCurrency);
	const cashPanelRef = useRef<HTMLDivElement | null>(null);
	const isSecondaryMethod = method !== "cash" && method !== "card" && method !== "sbp";
	const [showMoreMethods, setShowMoreMethods] = useState(() => isSecondaryMethod);

	useEffect(() => {
		if (method === "cash" && cashPanelRef.current) {
			scrollElementIntoLocalContainer(cashPanelRef.current, { block: "nearest", behavior: "auto" });
		}
	}, [method]);

	useEffect(() => {
		setHasManualCashEntry(false);
		setCashReceivedDraft(null);
		setCashReceivedError(undefined);
	}, [invoiceId]);

	useEffect(() => {
		if (
			shouldSyncAutoCashReceived({
				method,
				hasManualCashEntry,
				isWarranty,
				cashReceivedKopecks,
				effectiveTotalKopecks,
			})
		) {
			setCashReceivedDraft(null);
			setCashReceivedError(undefined);
			setCashReceivedKopecks(effectiveTotalKopecks);
		}
	}, [
		method,
		hasManualCashEntry,
		isWarranty,
		effectiveTotalKopecks,
		cashReceivedKopecks,
		setCashReceivedKopecks,
	]);
	const primaryMethods = CASHBOX_TENDER_PRESETS.filter(
		(t) => t.id === "cash" || t.id === "card" || t.id === "sbp",
	);
	const secondaryMethods = CASHBOX_TENDER_PRESETS.filter(
		(t) => t.id !== "cash" && t.id !== "card" && t.id !== "sbp",
	);

	const renderMethodButton = (t: (typeof CASHBOX_TENDER_PRESETS)[number]) => (
		<DenteButton
			key={t.id}
			variant="secondary"
			size="md"
			data-testid={`btn-tender-${t.id}`}
			onClick={() => {
				setMethod(t.id);
				const transition = computeMethodSwitchCheckoutTransition({
					nextMethod: t.id,
					isWarranty,
					discountPercent,
					baseDueKopecks,
					effectiveTotalKopecks,
				});
				if (transition.nextIsWarranty !== isWarranty) {
					setIsWarranty(transition.nextIsWarranty);
				}
				if (transition.nextDiscountPercent !== discountPercent) {
					setDiscountPercent(transition.nextDiscountPercent);
				}
				if (transition.resetManualCashEntry) {
					setHasManualCashEntry(false);
					setCashReceivedDraft(null);
					setCashReceivedError(undefined);
				}
				if (transition.nextCashReceivedKopecks !== undefined) {
					setCashReceivedKopecks(transition.nextCashReceivedKopecks);
				}
				if (transition.nextSplitCardKopecks !== undefined) {
					setSplitCardKopecks(transition.nextSplitCardKopecks);
				}
				if (transition.shouldResetOtherSplits) {
					setSplitCashKopecks(0n);
					setSplitSbpKopecks(0n);
					setSplitDepositKopecks(0n);
					onOpenSplitPayment?.();
				}
			}}
			className={`px-2.5 sm:px-3 max-md:min-h-[44px] max-md:h-11 md:min-h-[36px] md:h-9 rounded-xl justify-center text-xs font-semibold [&>span]:overflow-visible ${
				method === t.id
					? "dente-pill-active"
					: ""
			}`}
		>
			{isCompactScreen
				? t.shortLabel || t.label
				: t.id === "warranty"
					? `Гарантия 100% (${zeroLabel})`
					: t.label}
		</DenteButton>
	);

	return (
		<>
			<div className="space-y-1 sm:space-y-1.5">
				<div className="flex items-center justify-between">
					<span className="text-xs font-semibold text-[var(--ink-muted)]">
						Способ оплаты
					</span>
					{onOpenSplitPayment && (
						<DenteButton
							variant="ghost"
							size="sm"
							data-testid="link-open-split-payment"
							onClick={onOpenSplitPayment}
							className="text-xs text-[var(--primary-text)] font-semibold h-auto min-h-0 max-md:min-h-[44px] px-1.5 py-0.5"
						>
							Разделить платёж
						</DenteButton>
					)}
				</div>
				<div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2">
					{primaryMethods.map(renderMethodButton)}
					<DenteButton
						variant="secondary"
						size="md"
						data-testid="btn-toggle-more-tenders"
						onClick={() => setShowMoreMethods((prev) => !prev)}
						className={`px-2.5 sm:px-3 max-md:min-h-[44px] max-md:h-11 md:min-h-[36px] md:h-9 rounded-xl justify-center text-xs font-medium [&>span]:overflow-visible ${
							showMoreMethods || isSecondaryMethod
								? "border-[var(--teal-border)] text-[var(--primary-text)]"
								: "text-[var(--ink-muted)]"
						}`}
					>
						{showMoreMethods
							? isCompactScreen
								? "Скрыть"
								: "Скрыть способы"
							: isCompactScreen
								? "Частями"
								: "Частями, депозит"}
					</DenteButton>
				</div>

				{showMoreMethods && (
					<div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 sm:gap-2 pt-0.5">
						{secondaryMethods.map(renderMethodButton)}
					</div>
				)}
			</div>

			{method === "card" && (
				<div className="py-1 px-2.5 sm:py-1.5 sm:px-3 rounded-xl border border-[var(--line-subtle)] bg-[var(--paper-soft)] flex items-center gap-2 text-xs text-[var(--ink-muted)]" data-testid="card-pos-panel">
					<CreditCard className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<span>Оплата картой через терминал</span>
				</div>
			)}

			{method === "sbp" && (
				<div className="space-y-2" data-testid="sbp-qr-embedded-container">
					<SbpDynamicQrCard
						sumRub={minorToMajorNumber(requireSafeKopecksNumber(effectiveTotalKopecks, "effectiveTotalKopecks"), effectiveCurrency)}
						invoiceId={invoiceId}
						orderId={orderId}
						patientId={patientId}
						patientName={patientName}
						onPaymentSuccess={onExecutePayment}
					/>
				</div>
			)}

			{method === "installment" && (
				<div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-3" data-testid="installment-tender-panel">
					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
							<span className="text-xs font-bold text-[var(--ink)]">Беспроцентная рассрочка 0% для пациента</span>
						</div>
						<span className="text-xs font-bold text-[var(--success-ink)]">{zeroLabel} переплаты</span>
					</div>
					<p className="text-xs text-[var(--ink-muted)]">
						Клиника компенсирует банковскую комиссию. Пациент оплачивает лечение равными частями без переплаты.
					</p>
					<div className="grid grid-cols-3 gap-2">
						{([3, 6, 12] as const).map((m) => {
							const monthlyKop = effectiveTotalKopecks / BigInt(m);
							return (
								<DenteButton
									key={m}
									variant="secondary"
									size="lg"
									onClick={() => setInstallmentMonths(m)}
									className={`!h-auto p-2.5 rounded-xl flex-col items-center justify-center text-center whitespace-normal [&>span]:flex [&>span]:flex-col [&>span]:items-center ${
										installmentMonths === m
											? "dente-pill-active"
											: ""
									}`}
								>
									<span className="text-xs font-semibold">{m} месяцев</span>
									<span className="text-sm font-bold font-sans tabular-nums mt-0.5">
										{formatMinorDisplayMoney(monthlyKop, moneyOpts)}/мес
									</span>
								</DenteButton>
							);
						})}
					</div>
					<div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] flex items-center justify-between text-xs gap-2">
						<span className="text-[var(--ink-muted)]">Условия зависят от подключённого банка</span>
						<span className="text-xs font-semibold text-[var(--primary-text)]">Оформление онлайн</span>
					</div>
				</div>
			)}

			{method === "warranty" && (
				<div className="p-4 rounded-xl border border-[var(--success-line)] bg-[var(--success-soft)] space-y-2" data-testid="warranty-tender-panel">
					<div className="flex items-center gap-2 text-[var(--success-ink)] font-bold text-sm">
						<ShieldCheck className="w-4 h-4 shrink-0" />
						<span>100% Гарантийная переделка врача</span>
					</div>
					<p className="text-xs text-[var(--ink)] leading-relaxed">
						Сумма счёта составляет <strong>{zeroLabel}</strong> (скидка 100%). При гарантийном приёме чек не пробивается.
						В медицинской карте и журнале оплат фиксируется отметка о гарантийном приёме без финансовых списаний.
					</p>
				</div>
			)}

			{method === "deposit" && (
				<div className="p-3.5 sm:p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2" data-testid="deposit-tender-panel">
					<div className="flex items-center justify-between gap-2">
						<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-2">
							<Wallet className="w-4 h-4 text-[var(--warning-ink)] shrink-0" />
							<span>Списание с баланса / депозита</span>
						</span>
						<span className="text-xs font-sans tabular-nums font-bold text-[var(--success-ink)]">
							Доступно: {formatMinorDisplayMoney(availableBalanceKopecks, moneyOpts)}
						</span>
					</div>
					<p className="text-xs text-[var(--ink-muted)]">
						Средства будут автоматически списаны с персонального аванса пациента или общего семейного счёта.
					</p>
				</div>
			)}

			{method === "certificate" && (
				<div className="p-3.5 sm:p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2.5" data-testid="certificate-tender-panel">
					<div className="flex items-center justify-between gap-2">
						<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-2">
							<Gift className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
							<span>Оплата подарочным сертификатом клиники</span>
						</span>
						<span className="h-6 px-2 text-xs font-medium rounded-full inline-flex items-center bg-[var(--paper)] border border-[var(--line)] text-[var(--ink-muted)] shrink-0">
							Зачёт аванса
						</span>
					</div>
					<p className="text-xs text-[var(--ink-muted)]">
						Введите 16-значный номер сертификата (алгоритм Луна). Сумма зачёта списывается с номинала сертификата.
					</p>
					<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
						<DenteInput
							type="text"
							data-testid="input-cashbox-certificate-number"
							value={certificateNumber || ""}
							onChange={(e) => setCertificateNumber?.(e.target.value)}
							placeholder="7701-XXXX-XXXX-XXXX"
							maxLength={19}
							className="font-mono tracking-wide"
							aria-label="Номер подарочного сертификата"
						/>
					</div>
				</div>
			)}

			{method === "cash" && (
				<div ref={cashPanelRef} className="p-2.5 sm:p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2" data-testid="cash-tender-panel">
					<div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1.5 sm:gap-2">
						<span className="text-xs font-bold text-[var(--ink)]">Быстрые суммы:</span>
						<div className="grid grid-cols-4 sm:flex sm:flex-wrap gap-1.5 w-full sm:w-auto">
							{CASH_STUDIO_QUICK_BILLS.map((nom) => (
								<DenteButton
									key={nom}
									variant="secondary"
									size="md"
									data-testid={`btn-cash-${nom}`}
									onClick={() => {
										const nextState = computeQuickBillCashTransition(
											{ cashReceivedKopecks, hasManualCashEntry },
											nom,
											effectiveCurrency,
										);
										setCashReceivedDraft(null);
										setCashReceivedError(undefined);
										setHasManualCashEntry(nextState.hasManualCashEntry);
										setCashReceivedKopecks(nextState.cashReceivedKopecks);
									}}
									className="px-1.5 sm:px-2.5 max-md:min-h-[44px] max-md:h-11 md:min-h-[36px] md:h-9 rounded-xl text-[11px] sm:text-xs font-semibold font-sans tabular-nums justify-center [&>span]:overflow-visible"
								>
									{isCompactScreen ? `+${nom}` : `+${nom} ${inputMeta.symbol}`}
								</DenteButton>
							))}
							<DenteButton
								variant="secondary"
								size="md"
								data-testid="btn-cash-exact"
								onClick={() => {
									setHasManualCashEntry(false);
									setCashReceivedDraft(null);
									setCashReceivedError(undefined);
									setCashReceivedKopecks(effectiveTotalKopecks);
								}}
								className="px-1.5 sm:px-2.5 max-md:min-h-[44px] max-md:h-11 md:min-h-[36px] md:h-9 rounded-xl text-[11px] sm:text-xs font-semibold justify-center [&>span]:overflow-visible"
							>
								{isCompactScreen ? "Точно" : "Без сдачи"}
							</DenteButton>
						</div>
					</div>
					<div className="flex items-center gap-3">
						<DenteInput
							type="text"
							inputMode={inputMeta.inputMode}
							data-testid="input-cash-received"
							value={cashReceivedDisplay}
							error={cashReceivedError}
							onChange={(e) => {
								const rawValue = e.target.value;
								const parsed = parseNonNegativeMajorDraft(rawValue, effectiveCurrency);
								if (parsed.kind === "empty") {
									setHasManualCashEntry(true);
									setCashReceivedDraft("");
									setCashReceivedError(undefined);
									setCashReceivedKopecks(0n);
									return;
								}
								if (parsed.kind === "valid") {
									setHasManualCashEntry(true);
									setCashReceivedDraft(rawValue);
									setCashReceivedError(undefined);
									setCashReceivedKopecks(parsed.minorUnits);
									return;
								}
								setCashReceivedDraft(rawValue);
								setCashReceivedError(
									effectiveCurrency === "RUB"
										? "Введите сумму цифрами, например 5 000"
										: `Введите сумму цифрами, например ${inputMeta.example}`,
								);
							}}
							containerClassName="!w-36"
							className="font-sans tabular-nums text-base font-bold"
							placeholder="Внесено"
							aria-label="Сумма внесённых наличных"
						/>
						<div className="text-sm font-sans tabular-nums">
							{changeResult.isSurplus && (
								<span className="text-[var(--success-ink)] font-bold" data-testid="display-cash-change">
									Сдача: {changeResult.formattedChange}
								</span>
							)}
							{changeResult.isExact && <span className="text-[var(--ink-muted)] font-sans font-medium">Без сдачи ✓</span>}
							{changeResult.isShortage && (
								<span className="text-[var(--danger-ink)] font-medium" data-testid="display-cash-shortage">
									Не хватает: {changeResult.formattedShortage}
								</span>
							)}
						</div>
					</div>
				</div>
			)}
		</>
	);
};
