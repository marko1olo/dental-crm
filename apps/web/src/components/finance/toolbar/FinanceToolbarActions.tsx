import React from "react";
import type { Dashboard } from "@dental/shared";
import { CreditCard, ReceiptText, PlusCircle } from "lucide-react";
import { DenteButton } from "../../ui";

export interface FinanceToolbarActionsProps {
	readonly billingSummary: Dashboard["billingSummary"] | null;
	readonly onPayDebtQuick: () => void;
	readonly money: (val: number | null) => string;
	readonly onOpenInvoices: () => void;
	readonly onOpenQuickExpense?: (() => void) | undefined;
	readonly children?: React.ReactNode;
}

export function FinanceToolbarActions({
	billingSummary,
	onPayDebtQuick,
	money,
	onOpenInvoices,
	onOpenQuickExpense,
	children,
}: FinanceToolbarActionsProps): React.JSX.Element {
	return (
		<div className="finance-header-actions flex items-center gap-1.5 shrink-0 flex-nowrap">
			{billingSummary && billingSummary.totalDueRub > 0 && (
				<DenteButton
					variant="secondary"
					size="sm"
					className="bg-[var(--teal-surface,rgba(13,148,136,0.08))] text-[var(--primary-text,var(--primary))] border-[var(--primary)]/30 hover:bg-[var(--teal-surface,rgba(13,148,136,0.15))]"
					type="button"
					onClick={onPayDebtQuick}
					title={`Быстрая оплата остатка долга: ${money(billingSummary.totalDueRub)}`}
					aria-label="Оплатить долг"
					data-testid="btn-finance-pay-debt-quick"
					data-tour="cashier-pay"
					leftIcon={<CreditCard className="w-3.5 h-3.5 shrink-0" />}
				>
					<span className="truncate hidden sm:inline dente-money font-mono tabular-nums">
						Оплатить долг ({money(billingSummary.totalDueRub)})
					</span>
					<span className="truncate sm:hidden dente-money font-mono tabular-nums">
						{money(billingSummary.totalDueRub)}
					</span>
				</DenteButton>
			)}
			<DenteButton
				variant="secondary"
				size="sm"
				type="button"
				onClick={onOpenInvoices}
				leftIcon={<ReceiptText className="w-3.5 h-3.5 shrink-0" />}
				aria-label="Счета и акты"
				data-testid="btn-finance-open-invoices"
				title="Счета и акты"
			>
				<span className="truncate hidden sm:inline">Счета и акты</span>
			</DenteButton>
			{onOpenQuickExpense && (
				<DenteButton
					variant="secondary"
					size="sm"
					className="hidden sm:inline-flex"
					type="button"
					onClick={onOpenQuickExpense}
					leftIcon={<PlusCircle className="w-3.5 h-3.5 shrink-0" />}
					aria-label="Внести расход"
					data-testid="btn-finance-open-quick-expense"
					title="Внесение чека расхода (аренда, материалы, коммуналка)"
				>
					<span className="truncate">Расход</span>
				</DenteButton>
			)}
			{children}
		</div>
	);
}
