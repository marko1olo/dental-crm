/**
 * DicomAiFindingsFooter.tsx — Нижняя панель подтверждения находок ИИ
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { Check } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";

interface Props {
	isApplyingToChart: boolean;
	onApplyFindingsToChart: () => void;
}

export const DicomAiFindingsFooter: React.FC<Props> = ({
	isApplyingToChart,
	onApplyFindingsToChart,
}) => {
	return (
		<div className="p-3.5 border-t border-[var(--palette-graphite-750)] bg-[var(--palette-graphite-850)]">
			<DenteButton
				type="button"
				variant="primary"
				size="lg"
				fullWidth
				data-testid="btn-dicom-apply-findings"
				onClick={onApplyFindingsToChart}
				loading={isApplyingToChart}
				leftIcon={<Check size={16} />}
			>
				{isApplyingToChart ? "Вносим в формулу" : "Применить к зубной формуле"}
			</DenteButton>
		</div>
	);
};
