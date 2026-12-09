import React from "react";
import type { ImplantBrandKey } from "../../../../implantSafetyEngine";
import { IMPLANT_BRANDS } from "./implantWorkspaceTypes";
import { DenteSelect } from "../../../../../ui";

export interface ImplantBrandSelectorProps {
	readonly selectedBrand: string;
	readonly onSelectBrand?: ((brand: ImplantBrandKey) => void) | undefined;
	readonly articleNumber: string;
}

export const ImplantBrandSelector: React.FC<ImplantBrandSelectorProps> = ({
	selectedBrand, onSelectBrand,
}) => {
	const matchedBrand = IMPLANT_BRANDS.find((b) => b.key === selectedBrand)?.key ?? IMPLANT_BRANDS[0]?.key ?? "osstem";
	return (
		<div className="min-w-0" data-testid="cbct-selected-implant-card">
			<DenteSelect
				label="Система"
				testId="cbct-implant-brand-select"
				value={matchedBrand}
				onChange={(val) => {
					const found = IMPLANT_BRANDS.find((b) => b.key === val);
					if (found) onSelectBrand?.(found.key);
				}}
				className="[&>button]:h-8 [&>button]:min-h-[32px] [&>button]:px-2.5 [&>button]:text-xs"
				options={IMPLANT_BRANDS.map((b) => ({
					value: b.key,
					label: b.label,
				}))}
			/>
		</div>
	);
};
