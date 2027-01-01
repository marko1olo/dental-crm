import React from "react";
import { getCurrencySpec, type WorldCurrencyCode } from "@dental/shared";
import { Users } from "lucide-react";
import { useClinicLocale } from "../../../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../../../i18n/formatDisplayMoney";
import { DenteButton } from "../../../../ui/DenteButton";
import type { PatientPersonalCabinetData } from "../../patientCabinetEngine";
import type { PatientCabinetTab } from "../../modal/types.js";

export interface OverviewStatusHeroProps {
	readonly data: PatientPersonalCabinetData;
	readonly onOpenTab?: ((tab: PatientCabinetTab) => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

/**
 * Compact family account strip (renders 0px if no family wallet/bonus pool).
 * Patient identity, card number, doctor, and personal bonuses live strictly
 * in the single top header bar (zero duplicate hero card).
 */
export const OverviewStatusHero: React.FC<OverviewStatusHeroProps> = ({
	data,
	onOpenTab,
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
		...(effectiveCurrency === "RUB" ? { trimWholeFraction: true } : {}),
	};
	const bonusFormatter = new Intl.NumberFormat(
		effectiveLocale ?? getCurrencySpec(effectiveCurrency).defaultLocale,
	);
	const hasFamily =
		(data.familyBonusPool !== undefined && data.familyBonusPool > 0) ||
		(data.familyBalanceRub !== undefined && data.familyBalanceRub > 0);

	if (!hasFamily) return null;

	return (
		<div className="pc-card pc-family-strip" data-testid="pc-patient-status-card">
			<div className="flex items-start justify-between gap-2.5 w-full">
				<div className="pc-family-strip-info" data-testid="pc-family-pool-pill">
					<div className="flex items-center gap-2 min-w-0">
						<Users size={16} className="pc-icon-primary text-[var(--pc-accent-text)] shrink-0" />
						<span className="pc-family-strip-label">
							{`Семейный счёт${data.familyMembersCount ? ` (${data.familyMembersCount} чел.)` : ""}:`}
						</span>
					</div>
					<strong className="pc-family-strip-val block">
						{data.familyBalanceRub !== undefined ? formatMajorDisplayMoney(data.familyBalanceRub, moneyOpts) : ""}
						{data.familyBonusPool !== undefined ? ` • ${bonusFormatter.format(data.familyBonusPool)} бонусов` : ""}
					</strong>
					<span className="text-[11px] text-[var(--pc-text-muted)] block">
						Общий семейный депозит и бонусный пул
					</span>
				</div>
				{onOpenTab && (
					<DenteButton
						variant="secondary"
						size="sm"
						className="shrink-0 max-md:min-h-[44px]"
						onClick={() => onOpenTab("family")}
					>
						Управлять
					</DenteButton>
				)}
			</div>
		</div>
	);
};
