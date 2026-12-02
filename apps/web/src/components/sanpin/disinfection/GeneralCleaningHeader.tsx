import React from "react";
import { Sparkles } from "lucide-react";
import { DenteButton, DenteCard } from "../../ui/index.js";

interface GeneralCleaningHeaderProps {
	onClose?: () => void;
	onApplyNormPreset: () => void;
}

export function GeneralCleaningHeader({ onApplyNormPreset }: GeneralCleaningHeaderProps) {
	return (
		<DenteCard padding="sm" className="bg-[var(--primary)]/5 border-[var(--primary)]/30 flex items-center justify-between gap-3 flex-wrap">
			<div className="flex items-center gap-2 text-xs text-[var(--ink)]">
				<Sparkles size={16} className="text-[var(--primary)] shrink-0" />
				<span>
					<strong>Стандартная норма:</strong> Операционная, Аламинол 5% (вирулицидный режим), экспозиция 60 мин, УФ 120 мин.
				</span>
			</div>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onApplyNormPreset}
			>
				Заполнить по норме
			</DenteButton>
		</DenteCard>
	);
}
