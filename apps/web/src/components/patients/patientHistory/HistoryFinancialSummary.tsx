import type { WorldCurrencyCode } from "@dental/shared";
import React from "react";
import { FileText } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	type FormatDisplayMoneyOptions,
} from "../../../i18n/formatDisplayMoney";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import type { PatientHistoryFinancialSummaryData } from "./types";
import { HistoryFinancialMetrics } from "./HistoryFinancialMetrics";

export interface HistoryFinancialSummaryProps {
	summary: PatientHistoryFinancialSummaryData;
	patientName?: string | null | undefined;
	className?: string | undefined;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
}

export function formatHistoryTaxDeductionToast(
	totalPaidMajor: number,
	patientName?: string | null | undefined,
	options?: FormatDisplayMoneyOptions,
): string {
	const trimmedPatientName = (patientName ?? "").trim();
	const formattedAmount = formatMajorDisplayMoney(totalPaidMajor, options);
	return trimmedPatientName
		? `Сформирована справка для налогового вычета по расходам на лечение: ${trimmedPatientName} (${formattedAmount})`
		: `Сформирована справка для налогового вычета по расходам на лечение (${formattedAmount})`;
}

export const HistoryFinancialSummary: React.FC<HistoryFinancialSummaryProps> = React.memo(
	function HistoryFinancialSummary({
		summary,
		patientName = "",
		className = "",
		currencyCode,
		locale,
	}) {
		const clinicLocale = useClinicLocale();
		const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
		const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
		const moneyOpts: FormatDisplayMoneyOptions = {
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
			trimWholeFraction: true,
		};

		if (summary.visitsCount === 0) {
			return null;
		}

		const handleTaxDeductionClick = () => {
			if (typeof window !== "undefined") {
				showToast(
					formatHistoryTaxDeductionToast(summary.totalPaidRub, patientName, moneyOpts),
					"success",
				);
			}
		};

		return (
			<div
				className={`bg-[var(--paper)] border border-[var(--line)] rounded-xl p-3 shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs ${className}`}
				data-testid="history-financial-summary"
			>
				<HistoryFinancialMetrics
					summary={summary}
					currencyCode={effectiveCurrency}
					locale={effectiveLocale}
				/>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleTaxDeductionClick}
					className="gap-1.5 px-2.5 bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] text-[11px] font-medium"
					data-testid="btn-tax-deduction-summary"
					title="Сформировать комплект документов для налогового вычета по лечению"
					leftIcon={<FileText className="w-3.5 h-3.5 text-[var(--teal-text)]" />}
				>
					<span>Справка для налоговой</span>
				</DenteButton>
			</div>
		);
	},
);

HistoryFinancialSummary.displayName = "HistoryFinancialSummary";
