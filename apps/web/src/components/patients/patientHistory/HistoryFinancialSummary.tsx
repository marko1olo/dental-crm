import React from "react";
import { FileText } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import type { PatientHistoryFinancialSummaryData } from "./types";
import { HistoryFinancialMetrics } from "./HistoryFinancialMetrics";

export interface HistoryFinancialSummaryProps {
	summary: PatientHistoryFinancialSummaryData;
	patientName?: string | null | undefined;
	className?: string | undefined;
}

export const HistoryFinancialSummary: React.FC<HistoryFinancialSummaryProps> = React.memo(
	function HistoryFinancialSummary({
		summary,
		patientName = "",
		className = "",
	}) {
		if (summary.visitsCount === 0) {
			return null;
		}

		const handleTaxDeductionClick = () => {
			if (typeof window !== "undefined") {
				const trimmedPatientName = (patientName ?? "").trim();
				showToast(
					trimmedPatientName
						? `Сформирована справка для налогового вычета по расходам на лечение: ${trimmedPatientName} (${summary.totalPaidRub.toLocaleString("ru-RU")} ₽)`
						: `Сформирована справка для налогового вычета по расходам на лечение (${summary.totalPaidRub.toLocaleString("ru-RU")} ₽)`,
					"success",
				);
			}
		};

		return (
			<div
				className={`bg-[var(--paper)] border border-[var(--line)] rounded-xl p-3 shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs ${className}`}
				data-testid="history-financial-summary"
			>
				<HistoryFinancialMetrics summary={summary} />

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleTaxDeductionClick}
					className="gap-1.5 px-2.5 bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] text-[11px] font-medium"
					data-testid="btn-tax-deduction-summary"
					title="Сформировать комплект документов для налогового вычета по лечению"
					leftIcon={<FileText className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />}
				>
					<span>Справка для налоговой</span>
				</DenteButton>
			</div>
		);
	},
);

HistoryFinancialSummary.displayName = "HistoryFinancialSummary";
