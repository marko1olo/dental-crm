import React from "react";
import { Layers, Percent } from "lucide-react";
import { type Kopecks, type WorldCurrencyCode, kopecksToWordsRu } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney, formatMinorDisplayMoney } from "../../i18n/formatDisplayMoney";
import type { TreatmentPlanStage, TreatmentPlanTier } from "./types";
import { TreatmentPlanContractInstallmentsAndTax } from "./TreatmentPlanContractInstallmentsAndTax";

export interface TreatmentPlanContractFinancialSummaryProps {
	readonly tier: TreatmentPlanTier;
	readonly activeStages: readonly TreatmentPlanStage[];
	readonly grossTotalRub: number;
	readonly discountPercent: number;
	readonly discountTotalRub: number;
	readonly bonusPointsDeductedRub: number;
	readonly finalTotalKopecks: Kopecks;
	readonly finalTotalRub: number;
	readonly installmentMonths: number;
	readonly planAgeDays?: number | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const TreatmentPlanContractFinancialSummary: React.FC<TreatmentPlanContractFinancialSummaryProps> = (props) => {
	const { tier, activeStages, grossTotalRub, discountPercent, discountTotalRub, bonusPointsDeductedRub, finalTotalKopecks, finalTotalRub, installmentMonths, planAgeDays, currencyCode, locale } = props;
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const combinedDiscountRub = Math.max(0, discountTotalRub + bonusPointsDeductedRub);
	const zeroLabel = formatMajorDisplayMoney(0, moneyOpts);

	return (
		<div className="space-y-3.5 p-4 sm:p-5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] print:bg-white print:border-slate-300">
			<div className="flex items-center justify-between flex-wrap gap-2">
				<h3 className="font-bold text-[var(--ink)] print:text-black text-xs flex items-center gap-1.5 m-0">
					<Percent size={14} className="text-[var(--primary-text)]" />
					<span>3. Стоимость лечения, порядок оплаты и финансовые программы</span>
				</h3>
				<span className="text-[10px] font-semibold text-[var(--muted)] print:text-slate-600">Вариант: {tier.title}</span>
			</div>

			{/* 3-Column Grand Totals Card */}
			<div className="grid grid-cols-1 sm:grid-cols-3 print:grid-cols-3 gap-3 text-xs">
				<div className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] print:bg-white print:border-slate-300 shadow-2xs space-y-1">
					<span className="text-[var(--muted)] print:text-slate-500 block text-[10.5px]">Общая стоимость без скидок:</span>
					<div className="dente-money text-base font-sans tabular-nums font-bold text-[var(--ink)] print:text-slate-800">{formatMajorDisplayMoney(grossTotalRub, moneyOpts)}</div>
					<div className="text-[9.5px] text-[var(--muted)] print:text-slate-400">Сумма всех услуг без учёта льгот</div>
				</div>

				<div className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] print:bg-white print:border-slate-300 shadow-2xs space-y-1">
					<span className="text-[var(--muted)] print:text-slate-500 block text-[10.5px]">Скидка {discountPercent > 0 ? `(${discountPercent}%)` : ""} + Баллы:</span>
					<div className="dente-money text-base font-sans tabular-nums font-bold text-[var(--success)] print:text-emerald-700">
						{combinedDiscountRub > 0 ? `−${formatMajorDisplayMoney(combinedDiscountRub, moneyOpts)}` : zeroLabel}
					</div>
					<div className="text-[9.5px] text-[var(--muted)] print:text-slate-400">{bonusPointsDeductedRub > 0 ? `В т.ч. списано бонусов: ${formatMajorDisplayMoney(bonusPointsDeductedRub, moneyOpts)}` : "Персональная скидка пациента"}</div>
				</div>

				<div className="p-3 rounded-xl bg-[var(--teal-soft)] border border-[var(--primary)]/30 print:bg-slate-50 print:border-slate-300 shadow-2xs space-y-1">
					<span className="text-[var(--ink)] print:text-black font-bold block text-[10.5px]">Итого к оплате пациентом:</span>
					<div className="dente-money text-lg font-sans tabular-nums font-black text-[var(--primary-text)] print:text-teal-800">{formatMinorDisplayMoney(finalTotalKopecks, moneyOpts)}</div>
					<div className="text-[9.5px] text-[var(--muted)] print:text-teal-700">Окончательная фиксированная сумма сметы</div>
				</div>
			</div>

			{/* Amount in words banner (RF rubles & Tax Code Art. 149) */}
			{effectiveCurrency === "RUB" && (
				<div className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] print:bg-slate-50 print:border-slate-200 text-[10.5px] text-[var(--ink)] print:text-slate-800">
					<strong>Сумма сметы прописью:</strong> <em>{kopecksToWordsRu(finalTotalKopecks)}</em>.{" "}
					<span className="text-[9.5px] text-[var(--muted)] print:text-slate-500">НДС не облагается в соответствии с пп. 2 п. 2 ст. 149 НК РФ (медицинские услуги).</span>
				</div>
			)}

			{/* Stages Breakdown Cards */}
			<div className="pt-1">
				<div className="text-[10px] font-semibold text-[var(--muted)] print:text-slate-500 mb-1.5 flex items-center gap-1">
					<Layers size={12} className="text-[var(--muted)] print:text-slate-400" />
					<span>Разбивка сметы по клиническим этапам:</span>
				</div>
				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
					{activeStages.map((stg) => {
						const pct = finalTotalRub > 0 ? Math.round((stg.totalRub / finalTotalRub) * 100) : 0;
						return (
							<div key={stg.stageNumber} className="p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] print:bg-white print:border-slate-200 shadow-2xs flex flex-col justify-between">
								<div>
									<div className="flex items-center justify-between gap-1 text-[11px] font-bold text-[var(--ink)] print:text-slate-800">
										<span className="truncate">{stg.title.split(":")[0]?.trim() || `Этап ${stg.stageNumber}`}</span>
										<span className="text-[var(--muted)] print:text-slate-400 font-normal shrink-0">{pct}%</span>
									</div>
									<div className="text-[9.5px] text-[var(--muted)] print:text-slate-500 mt-0.5 line-clamp-1">{stg.clinicalGoal || stg.subtitle}</div>
								</div>
								<div className="flex items-baseline justify-between mt-2 pt-1 border-t border-[var(--line-subtle)] print:border-slate-100">
									<span className="text-[9px] text-[var(--muted)] print:text-slate-400">~{stg.estimatedWeeks} нед.</span>
									<span className="dente-money font-sans tabular-nums font-bold text-xs text-[var(--ink)] print:text-slate-900">{formatMajorDisplayMoney(stg.totalRub, moneyOpts)}</span>
								</div>
							</div>
						);
					})}
				</div>
			</div>

			<TreatmentPlanContractInstallmentsAndTax tier={tier} finalTotalKopecks={finalTotalKopecks} finalTotalRub={finalTotalRub} installmentMonths={installmentMonths} planAgeDays={planAgeDays} currencyCode={effectiveCurrency} locale={effectiveLocale} />
		</div>
	);
};
