import React from "react";
import {
	STANDARD_CLINICAL_DIAMETERS,
	STANDARD_CLINICAL_LENGTHS,
} from "../../implant/implantCatalog";
import { DenteSelect } from "../../../../../ui";

export interface ImplantDimensionsSelectorProps {
	readonly selectedDiameterMm: number;
	readonly onSelectDiameterMm?: ((diameter: number) => void) | undefined;
	readonly selectedLengthMm: number;
	readonly onSelectLengthMm?: ((length: number) => void) | undefined;
	readonly platformColor: string;
}

export const ImplantDimensionsSelector: React.FC<ImplantDimensionsSelectorProps> = ({
	selectedDiameterMm, onSelectDiameterMm, selectedLengthMm, onSelectLengthMm,
}) => {
	const resolvedDiameter = STANDARD_CLINICAL_DIAMETERS.find((d) => Math.abs(selectedDiameterMm - d) < 0.1) ?? STANDARD_CLINICAL_DIAMETERS[1] ?? 4.0;
	const resolvedLength = STANDARD_CLINICAL_LENGTHS.find((l) => Math.abs(selectedLengthMm - l) < 0.1) ?? STANDARD_CLINICAL_LENGTHS[1] ?? 10.0;

	return (
		<div className="grid grid-cols-2 gap-2">
			<DenteSelect
				label="Диаметр"
				testId="cbct-implant-diam-select"
				value={String(resolvedDiameter)}
				onChange={(val) => {
					const parsed = Number.parseFloat(val);
					if (Number.isFinite(parsed)) onSelectDiameterMm?.(parsed);
				}}
				className="[&>button]:h-8 [&>button]:min-h-[32px] [&>button]:px-2.5 [&>button]:text-xs [&>button]:font-mono"
				options={STANDARD_CLINICAL_DIAMETERS.map((d) => ({
					value: String(d),
					label: `Ø${d.toFixed(1)} мм`,
				}))}
			/>

			<DenteSelect
				label="Длина"
				testId="cbct-implant-len-select"
				value={String(resolvedLength)}
				onChange={(val) => {
					const parsed = Number.parseFloat(val);
					if (Number.isFinite(parsed)) onSelectLengthMm?.(parsed);
				}}
				className="[&>button]:h-8 [&>button]:min-h-[32px] [&>button]:px-2.5 [&>button]:text-xs [&>button]:font-mono"
				options={STANDARD_CLINICAL_LENGTHS.map((l) => ({
					value: String(l),
					label: `${l.toFixed(1)} мм`,
				}))}
			/>
		</div>
	);
};
