/**
 * apps/web/src/components/visit/billing/DoctorDiscountPresetsList.tsx
 * Preset buttons list for doctor autonomy discount popover.
 * Compliant with Mandate 8b (<= 120 lines).
 */

import React from "react";
import { ShieldCheck, Zap, Check } from "lucide-react";
import { DOCTOR_DISCOUNT_PRESETS } from "../visitBillingTypes.js";
import { DenteButton } from "../../ui";

export interface DoctorDiscountPresetsListProps {
	isGlobalWarranty100: boolean;
	globalDiscountPercent: number;
	onSelectPreset: (percent: number, reason: string) => void;
}

export const DoctorDiscountPresetsList: React.FC<DoctorDiscountPresetsListProps> = ({
	isGlobalWarranty100,
	globalDiscountPercent,
	onSelectPreset,
}) => {
	return (
		<div className="grid grid-cols-1 gap-1">
			{DOCTOR_DISCOUNT_PRESETS.map((preset) => {
				const isSelected =
					(preset.percent === 100 && isGlobalWarranty100) ||
					(!isGlobalWarranty100 && globalDiscountPercent === preset.percent);
				return (
					<DenteButton
						key={preset.percent}
						type="button"
						variant={isSelected ? "primary" : "secondary"}
						size="sm"
						onClick={() => onSelectPreset(preset.percent, preset.reason)}
						title={preset.reason ? `Применить скидку: ${preset.reason}` : "Сбросить скидку"}
						className={`h-7 px-2.5 justify-between w-full text-left whitespace-nowrap ${
							isSelected
								? preset.percent === 100
									? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs"
									: "bg-amber-600 hover:bg-amber-700 text-white shadow-2xs"
								: "bg-[var(--paper-soft)] hover:bg-[var(--line)] text-[var(--ink)]"
						}`}
						data-testid={`btn-discount-preset-${preset.percent}`}
						rightIcon={isSelected ? <Check className="w-3 h-3 shrink-0" /> : undefined}
					>
						<span className="flex items-center gap-1.5">
							{preset.percent === 100 ? <ShieldCheck className="w-3 h-3 shrink-0" /> : <Zap className="w-3 h-3 shrink-0" />}
							<span>{preset.label}</span>
						</span>
					</DenteButton>
				);
			})}
		</div>
	);
};
