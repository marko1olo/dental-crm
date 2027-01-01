/**
 * apps/web/src/components/billing/invoices/QuickCreatePresets.tsx
 *
 * Clinical presets for fast invoice creation.
 */

import React from "react";
import { Sparkles } from "lucide-react";
import { TOOTH_804N_PRESETS, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
} from "../../../i18n/formatDisplayMoney";
import { DenteButton } from "../../ui";

interface QuickCreatePresetsProps {
	readonly catalogServices?:
		| readonly { code804n?: string; name: string; priceRub: number }[]
		| undefined;
	readonly onSelectPreset: (serviceName: string, priceRub: number, isWarranty: boolean) => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const QuickCreatePresets: React.FC<QuickCreatePresetsProps> = ({
	catalogServices,
	onSelectPreset,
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
	const presets = [
		{
			label: "Осмотр + КЛКТ",
			serviceName: "Первичный осмотр + Компьютерная томография (КЛКТ)",
			code804n: "A06.07.013",
			defaultPriceRub: TOOTH_804N_PRESETS.extractionPermanent.priceRub,
		},
		{
			label: "Профгигиена GBT",
			serviceName: "Профессиональная гигиена полости рта (GBT)",
			code804n: "A16.07.051",
			defaultPriceRub: 10000,
		},
		{
			label: "Кариес (пломба)",
			serviceName: "Лечение глубокого кариеса с пломбой светового отверждения",
			code804n: TOOTH_804N_PRESETS.cariesFilling.code804n,
			defaultPriceRub: TOOTH_804N_PRESETS.cariesFilling.priceRub,
		},
	];

	return (
		<div className="space-y-1.5">
			<div className="text-xs font-bold text-[var(--ink-muted)] flex items-center gap-1">
				<Sparkles size={13} className="text-[var(--warning)]" />
				<span>Быстрые пресеты услуг:</span>
			</div>
			<div className="flex items-center gap-1.5 flex-wrap">
				{presets.map((preset) => {
					const catalogMatch = catalogServices?.find(
						(cs) =>
							(cs.code804n && cs.code804n === preset.code804n) ||
							cs.name.toLowerCase().includes(preset.label.toLowerCase()),
					);
					const priceRub = catalogMatch?.priceRub ?? preset.defaultPriceRub;
					return (
						<DenteButton
							key={preset.label}
							variant="secondary"
							size="sm"
							onClick={() => onSelectPreset(preset.serviceName, priceRub, false)}
							clinicalAutonomy
						>
							{preset.label} ({formatMajorDisplayMoney(priceRub, moneyOpts)})
						</DenteButton>
					);
				})}
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={() => onSelectPreset("Гарантийная переделка реставрации", 0, true)}
					clinicalAutonomy
				>
					Гарантия 100% ({formatMinorDisplayMoney(0n, moneyOpts)})
				</DenteButton>
			</div>
		</div>
	);
};
