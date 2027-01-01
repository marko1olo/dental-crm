import type { WorldCurrencyCode } from "@dental/shared";
import { Banknote, Check, CheckCircle2, CreditCard, Layers, Lightbulb, Plus, QrCode, Wallet } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import type { PaymentMethodTab } from "../../cashbox/cashRegisterSplitsData.js";
import type { ConsumablesReconciliationResult } from "../../odontogram/treatmentEstimatorReconciler";
import { DenteButton } from "../../ui";

export interface VisitBillingSummarySectionProps {
	isVisitPaid: boolean;
	paidTenderMethod: PaymentMethodTab;
	paidAmountRub: number;
	effectiveTotalDueRub: number;
	effectiveDepositRub: number;
	onOpenPaymentModal: (method: PaymentMethodTab) => void;
	consumablesReconciliation?: ConsumablesReconciliationResult | undefined;
	onAddAllUnbilledToBill?: (() => void) | undefined;
	canUseChairsidePos?: boolean | undefined;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
}

export const VisitBillingSummarySection: React.FC<VisitBillingSummarySectionProps> = ({
	isVisitPaid,
	paidTenderMethod,
	paidAmountRub,
	effectiveTotalDueRub,
	effectiveDepositRub,
	onOpenPaymentModal,
	consumablesReconciliation,
	onAddAllUnbilledToBill,
	canUseChairsidePos = true,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const zeroLabel = formatMajorDisplayMoney(0, moneyOpts);
	const depositLabel = formatMajorDisplayMoney(effectiveDepositRub, moneyOpts);
	const displayAmount = isVisitPaid
		? paidAmountRub || effectiveTotalDueRub
		: effectiveTotalDueRub;
	const hasPayableAmount = effectiveTotalDueRub > 0;
	const showChairsidePaymentControls = canUseChairsidePos && hasPayableAmount;

	const tenderMethodLabel =
		paidTenderMethod === "sbp_qr"
			? "QR-код СБП"
			: paidTenderMethod === "card_terminal"
				? "Банковская карта"
				: paidTenderMethod === "family_deposit"
					? "Депозит / аванс"
					: paidTenderMethod === "cash"
						? "Наличные"
						: paidTenderMethod === "split"
							? "Сплит-оплата (комбо)"
							: "Безналичный расчёт";

	const sectionTitle = canUseChairsidePos
		? hasPayableAmount || isVisitPaid
			? "Оплата приёма в кресле"
			: "Стоимость приёма"
		: "Смета оказанных услуг";

	const sectionSubtitle = isVisitPaid
		? `Платёж зафиксирован (${tenderMethodLabel})`
		: !hasPayableAmount
			? "Бесплатный или гарантийный приём — оплата не требуется"
			: canUseChairsidePos
				? "Расчёт сразу после приёма без ожидания на стойке"
				: "Счёт уйдёт на ресепшен после завершения приёма";

	return (
		<div
			className={`p-4 rounded-xl border transition-all ${
				isVisitPaid
					? "border-[var(--ok-border)] bg-[var(--ok-bg)]"
					: "border-[var(--line)] bg-[var(--paper-soft)]"
			}`}
			data-testid="chairside-pos-block"
		>
			<div
				className={`flex flex-col md:flex-row md:items-center justify-between gap-3 ${
					isVisitPaid || showChairsidePaymentControls || (!isVisitPaid && consumablesReconciliation?.hasUnbilled)
						? "pb-3 border-b border-[var(--line)]"
						: ""
				}`}
			>
				<div className="flex items-center gap-3">
					<div
						className={`flex items-center justify-center w-10 h-10 rounded-xl shrink-0 border ${
							isVisitPaid
								? "bg-[var(--paper)] text-[var(--ok-fg)] border-[var(--ok-border)] shadow-xs"
								: "bg-[var(--teal-surface)] text-[var(--teal-text)] border-[var(--line)]"
						}`}
					>
						{isVisitPaid ? <CheckCircle2 className="w-5 h-5 text-current shrink-0" /> : <CreditCard className="w-5 h-5 text-current shrink-0" />}
					</div>
					<div>
						<h4 className="text-sm font-bold text-[var(--ink)] flex items-center gap-2 flex-wrap">
							{sectionTitle}
							{isVisitPaid && (
								<span
									className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-[var(--paper)] text-[var(--ok-fg)] border border-[var(--ok-border)] whitespace-nowrap"
									data-testid="chairside-paid-badge"
								>
									<Check className="w-3 h-3 stroke-[3] text-current shrink-0" />
									Чек выдан
								</span>
							)}
						</h4>
						<p className="text-xs text-[var(--muted)]">{sectionSubtitle}</p>
					</div>
				</div>

				<div className="flex items-baseline md:items-end flex-col">
					<span className="text-xs text-[var(--muted)] font-medium">
						{isVisitPaid
							? "Оплаченная сумма:"
							: canUseChairsidePos
								? "Итого к оплате:"
								: "Сумма по смете:"}
					</span>
					<span
						className={`dente-money text-xl md:text-2xl font-black ${
							isVisitPaid ? "text-[var(--ok-fg)]" : "text-[var(--ink)]"
						}`}
						data-testid="chairside-total-due"
					>
						{formatMajorDisplayMoney(displayAmount, moneyOpts)}
					</span>
				</div>
			</div>

			{/* Детектив расходников (Leak-Proof Billing & Consumables Detective) */}
			{!isVisitPaid && consumablesReconciliation?.hasUnbilled && (
				<div
					className="mt-3 p-3 rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] text-xs flex flex-col md:flex-row md:items-center justify-between gap-2.5 animate-in fade-in duration-150"
					data-testid="unbilled-consumables-alert"
				>
					<div className="flex items-start md:items-center gap-2 min-w-0">
						<Lightbulb className="w-4 h-4 text-[var(--warn-fg)] shrink-0 mt-0.5 md:mt-0" />
						<div className="text-[var(--ink)] leading-snug">
							<span className="font-semibold text-[var(--warn-fg)]">
								В дневнике зафиксировано, но не включено в счёт:
							</span>{" "}
							<span className="text-[var(--ink)]">
								{consumablesReconciliation.unbilledItems
									.map((it) => `${it.matchedMarker} (${formatMajorDisplayMoney(it.priceRub, moneyOpts)})`)
									.join(", ")}
							</span>
						</div>
					</div>
					{onAddAllUnbilledToBill && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onAddAllUnbilledToBill}
							className="hover:border-[var(--primary)] whitespace-nowrap shrink-0"
							data-testid="add-unbilled-consumables-btn"
							title="Добавить все расходники в смету и чек"
							leftIcon={<Plus className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />}
						>
							<span>Добавить всё в счёт</span>
						</DenteButton>
					)}
				</div>
			)}

			{isVisitPaid ? (
				<div className="mt-3 flex items-center justify-between flex-wrap gap-2 pt-1 text-xs">
					<div className="flex items-center gap-2 text-[var(--ok-fg)] font-semibold">
						<CheckCircle2 className="w-4 h-4 text-current shrink-0" />
						<span>Оплата приёма принята · Чек сформирован и выдан</span>
					</div>
					{canUseChairsidePos && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onOpenPaymentModal(paidTenderMethod)}
							data-testid="chairside-view-receipt-btn"
						>
							Повторный чек и документы
						</DenteButton>
					)}
				</div>
			) : showChairsidePaymentControls ? (
				<div className="mt-3 space-y-2">
					<div className="flex items-center justify-between text-xs text-[var(--muted)] font-medium">
						<span>Способ оплаты у кресла:</span>
						{effectiveDepositRub > 0 && (
							<span className="text-[var(--ink)] font-semibold dente-money">
								Аванс пациента: {depositLabel}
							</span>
						)}
					</div>
					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
						{/* SBP QR — Secondary to keep exactly 1 Primary CTA in modal (Mandate 8am) */}
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => onOpenPaymentModal("sbp_qr")}
							className="max-md:min-h-[44px] text-xs font-semibold border-[var(--teal-border)] text-[var(--primary-text)] whitespace-nowrap"
							data-testid="chairside-pay-sbp-qr-btn"
							title="Сформировать QR-код для оплаты через СБП"
							leftIcon={<QrCode className="w-4 h-4 shrink-0" />}
						>
							<span>Оплатить по QR (СБП)</span>
						</DenteButton>

						{/* Card Terminal */}
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => onOpenPaymentModal("card_terminal")}
							className="max-md:min-h-[44px] text-xs font-semibold whitespace-nowrap"
							data-testid="chairside-pay-card-btn"
							title="Оплата банковской картой через терминал"
							leftIcon={<CreditCard className="w-4 h-4 shrink-0" />}
						>
							<span>Банковская карта</span>
						</DenteButton>

						{/* Cash */}
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => onOpenPaymentModal("cash")}
							className="max-md:min-h-[44px] text-xs font-semibold whitespace-nowrap"
							data-testid="chairside-pay-cash-btn"
							title="Оплата наличными средствами"
							leftIcon={<Banknote className="w-4 h-4 shrink-0" />}
						>
							<span>Наличные</span>
						</DenteButton>

						{/* Patient Family Deposit */}
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => onOpenPaymentModal("family_deposit")}
							className="max-md:min-h-[44px] text-xs font-semibold whitespace-nowrap"
							data-testid="chairside-pay-deposit-btn"
							title={
								effectiveDepositRub > 0
									? `Списать с депозита пациента (${depositLabel})`
									: `Списание с депозита (на балансе ${zeroLabel})`
							}
							leftIcon={<Wallet className="w-4 h-4 shrink-0" />}
						>
							<span>
								{effectiveDepositRub > 0
									? `Списать с депозита (${depositLabel})`
									: "Списать с депозита"}
							</span>
						</DenteButton>

						{/* Split / Combo */}
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => onOpenPaymentModal("split")}
							className="max-md:min-h-[44px] text-xs font-semibold whitespace-nowrap"
							data-testid="chairside-pay-split-btn"
							title="Комбинированная сплит-оплата (несколько способов)"
							leftIcon={<Layers className="w-4 h-4 shrink-0" />}
						>
							<span>Сплит (Комбо)</span>
						</DenteButton>
					</div>
				</div>
			) : null}
		</div>
	);
};
