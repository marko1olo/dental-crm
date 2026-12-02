import React from "react";
import { Check } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import type { PediatricProtocolDefinition } from "./types";

interface PediatricMaterialsCardProps {
	readonly activePreset: PediatricProtocolDefinition;
	readonly selectedMaterial: string;
	readonly onSelectMaterial: (mat: string) => void;
}

export const PediatricMaterialsCard: React.FC<PediatricMaterialsCardProps> = ({
	activePreset,
	selectedMaterial,
	onSelectMaterial,
}) => {
	return (
		<div>
			<div className="mb-1.5 flex items-center justify-between">
				<span className="text-xs font-bold text-[var(--ink,#0f172a)]">
					Препарат / Материал протокола:
				</span>
				<span className="text-xs font-medium text-[var(--ink-muted,#64748b)] truncate">
					{selectedMaterial}
				</span>
			</div>
			<div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
				{activePreset.materials.map((mat) => {
					const isSelected = selectedMaterial === mat;
					return (
						<DenteButton
							key={mat}
							variant="secondary"
							size="lg"
							onClick={() => onSelectMaterial(mat)}
							className={`!h-auto min-h-[48px] px-3 py-2 rounded-xl text-xs text-left justify-between gap-2 [&>span]:w-full [&>span]:flex [&>span]:items-center [&>span]:justify-between [&>span]:gap-2 ${
								isSelected
									? "border-[var(--primary)] bg-[var(--primary)]/10 font-bold text-[var(--ink,#0f172a)] ring-1 ring-[var(--primary)]/20"
									: "hover:bg-[var(--paper-soft,#f8fafc)]"
							}`}
							data-testid={`pediatric-material-btn-${mat.replace(/\s+/g, "_")}`}
						>
							<span className="truncate">{mat}</span>
							{isSelected && (
								<Check className="h-3.5 w-3.5 text-[var(--primary)] shrink-0" />
							)}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
