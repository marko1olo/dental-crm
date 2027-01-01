/**
 * MaterialDeductionRulesCard.tsx
 *
 * Карточка прозрачных правил вычета зуботехнической лаборатории (ЗТЛ) и материалов.
 * Разъясняет логику расчёта базы гонорара врача и предотвращает споры «клиника — доктор».
 *
 * Инварианты:
 * - Мандат 8e: Автономия врача и обоснованные вычеты.
 * - Чистые CSS-токены (var(--paper), var(--line), var(--teal)).
 */

import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { AlertCircle, Calculator, CheckCircle2, ShieldCheck } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";

export interface MaterialDeductionRulesCardProps {
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const MaterialDeductionRulesCard: React.FC<MaterialDeductionRulesCardProps> = ({
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const moneyOpts = {
		currencyCode: currencyCode ?? clinicLocale.currencyCode,
		locale: locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale),
		trimWholeFraction: true,
	};
	const fmt = (major: number) => formatMajorDisplayMoney(major, moneyOpts);
	return (
		<div
			className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] mb-4"
			data-testid="material-deduction-rules-card"
		>
			<div className="flex items-center gap-2 mb-2.5">
				<ShieldCheck size={16} className="text-[var(--primary-text)]" />
				<h5 className="m-0 text-xs font-bold text-[var(--ink)]">
					Правила удержания ЗТЛ и расходных материалов (Формула выплат)
				</h5>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
				{/* Правило ЗТЛ */}
				<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col justify-between shadow-2xs">
					<div>
						<div className="flex items-center gap-1.5 font-bold text-[var(--ink)] mb-1">
							<CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400" />
							<span>Зуботехническая лаборатория (ЗТЛ)</span>
						</div>
						<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
							По умолчанию <strong>100% стоимости заказ-наряда</strong> вычитается из стоимости коронки/протеза до начисления процента ортопеду.
						</p>
					</div>
					<div className="mt-2 pt-1.5 border-t border-[var(--line)] text-xs text-[var(--ink-muted)]">
						{`Пример: Коронка ${fmt(25000)} − ЗТЛ ${fmt(6000)} = База ${fmt(19000)}. Гонорар 22% = ${fmt(4180)}.`}
					</div>
				</div>

				{/* Правило материалов */}
				<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col justify-between shadow-2xs">
					<div>
						<div className="flex items-center gap-1.5 font-bold text-[var(--ink)] mb-1">
							<AlertCircle size={13} className="text-blue-600 dark:text-blue-400" />
							<span>Расходные материалы клиники</span>
						</div>
						<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
							Базовый стандарт РФ: <strong>0% удержания</strong> с врача (списываются в накладные расходы клиники по техкартам).
						</p>
					</div>
					<div className="mt-2 pt-1.5 border-t border-[var(--line)] text-xs text-[var(--ink-muted)]">
						При дорогостоящих имплантатах клиника может установить удержание 5–10% титановой базы.
					</div>
				</div>

				{/* Формула расчета */}
				<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col justify-between shadow-2xs">
					<div>
						<div className="flex items-center gap-1.5 font-bold text-[var(--ink)] mb-1">
							<Calculator size={13} className="text-[var(--primary-text)]" />
							<span>Итоговая формула расчета</span>
						</div>
						<p className="m-0 text-xs text-[var(--ink)] font-mono bg-[var(--paper-soft)] p-1.5 rounded-lg leading-relaxed">
							База = Оплата − (ЗТЛ × %уд) − (Мат × %уд)
							<br />
							Гонорар = База × Ставка% + Оклад
						</p>
					</div>
					<div className="mt-2 pt-1.5 border-t border-[var(--line)] text-xs text-[var(--primary-text)] font-medium">
						Точный расчёт по оплаченным услугам без скрытых округлений.
					</div>
				</div>
			</div>
		</div>
	);
};
