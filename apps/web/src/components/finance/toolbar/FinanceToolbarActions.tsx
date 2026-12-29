import React from "react";
import { kopecksToRubles, type Dashboard } from "@dental/shared";
import { CreditCard, ReceiptText, PlusCircle } from "lucide-react";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { DenteButton } from "../../ui";
import type { PatientDebtBreakdown } from "../../../views/financeView/useFinanceView.js";

export interface FinanceToolbarActionsProps {
	readonly billingSummary: Dashboard["billingSummary"] | null;
	readonly debtBreakdown?: PatientDebtBreakdown | null | undefined;
	readonly onPayDebtQuick: () => void;
	readonly money: (val: number | null) => string;
	readonly onOpenInvoices: () => void;
	readonly onOpenQuickExpense?: (() => void) | undefined;
	readonly children?: React.ReactNode;
}

export function FinanceToolbarActions({
	billingSummary,
	debtBreakdown,
	onPayDebtQuick,
	money,
	onOpenInvoices,
	onOpenQuickExpense,
	children,
}: FinanceToolbarActionsProps): React.JSX.Element {
	const isCompactScreen = useIsMobile(640);
	const isTabletOrSmaller = useIsMobile(1024);
	const hasOpenInvoices = Boolean(debtBreakdown && debtBreakdown.openInvoicesKopecks > 0);
	const payAmountRub = hasOpenInvoices && debtBreakdown
		? kopecksToRubles(debtBreakdown.openInvoicesKopecks)
		: (billingSummary?.totalDueRub ?? 0);
	const debtLabel = billingSummary
		? isCompactScreen
			? money(payAmountRub)
			: isTabletOrSmaller
				? `Оплатить ${money(payAmountRub)}`
				: hasOpenInvoices
					? `Оплатить счета (${money(payAmountRub)})`
					: `Оплатить долг (${money(payAmountRub)})`
		: "";

	return (
		<div className="finance-header-actions flex items-center gap-1.5 shrink-0 flex-nowrap">
			{billingSummary && billingSummary.totalDueRub > 0 && (
				<DenteButton
					variant="secondary"
					size="sm"
					className="bg-[var(--teal-surface,rgba(13,148,136,0.08))] text-[var(--primary-text,var(--primary))] border-[var(--primary)]/30 hover:bg-[var(--teal-surface,rgba(13,148,136,0.15))] max-[769px]:min-h-[44px] max-[769px]:h-11"
					type="button"
					onClick={onPayDebtQuick}
					title={
						hasOpenInvoices
							? `Быстрая оплата открытых счетов: ${money(payAmountRub)}`
							: `Быстрая оплата остатка долга: ${money(payAmountRub)}`
					}
					aria-label="Оплатить долг"
					data-testid="btn-finance-pay-debt-quick"
					data-tour="cashier-pay"
					leftIcon={<CreditCard className="w-3.5 h-3.5 shrink-0" />}
				>
					<span className="dente-money font-sans tabular-nums whitespace-nowrap">
						{debtLabel}
					</span>
				</DenteButton>
			)}
			<DenteButton
				variant="secondary"
				size="sm"
				type="button"
				onClick={onOpenInvoices}
				className="max-[769px]:min-h-[44px] max-[769px]:h-11"
				leftIcon={<ReceiptText className="w-3.5 h-3.5 shrink-0" />}
				aria-label="Счета и акты"
				data-testid="btn-finance-open-invoices"
				title="Счета и акты"
			>
				{!isCompactScreen && (
					<span className="whitespace-nowrap">
						{isTabletOrSmaller ? "Счета" : "Счета и акты"}
					</span>
				)}
			</DenteButton>
			{onOpenQuickExpense && (
				<div className="hidden lg:inline-flex">
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={onOpenQuickExpense}
						leftIcon={<PlusCircle className="w-3.5 h-3.5 shrink-0" />}
						aria-label="Внести расход"
						data-testid="btn-finance-open-quick-expense"
						title="Внесение чека расхода (аренда, материалы, коммуналка)"
					>
						<span className="whitespace-nowrap">Расход</span>
					</DenteButton>
				</div>
			)}
			{children}
		</div>
	);
}
