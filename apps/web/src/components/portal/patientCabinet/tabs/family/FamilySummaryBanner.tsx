import React from "react";
import { getCurrencySpec, type WorldCurrencyCode } from "@dental/shared";
import { CreditCard, Sparkles, Users } from "lucide-react";
import { useClinicLocale } from "../../../../../i18n/ClinicLocaleContext";
import { formatRubles } from "../../patientCabinetEngine";

export interface FamilySummaryBannerProps {
	readonly membersCount: number;
	readonly familyBalance: number;
	readonly familyBonusPool: number;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const FamilySummaryBanner: React.FC<FamilySummaryBannerProps> = ({
	membersCount,
	familyBalance,
	familyBonusPool,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
	};
	const bonusFormatter = new Intl.NumberFormat(
		effectiveLocale ?? getCurrencySpec(effectiveCurrency).defaultLocale,
	);
	const suffix = membersCount === 1 ? "родственник" : membersCount < 5 ? "родственника" : "родственников";

	return (
		<div
			className="pc-family-summary-banner rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 flex flex-col gap-3"
		>
			<div className="flex justify-between items-center flex-wrap gap-2">
				<div className="flex items-center gap-2">
					<Users size={20} className="text-[var(--primary-text)] shrink-0" />
					<strong className="text-base font-semibold text-[var(--ink)]">
						Семейный депозит и бонусный пул
					</strong>
				</div>
				<span className="h-6 px-2.5 inline-flex items-center rounded-full text-xs font-semibold text-[var(--pc-accent-text)] bg-[var(--pc-primary-light)]">
					{membersCount} {suffix}
				</span>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<div className="bg-[var(--paper)] rounded-lg px-3.5 py-3">
					<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
						<CreditCard size={14} className="text-[var(--ok-fg)] shrink-0" />
						<span>Общий семейный счёт</span>
					</div>
					<div className="text-lg font-bold text-[var(--ok-fg)] mt-1 dente-money text-left">
						{formatRubles(familyBalance, moneyOpts)}
					</div>
				</div>

				<div className="bg-[var(--paper)] rounded-lg px-3.5 py-3">
					<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
						<Sparkles size={14} className="text-[var(--primary-text)] shrink-0" />
						<span>Семейный бонусный пул</span>
					</div>
					<div className="text-lg font-bold text-[var(--ink)] mt-1 dente-money text-left">
						{`${bonusFormatter.format(familyBonusPool)} бонусов`}
					</div>
				</div>
			</div>

			<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
				Авторизованные члены семьи могут списывать средства с общего баланса для оплаты стоматологических услуг.
			</p>
		</div>
	);
};
