import React from "react";
import { PEDIATRIC_SURFACE_PRESETS } from "./constants";
import { DenteButton } from "../../ui/DenteButton";

interface PediatricToothSurfacesCardProps {
	readonly selectedSurfaces: readonly string[];
	readonly onToggleSurface: (surf: string) => void;
	readonly onApplySurfacePreset: (surfs: readonly string[]) => void;
}

export const PediatricToothSurfacesCard: React.FC<PediatricToothSurfacesCardProps> = ({
	selectedSurfaces,
	onToggleSurface,
	onApplySurfacePreset,
}) => {
	return (
		<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3">
			<div className="mb-2 flex items-center justify-between">
				<span className="text-xs font-bold text-[var(--ink)]">
					Поверхности зуба:
				</span>
				<span className="text-xs font-mono font-bold text-[var(--primary-text)]">
					[{selectedSurfaces.join(", ") || "O"}]
				</span>
			</div>

			<div className="mb-2 flex flex-wrap gap-1.5">
				{PEDIATRIC_SURFACE_PRESETS.map((preset) => {
					const isMatch =
						preset.surfaces.length === selectedSurfaces.length &&
						preset.surfaces.every((s) => selectedSurfaces.includes(s));
					return (
						<DenteButton
							key={preset.id}
							variant="secondary"
							size="md"
							onClick={() => onApplySurfacePreset(preset.surfaces)}
							className={`min-h-[48px] font-mono font-bold ${
								isMatch
									? "!bg-[var(--teal-soft)] !text-[var(--primary-text)] !border-[var(--teal-border)]"
									: ""
							}`}
							title={preset.descriptionRu}
							data-testid={`pediatric-surf-preset-${preset.id}`}
						>
							[{preset.labelRu}]
						</DenteButton>
					);
				})}
			</div>

			<div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--line)] pt-2">
				<span className="text-[11px] text-[var(--ink-muted)] mr-1">
					По отдельности:
				</span>
				{(["O", "V", "L", "M", "D"] as const).map((surf) => {
					const isActive = selectedSurfaces.includes(surf);
					return (
						<DenteButton
							key={surf}
							variant="secondary"
							size="md"
							onClick={() => onToggleSurface(surf)}
							className={`min-h-[48px] min-w-[48px] font-mono font-bold ${
								isActive
									? "!bg-[var(--teal-soft)] !text-[var(--primary-text)] !border-[var(--teal-border)]"
									: ""
							}`}
							title={`Поверхность ${surf}`}
							data-testid={`pediatric-surf-btn-${surf}`}
						>
							{surf}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
