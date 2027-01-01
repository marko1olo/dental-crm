/**
 * apps/web/src/components/patients/family/familyWalletModal/FamilyDepositPresetTiles.tsx
 * Quick preset amount selection tiles for family deposit topup.
 * Mandate 8b: strictly <= 120 lines.
 */
import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../../i18n/formatDisplayMoney";
import { DenteButton } from "../../../ui";
import { PRESET_AMOUNTS } from "./types";

export interface FamilyDepositPresetTilesProps {
	readonly onSelectAmount: (amount: string) => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const FamilyDepositPresetTiles: React.FC<FamilyDepositPresetTilesProps> =
	React.memo(function FamilyDepositPresetTiles({ onSelectAmount, currencyCode, locale }) {
		const clinicLocale = useClinicLocale();
		const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
		const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
		return (
			<div>
				<span className="text-xs font-semibold text-[var(--ink)] block mb-1.5">
					Быстрый выбор суммы:
				</span>
				<div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
					{PRESET_AMOUNTS.map((amt) => (
						<DenteButton
							key={amt}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onSelectAmount(String(amt))}
							className="min-h-[44px] md:min-h-[36px] font-bold rounded-xl hover:border-[var(--primary)] hover:bg-[var(--teal-soft)] hover:text-[var(--primary-text)]"
						>
							+{formatMajorDisplayMoney(amt, {
								currencyCode: effectiveCurrency,
								locale: effectiveLocale,
								trimWholeFraction: true,
							})}
						</DenteButton>
					))}
				</div>
			</div>
		);
	});
