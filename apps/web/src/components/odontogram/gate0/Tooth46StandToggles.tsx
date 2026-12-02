import React from "react";
import { DenteButton } from "../../ui";
import { TOOTH46_PRESETS } from "./Tooth46ClinicalPresets";
import { Tooth46CariesBar } from "./Tooth46CariesBar";
import { Tooth46ProstheticBar } from "./Tooth46ProstheticBar";
import { LAYER_ITEMS } from "./tooth46LayerConstants";
import type {
	CariesDepth,
	CariesType,
	CrownMaterial,
	Tooth46ClinicalPreset,
	Tooth46LayerFlags,
} from "./tooth46Types";

export interface Tooth46StandTogglesProps {
	layers: Tooth46LayerFlags;
	activePreset?: Tooth46ClinicalPreset | null | undefined;
	onSelectPreset: (preset: Tooth46ClinicalPreset) => void;
	onToggle: (key: keyof Tooth46LayerFlags) => void;
	onChangeCrownMaterial?: ((mat: CrownMaterial) => void) | undefined;
	onToggleCondition?: ((type: "composite" | "crown") => void) | undefined;
	onChangeCariesType?: ((type: CariesType) => void) | undefined;
	onChangeCariesDepth?: ((depth: CariesDepth) => void) | undefined;
}

export const Tooth46StandToggles: React.FC<Tooth46StandTogglesProps> = ({
	layers,
	activePreset,
	onSelectPreset,
	onToggle,
	onChangeCrownMaterial,
	onToggleCondition,
	onChangeCariesType,
	onChangeCariesDepth,
}) => {
	return (
		<div className="w-full max-w-5xl flex flex-col gap-1.5 py-1.5">
			{/* Clinical States Segmented Preset Bar (Apple HIG Fade Mask & >= 44px Touch Targets) */}
			<div className="w-full flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none touch-pan-x overscroll-x-contain [mask-image:linear-gradient(to_right,black_calc(100%-28px),transparent_100%)]">
				<span className="text-[11px] font-medium text-[var(--ink-muted)] mr-0.5 shrink-0">
					Пресет:
				</span>
				{TOOTH46_PRESETS.map((preset) => {
					const isCurrent = activePreset === preset.id;
					return (
						<DenteButton
							key={preset.id}
							type="button"
							variant={isCurrent ? "primary" : "secondary"}
							size="sm"
							data-preset-id={preset.id}
							onClick={() => onSelectPreset(preset.id)}
							title={preset.description}
						>
							{preset.badge}
						</DenteButton>
					);
				})}
			</div>

			{/* Sub-toolbar: Crown Materials & Defect Statuses */}
			<Tooth46ProstheticBar
				layers={layers}
				onChangeCrownMaterial={onChangeCrownMaterial}
				onToggleCondition={onToggleCondition}
			/>

			{/* Sub-toolbar: Caries Class & WHO Depth Stages Quick Picker */}
			<Tooth46CariesBar
				layers={layers}
				onChangeCariesType={onChangeCariesType}
				onChangeCariesDepth={onChangeCariesDepth}
			/>

			{/* Granular Architectural Layer Flags (Touch Targets >= 44px on Mobile) */}
			<div className="w-full flex md:flex-wrap items-center gap-1.5 pt-1 border-t border-current/10 overflow-x-auto md:overflow-visible scrollbar-none touch-pan-x overscroll-x-contain [mask-image:linear-gradient(to_right,black_calc(100%-28px),transparent_100%)] md:[mask-image:none]">
				<span className="text-[11px] font-medium text-[var(--ink-muted)] mr-0.5 shrink-0 hidden sm:inline">
					Слои:
				</span>
				{LAYER_ITEMS.map(([key, label]) => {
					const active = Boolean(layers[key]);
					return (
						<DenteButton
							key={key}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onToggle(key)}
							className={
								active
									? "!bg-[var(--teal-surface)] !border-[var(--primary)]/50 !text-[var(--primary-text,var(--primary))]"
									: "opacity-75 hover:opacity-100"
							}
						>
							{active ? "✓ " : ""}
							{label}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
