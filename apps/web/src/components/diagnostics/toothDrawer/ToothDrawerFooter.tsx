import React from "react";
import type { ToothData } from "../../odontogram/ToothChart";
import { getToothStateLabelRu } from "../../odontogram/chart/toothChartTypes";
import { DenteButton } from "../../ui";

interface ToothDrawerFooterProps {
	toothNumber: number;
	toothData?: ToothData | undefined;
	onClose: () => void;
}

export const ToothDrawerFooter: React.FC<ToothDrawerFooterProps> = ({
	toothNumber,
	toothData,
	onClose,
}) => {
	const stateLabel = toothData?.state ? getToothStateLabelRu(toothData.state) : "Здоров";

	return (
		<footer className="dente-tooth-drawer-footer">
			<div className="footer-left">
				<span className="status-note">
					Зуб #{toothNumber} • {stateLabel}
				</span>
			</div>
			<div className="footer-actions flex items-center gap-2">
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onClose}
					className="dente-drawer-btn-secondary"
					data-testid="tooth-drawer-cancel-btn"
				>
					Отмена
				</DenteButton>
				<DenteButton
					variant="primary"
					size="md"
					onClick={onClose}
					className="dente-drawer-btn-primary"
					data-testid="tooth-drawer-primary-cta-btn"
				>
					Готово
				</DenteButton>
			</div>
		</footer>
	);
};
