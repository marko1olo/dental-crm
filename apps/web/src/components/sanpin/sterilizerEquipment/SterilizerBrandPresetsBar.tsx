import {
	POPULAR_STERILIZER_BRAND_PRESETS,
	type PopularSterilizerBrandPreset,
} from "@dental/shared";
import { Sparkles } from "lucide-react";
import React from "react";
import { DenteBadge, DenteButton, DenteCard } from "../../ui/index.js";

export interface SterilizerBrandPresetsBarProps {
	readonly selectedPresetId: string | null;
	readonly onApplyPreset: (preset: PopularSterilizerBrandPreset) => void;
}

export function SterilizerBrandPresetsBar({
	selectedPresetId,
	onApplyPreset,
}: SterilizerBrandPresetsBarProps) {
	return (
		<DenteCard padding="sm" className="bg-[var(--paper-soft)] flex flex-col gap-2">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<span className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
					<Sparkles size={14} className="text-[var(--primary-text)]" /> Выберите типовой профиль стерилизатора или введите данные вручную:
				</span>
				<span className="text-[11px] text-[var(--ink-muted)]">Типовой профиль EN 13060</span>
			</div>

			<div className="flex flex-wrap gap-1.5">
				{POPULAR_STERILIZER_BRAND_PRESETS.map((p) => {
					const isSelected = selectedPresetId === p.id;
					return (
						<DenteButton
							key={p.id}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onApplyPreset(p)}
							className={
								isSelected
									? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)] font-semibold"
									: ""
							}
							title={`${p.descriptionRu} (${p.manufacturerRu})`}
						>
							<span className="inline-flex items-center gap-1.5">
								<span>{p.brandModel}</span>
								<DenteBadge tone={isSelected ? "accent" : "neutral"}>{p.chamberVolumeLiters} л</DenteBadge>
							</span>
						</DenteButton>
					);
				})}
			</div>
		</DenteCard>
	);
}
