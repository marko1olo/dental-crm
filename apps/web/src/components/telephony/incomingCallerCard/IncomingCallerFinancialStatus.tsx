import React from "react";
import { CreditCard, Shield } from "lucide-react";
import type { PatientFinancialSummary } from "../../../store/telephonyTypes";

interface IncomingCallerFinancialStatusProps {
	financialSummary: PatientFinancialSummary | null | undefined;
	isKnownPatient: boolean;
	hasDebt: boolean;
	hasDms: boolean;
}

export const IncomingCallerFinancialStatus: React.FC<IncomingCallerFinancialStatusProps> = ({
	financialSummary,
	isKnownPatient,
	hasDebt,
	hasDms,
}) => {
	const balanceRub =
		financialSummary != null &&
		financialSummary.balanceRub !== null &&
		Number.isFinite(financialSummary.balanceRub)
			? financialSummary.balanceRub
			: null;
	const isBalanceUnverified = balanceRub === null;
	const effectiveHasDebt = !isBalanceUnverified && (hasDebt || balanceRub < 0);
	const showDms = Boolean(hasDms && financialSummary != null);

	return (
		<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2">
			<div className="flex items-center justify-between">
				<span className="font-semibold text-xs text-[var(--muted)] flex items-center gap-1.5">
					<CreditCard size={12} className="shrink-0 text-[var(--primary-text)]" />
					Финансовый статус:
				</span>
				{showDms && (
					<span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)] flex items-center gap-1">
						<Shield size={10} className="shrink-0 text-current" />
						ДМС активен
					</span>
				)}
			</div>
			<div className="grid grid-cols-2 gap-2">
				<div className="p-2.5 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)]">
					<span className="text-[10px] text-[var(--muted)] block">Баланс</span>
					<span
						className={`dente-money text-sm font-sans tracking-tight tabular-nums font-medium ${
							isBalanceUnverified
								? "text-[var(--muted)]"
								: effectiveHasDebt || balanceRub < 0
									? "text-[var(--bad-fg)]"
									: balanceRub > 0
										? "text-[var(--ok-fg)]"
										: "text-[var(--ink)]"
						}`}
						data-testid={isBalanceUnverified ? "incoming-caller-financial-balance-unverified" : undefined}
					>
						{isBalanceUnverified || !financialSummary
							? "Не рассчитан"
							: effectiveHasDebt
								? financialSummary.formattedDebt
									? `-${financialSummary.formattedDebt}`
									: financialSummary.debtRub !== null && financialSummary.debtRub > 0
										? `-${Math.abs(financialSummary.debtRub)} ₽`
										: balanceRub < 0
											? `-${Math.abs(balanceRub)} ₽`
											: "Есть задолженность"
								: (financialSummary.formattedBalance || `${balanceRub} ₽`)}
					</span>
				</div>
				<div className="p-2.5 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)]">
					<span className="text-[10px] text-[var(--muted)] block">Статус договора</span>
					<span className="text-sm font-bold text-[var(--ink)]">
						{isKnownPatient ? "Проверьте в карте" : "Не оформлен"}
					</span>
				</div>
			</div>
		</div>
	);
};
