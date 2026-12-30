import React from "react";
import { Grid2X2, Layers } from "lucide-react";
import { DentalImplant } from "../../../../../icons/DentalIcons";
import { DenteSegmented } from "../../../../../ui";
import { IMPLANT_BRANDS } from "./implantWorkspaceTypes";

export interface ImplantWorkspaceTopBarProps {
	readonly selectedBrand: string;
	readonly selectedDiameterMm: number;
	readonly selectedLengthMm: number;
	readonly platformColor: string;
	readonly viewMode: "mpr_mode" | "pano_cross_mode" | "pano_grid_mode";
	readonly setViewMode: (mode: "mpr_mode" | "pano_cross_mode" | "pano_grid_mode") => void;
	readonly crossSectionStepMm: number;
}

export const ImplantWorkspaceTopBar: React.FC<ImplantWorkspaceTopBarProps> = ({
	selectedBrand, selectedDiameterMm, selectedLengthMm, platformColor,
	viewMode, setViewMode, crossSectionStepMm,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-between px-2 sm:px-3 py-1.5 bg-[var(--paper-soft)] border border-[var(--line)] rounded-lg shrink-0 gap-1.5 sm:gap-2">
			<div className="max-md:hidden flex items-center gap-2 min-w-0">
				<DentalImplant className="w-4 h-4 text-[var(--palette-teal-200)] shrink-0" />
				<span className="text-xs font-bold text-[var(--ink)] truncate">Хирургическое планирование имплантации</span>
				<div className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-[var(--paper)] border border-[var(--line)] font-mono text-xs shrink-0">
					<span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: platformColor }} />
					<span className="font-bold text-[var(--ink)]">{IMPLANT_BRANDS.find((b) => b.key === selectedBrand)?.label ?? "Система не выбрана"}</span>
					<span className="text-[var(--ink-muted)]">Ø{selectedDiameterMm.toFixed(1)} × L{selectedLengthMm.toFixed(1)} мм</span>
				</div>
			</div>

			<DenteSegmented<"pano_grid_mode" | "pano_cross_mode" | "mpr_mode">
				size="sm"
				value={viewMode}
				onChange={setViewMode}
				ariaLabel="Режим отображения имплантологии"
				className="max-md:w-full shrink-0"
				options={[
					{
						value: "pano_grid_mode",
						label: `Плитка (${crossSectionStepMm} мм)`,
						shortLabel: "Плитка",
						icon: <Grid2X2 className="w-3.5 h-3.5 shrink-0" />,
						testId: "cbct-implant-submode-grid-btn",
					},
					{
						value: "pano_cross_mode",
						label: "ОПТГ + Срез",
						icon: <Layers className="w-3.5 h-3.5 shrink-0" />,
						testId: "cbct-implant-submode-panocross-btn",
					},
					{
						value: "mpr_mode",
						label: "MPR 3D + План",
						testId: "cbct-implant-submode-mpr-btn",
					},
				]}
			/>
		</div>
	);
};
