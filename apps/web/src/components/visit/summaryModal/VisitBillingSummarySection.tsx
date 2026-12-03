import { Banknote, Check, CheckCircle2, CreditCard, Layers, Lightbulb, Plus, QrCode, Wallet } from "lucide-react";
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
}) => {
	const displayAmount = isVisitPaid
		? paidAmountRub || effectiveTotalDueRub
		: effectiveTotalDueRub;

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

	return (
		<div
			className={`p-4 rounded-xl border transition-all ${
				isVisitPaid
					? "border-emerald-500/40 bg-emerald-50/40 dark:bg-emerald-950/20"
					: "border-[var(--line)] bg-[var(--paper-soft)]"
			}`}
			data-testid="chairside-pos-block"
		>
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
				<div className="flex items-center gap-3">
					<div
						className={`flex items-center justify-center w-10 h-10 rounded-xl shrink-0 ${
							isVisitPaid
								? "bg-emerald-600 text-white shadow-xs"
								: "bg-[var(--teal-surface)] text-[var(--teal)] border border-[var(--line)]"
						}`}
					>
						{isVisitPaid ? <CheckCircle2 className="w-5 h-5" /> : <CreditCard className="w-5 h-5" />}
					</div>
					<div>
						<h4 className="text-sm font-bold text-[var(--ink)] flex items-center gap-2">
							Оплата приёма в кресле
							{isVisitPaid && (
								<span
									className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-600 text-white"
									data-testid="chairside-paid-badge"
								>
									<Check className="w-3 h-3 stroke-[3]" />
									Чек выдан
								</span>
							)}
						</h4>
						<p className="text-xs text-[var(--muted)]">
							{isVisitPaid
								? `Платёж зафиксирован (${tenderMethodLabel})`
								: "Мгновенный расчёт без ожидания администратора на стойке"}
						</p>
					</div>
				</div>

				<div className="flex items-baseline sm:items-end flex-col">
					<span className="text-xs text-[var(--muted)] font-medium">
						{isVisitPaid ? "Оплаченная сумма:" : "Итого к оплате:"}
					</span>
					<span
						className={`text-xl sm:text-2xl font-black ${
							isVisitPaid ? "text-emerald-600 dark:text-emerald-400" : "text-[var(--ink)]"
						}`}
						data-testid="chairside-total-due"
					>
						{`${displayAmount.toLocaleString("ru-RU")} ₽`}
					</span>
				</div>
			</div>

			{/* Детектив расходников (Leak-Proof Billing & Consumables Detective) */}
			{!isVisitPaid && consumablesReconciliation?.hasUnbilled && (
				<div
					className="mt-3 p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 dark:bg-amber-950/20 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 animate-in fade-in duration-150"
					data-testid="unbilled-consumables-alert"
				>
					<div className="flex items-start sm:items-center gap-2 min-w-0">
						<Lightbulb className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
						<div className="text-[var(--ink)] leading-snug">
							<span className="font-semibold text-amber-700 dark:text-amber-300">
								В дневнике зафиксировано, но не включено в счёт:
							</span>{" "}
							<span className="text-[var(--ink)]">
								{consumablesReconciliation.unbilledItems
									.map((it) => `${it.matchedMarker} (${it.priceRub.toLocaleString("ru-RU")} ₽)`)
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
					<div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold">
						<CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
						<span>Оплата приёма принята · Чек сформирован и выдан</span>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onOpenPaymentModal(paidTenderMethod)}
						data-testid="chairside-view-receipt-btn"
					>
						Повторный чек / Документы
					</DenteButton>
				</div>
			) : (
				<div className="mt-3 space-y-2">
					<div className="flex items-center justify-between text-xs text-[var(--muted)] font-medium">
						<span>Способ оплаты у кресла:</span>
						{effectiveDepositRub > 0 && (
							<span className="text-[var(--ink)] font-semibold">
								Аванс пациента: {effectiveDepositRub.toLocaleString("ru-RU")} ₽
							</span>
						)}
					</div>
					<div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
						{/* SBP QR */}
						<DenteButton
							type="button"
							variant="primary"
							onClick={() => onOpenPaymentModal("sbp_qr")}
							className="max-md:min-h-[44px] text-xs font-bold"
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
							className="max-md:min-h-[44px] text-xs font-bold"
							data-testid="chairside-pay-card-btn"
							title="Оплата банковской картой через POS-терминал"
							leftIcon={<CreditCard className="w-4 h-4 text-blue-500 shrink-0" />}
						>
							<span>Банковская карта</span>
						</DenteButton>

						{/* Cash */}
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => onOpenPaymentModal("cash")}
							className="max-md:min-h-[44px] text-xs font-bold"
							data-testid="chairside-pay-cash-btn"
							title="Оплата наличными средствами"
							leftIcon={<Banknote className="w-4 h-4 text-emerald-600 shrink-0" />}
						>
							<span>Наличные</span>
						</DenteButton>

						{/* Patient Family Deposit */}
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => onOpenPaymentModal("family_deposit")}
							className="max-md:min-h-[44px] text-xs font-bold"
							data-testid="chairside-pay-deposit-btn"
							title={
								effectiveDepositRub > 0
									? `Списать с депозита пациента (${effectiveDepositRub.toLocaleString("ru-RU")} ₽)`
									: "Списание с депозита (на балансе 0 ₽)"
							}
							leftIcon={<Wallet className="w-4 h-4 text-amber-500 shrink-0" />}
						>
							<span>
								{effectiveDepositRub > 0
									? `Списать с депозита (${effectiveDepositRub.toLocaleString("ru-RU")} ₽)`
									: "Списать с депозита"}
							</span>
						</DenteButton>

						{/* Split / Combo */}
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => onOpenPaymentModal("split")}
							className="max-md:min-h-[44px] bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-400 border-teal-500/30 text-xs font-bold col-span-2 sm:col-span-1"
							data-testid="chairside-pay-split-btn"
							title="Комбинированная сплит-оплата (несколько способов)"
							leftIcon={<Layers className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />}
						>
							<span>Сплит (Комбо)</span>
						</DenteButton>
					</div>
				</div>
			)}
		</div>
	);
};
