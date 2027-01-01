import React from "react";
import { Clock, CreditCard, ShieldCheck } from "lucide-react";
import {
	type Kopecks,
	type WorldCurrencyCode,
	percentageOfKopecks,
	rublesToKopecks,
	splitKopecks,
} from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMinorDisplayMoney } from "../../i18n/formatDisplayMoney";
import {
	NDFL_STANDARD_ANNUAL_LIMIT_KOPECKS,
	calculateChairsideTaxDeduction,
} from "./pricingEngine/pricingNdfl";
import type { TreatmentPlanTier } from "./types";

export interface TreatmentPlanContractInstallmentsAndTaxProps {
	readonly tier: TreatmentPlanTier;
	readonly finalTotalKopecks: Kopecks;
	readonly finalTotalRub: number;
	readonly installmentMonths: number;
	readonly planAgeDays?: number | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const TreatmentPlanContractInstallmentsAndTax: React.FC<TreatmentPlanContractInstallmentsAndTaxProps> = ({
	tier,
	finalTotalKopecks,
	installmentMonths,
	planAgeDays,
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
	const showRussianNdfl = effectiveCurrency === "RUB";
	const safeMonths =
		Number.isInteger(installmentMonths) && installmentMonths > 0 ? installmentMonths : 12;
	const selectedInstallment = tier.installments?.[safeMonths as 3 | 6 | 12 | 24];
	const selectedMonthlyKopecks =
		typeof selectedInstallment?.monthlyPaymentKopecks === "number" &&
		Number.isFinite(selectedInstallment.monthlyPaymentKopecks)
			? selectedInstallment.monthlyPaymentKopecks
			: typeof selectedInstallment?.monthlyPaymentRub === "number" &&
				Number.isFinite(selectedInstallment.monthlyPaymentRub)
				? rublesToKopecks(selectedInstallment.monthlyPaymentRub)
				: splitKopecks(finalTotalKopecks, safeMonths)[0];

	const isHighCostCode02 =
		tier.ndflDetails?.code === "02" || tier.ndflDetails?.isHighCostCode02 === true;
	const fallbackNdfl = calculateChairsideTaxDeduction(finalTotalKopecks, isHighCostCode02);
	const maxCode01RefundKopecks = percentageOfKopecks(NDFL_STANDARD_ANNUAL_LIMIT_KOPECKS, 1300);
	const rawRefundKopecks =
		typeof tier.ndflRefundRub === "number" && Number.isFinite(tier.ndflRefundRub)
			? rublesToKopecks(Math.max(0, tier.ndflRefundRub))
			: fallbackNdfl.refundKopecks;
	const ndflRefundKopecks =
		finalTotalKopecks <= 0
			? 0
			: isHighCostCode02
				? rawRefundKopecks
				: Math.min(rawRefundKopecks, maxCode01RefundKopecks, fallbackNdfl.refundKopecks);
	const netAfterNdflKopecks = Math.max(0, finalTotalKopecks - ndflRefundKopecks);

	return (
		<>
			{/* Installments & Tax Refund Row */}
			<div className={`grid grid-cols-1 ${showRussianNdfl ? "sm:grid-cols-2" : ""} gap-3 pt-1 text-[10px]`}>
				<div className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2 shadow-2xs">
					<div className="flex items-center justify-between flex-wrap gap-1">
						<div className="flex items-center gap-1.5 font-bold text-[var(--primary-text)] text-[11px]">
							<CreditCard size={13} />
							<span>Программа беспроцентной рассрочки 0% ({safeMonths} мес.):</span>
						</div>
						<span className="px-2 py-0.5 rounded-full bg-[var(--success-soft)] text-[var(--success-ink,#166534)] border border-[var(--success-line,#bbf7d0)] font-semibold text-[9px]">
							0% переплат
						</span>
					</div>
					<div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-center">
						{([3, 6, 12, 24] as const).map((m) => {
							const monthlyKop = splitKopecks(finalTotalKopecks, m)[0];
							const isCurrent = m === safeMonths;
							return (
								<div key={m} className={`p-1.5 rounded-lg border ${isCurrent ? "bg-[var(--primary-soft)] border-[var(--primary)] ring-1 ring-[var(--primary)]/30" : "bg-[var(--paper-soft)] border-[var(--line)]"}`}>
									<div className="text-[9px] text-[var(--ink-muted)] font-semibold">{m} мес.</div>
									<div className="dente-money text-[11px] font-sans tabular-nums font-bold text-[var(--ink)]">{formatMinorDisplayMoney(monthlyKop, moneyOpts)}</div>
								</div>
							);
						})}
					</div>
					<p className="text-[var(--ink-muted)] text-[9.5px] m-0">
						Без первого взноса и скрытых комиссий. Ежемесячный платёж при рассрочке на {safeMonths} мес.: <strong className="dente-money">{formatMinorDisplayMoney(selectedMonthlyKopecks, moneyOpts)}/мес</strong>.
					</p>
				</div>

				{showRussianNdfl && (
					<div className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2 shadow-2xs" data-testid="contract-ndfl-card">
						<div className="flex items-center justify-between flex-wrap gap-1">
							<div className="flex items-center gap-1.5 font-bold text-[var(--success-ink,#166534)] text-[11px]">
								<ShieldCheck size={13} />
								<span>Налоговый вычет 13% ({isHighCostCode02 ? "Дорогостоящее лечение" : "Стандартное лечение"}):</span>
							</div>
							<span className="dente-money font-sans tabular-nums font-bold text-[var(--success-ink,#15803d)] text-xs">+{formatMinorDisplayMoney(ndflRefundKopecks, moneyOpts)} к возврату</span>
						</div>
						<div className="flex items-baseline justify-between text-[10.5px] text-[var(--ink-muted)]">
							<span>Чистая стоимость с учётом вычета:</span>
							<strong className="dente-money font-sans tabular-nums text-[var(--ink)] text-xs">{formatMinorDisplayMoney(netAfterNdflKopecks, moneyOpts)}</strong>
						</div>
						<p className="text-[var(--ink-muted)] text-[9.5px] m-0">
							Справку об оплате медицинских услуг для налогового органа клиника оформляет и выдаёт бесплатно.
						</p>
					</div>
				)}
			</div>

			{planAgeDays !== undefined && planAgeDays > 30 && (
				<div className="p-2.5 rounded-xl bg-[var(--warning-soft)] border border-[var(--warning-line,#fde68a)] text-[var(--warning-ink,#92400e)] text-[10px] flex items-center gap-2">
					<Clock size={13} className="text-[var(--warning,#d97706)] shrink-0" />
					<span>
						<strong>Примечание:</strong> План составлен более 30 дней назад ({planAgeDays} дн.), цены могут быть скорректированы. Стоимость зафиксирована и утверждена лечащим врачом. Оказание услуг, оформление нарядов ЗТЛ и оплата производятся без ограничений.
					</span>
				</div>
			)}
		</>
	);
};
