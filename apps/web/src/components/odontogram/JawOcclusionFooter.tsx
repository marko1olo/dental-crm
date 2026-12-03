import type React from "react";
import { Check, Zap } from "lucide-react";
import { DenteButton } from "../ui";
import type {
	JawFindingPreset,
	JawOrOcclusionTarget,
} from "./jawOcclusionTypes";

export interface JawOcclusionFooterProps {
	readonly onClose: () => void;
	readonly selectedPreset: JawFindingPreset | undefined;
	readonly activeTab: JawOrOcclusionTarget;
	readonly currentPresets: readonly JawFindingPreset[];
	readonly onApplyPreset: (preset: JawFindingPreset) => void;
}

export const JawOcclusionFooter: React.FC<JawOcclusionFooterProps> = ({
	onClose,
	selectedPreset,
	activeTab,
	currentPresets,
	onApplyPreset,
}) => {
	const handleApply = () => {
		const defaultNormPresetId =
			activeTab === "JU"
				? "ju_norm"
				: activeTab === "JL"
					? "jl_norm"
					: "c_orthognathic";
		const presetToApply =
			selectedPreset ||
			currentPresets.find((p) => p.id === defaultNormPresetId) ||
			currentPresets.find((p) => p.isNorm) ||
			currentPresets[0];
		if (presetToApply) onApplyPreset(presetToApply);
	};

	return (
		<div className="flex items-center justify-between p-4 border-t border-[var(--odontogram-border-subtle,#e2e8f0)] bg-[var(--odontogram-surface,#f8fafc)]">
			<DenteButton
				type="button"
				variant="secondary"
				onClick={onClose}
			>
				Отмена
			</DenteButton>
			<DenteButton
				type="button"
				variant="primary"
				onClick={handleApply}
				data-testid="jaw-modal-apply-btn"
				leftIcon={selectedPreset ? <Check className="w-4 h-4 shrink-0" /> : <Zap className="w-4 h-4 shrink-0" />}
			>
				<span>
					{selectedPreset ? "Внести в карту" : "Физиологическая норма"}
				</span>
			</DenteButton>
		</div>
	);
};
