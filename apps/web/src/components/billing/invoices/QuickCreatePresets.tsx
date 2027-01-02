/**
 * apps/web/src/components/billing/invoices/QuickCreatePresets.tsx
 *
 * Clinical presets for fast invoice creation.
 */

import React from "react";
import { Sparkles } from "lucide-react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
} from "../../../i18n/formatDisplayMoney";
import { DenteButton } from "../../ui";

export interface QuickCreateCatalogService {
	readonly id?: string | undefined;
	readonly code804n?: string | undefined;
	readonly name: string;
	readonly priceRub: number;
}

interface QuickCreatePresetsProps {
	readonly catalogServices?: readonly QuickCreateCatalogService[] | undefined;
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
	const realPresets = (catalogServices ?? [])
		.filter((cs) => cs.name.trim().length > 0 && Number.isFinite(cs.priceRub) && cs.priceRub >= 0)
		.slice(0, 6);

	return (
		<div className="space-y-1.5">
			<div className="text-xs font-bold text-[var(--ink-muted)] flex items-center gap-1">
				<Sparkles size={13} className="text-[var(--warning)]" />
				<span>Быстрые пресеты из прейскуранта</span>
			</div>
			{realPresets.length === 0 ? (
				<p className="m-0 text-xs text-[var(--ink-muted)]" data-testid="quick-create-presets-empty">
					Пресеты появятся после заполнения прейскуранта клиники.
				</p>
			) : null}
			<div className="flex items-center gap-1.5 flex-wrap">
				{realPresets.map((preset, idx) => (
					<DenteButton
						key={preset.id?.trim() ? preset.id.trim() : `${preset.code804n ?? "svc"}-${preset.name}-${idx}`}
						variant="secondary"
						size="sm"
						onClick={() => onSelectPreset(preset.name, preset.priceRub, false)}
						clinicalAutonomy
					>
						{preset.name} ({formatMajorDisplayMoney(preset.priceRub, moneyOpts)})
					</DenteButton>
				))}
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
