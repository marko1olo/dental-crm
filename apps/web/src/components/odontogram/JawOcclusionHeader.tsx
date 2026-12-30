import React from "react";
import { Zap } from "lucide-react";
import { DenteButton } from "../ui";

export interface JawOcclusionHeaderProps {
	readonly onApplyNorm: () => void;
}

/**
 * Действие шапки модалки прикуса в ResponsiveModalSurface: кнопка физиологической
 * нормы. Заголовок, подзаголовок и единственный [X] рендерит сама поверхность —
 * второй крестик здесь не дублируется.
 */
export const JawOcclusionHeader: React.FC<JawOcclusionHeaderProps> = ({
	onApplyNorm,
}) => {
	return (
		<DenteButton
			type="button"
			variant="secondary"
			size="sm"
			onClick={onApplyNorm}
			title="Физиологическая норма (ортогнатический прикус)"
			data-testid="jaw-1click-norm-btn"
			leftIcon={<Zap className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
		>
			Физиологическая норма
		</DenteButton>
	);
};
