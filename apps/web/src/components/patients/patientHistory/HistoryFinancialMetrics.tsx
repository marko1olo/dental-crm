import React from "react";
import { CheckCircle, Receipt, ShieldCheck, Wallet } from "lucide-react";
import type { PatientHistoryFinancialSummaryData } from "./types";

interface HistoryFinancialMetricsProps {
	summary: PatientHistoryFinancialSummaryData;
}

export const HistoryFinancialMetrics: React.FC<HistoryFinancialMetricsProps> = ({ summary }) => {
	return (
		<div className="flex flex-wrap items-center gap-4">
			<div className="flex items-center gap-2">
				<div className="w-7 h-7 rounded-lg bg-[var(--teal-surface)] text-[var(--teal-text)] flex items-center justify-center shrink-0">
					<Receipt className="w-3.5 h-3.5" />
				</div>
				<div>
					<div className="text-[10px] text-[var(--muted)] font-medium leading-tight">Оказано услуг</div>
					<div className="dente-money text-xs font-sans tabular-nums font-bold text-[var(--ink)]">
						{summary.totalBilledRub.toLocaleString("ru-RU")} ₽
					</div>
				</div>
			</div>

			<div className="flex items-center gap-2">
				<div className="w-7 h-7 rounded-lg bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/30 flex items-center justify-center shrink-0">
					<CheckCircle className="w-3.5 h-3.5 text-current shrink-0" />
				</div>
				<div>
					<div className="text-[10px] text-[var(--muted)] font-medium leading-tight">Оплачено</div>
					<div className="dente-money text-xs font-sans tabular-nums font-bold text-[var(--ok-fg)]">
						{summary.totalPaidRub.toLocaleString("ru-RU")} ₽
					</div>
				</div>
			</div>

			{summary.totalPendingRub > 0 ? (
				<div className="flex items-center gap-2">
					<div className="w-7 h-7 rounded-lg bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/30 flex items-center justify-center shrink-0">
						<Wallet className="w-3.5 h-3.5 text-current shrink-0" />
					</div>
					<div>
						<div className="text-[10px] text-[var(--muted)] font-medium leading-tight">Остаток к оплате</div>
						<div className="dente-money text-xs font-sans tabular-nums font-bold text-[var(--warn-fg)]">
							{summary.totalPendingRub.toLocaleString("ru-RU")} ₽
						</div>
					</div>
				</div>
			) : (
				<div className="flex items-center gap-2">
					<div className="w-7 h-7 rounded-lg bg-[var(--paper-soft)] text-[var(--muted)] border border-[var(--line)] flex items-center justify-center shrink-0">
						<CheckCircle className="w-3.5 h-3.5 text-current shrink-0" />
					</div>
					<div>
						<div className="text-[10px] text-[var(--muted)] font-medium leading-tight">Сальдо</div>
						<div className="text-xs font-semibold text-[var(--ink-2)]">0 ₽ (без долга)</div>
					</div>
				</div>
			)}

			<div className="hidden sm:flex items-center gap-3 border-l border-[var(--line)] pl-3 text-[11px] text-[var(--muted)]">
				<span>Приёмов: <strong className="text-[var(--ink)] font-mono">{summary.visitsCount}</strong></span>
				{summary.warrantiesCount > 0 && (
					<span className="inline-flex items-center gap-1 text-[var(--info-fg)] font-medium">
						<ShieldCheck className="w-3 h-3 text-current shrink-0" />
						<span>{summary.warrantiesCount} на гарантии</span>
					</span>
				)}
			</div>
		</div>
	);
};
