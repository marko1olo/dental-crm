import React from "react";
import { DirectRvgFooter } from "../DirectRvgFooter";
import type { DirectRvgFooterActionsProps } from "./types";

export const DirectRvgFooterActions: React.FC<DirectRvgFooterActionsProps> = ({
	selectedTeeth,
	calculatedDoseMicrosv,
	isSaving,
	hasImage,
	onClose,
	onExportDicom,
	onSendToLab,
	onSaveToEmr,
	onSendToPlan,
	onRetake,
	onPrintReport,
}) => {
	return (
		<DirectRvgFooter
			selectedTeeth={selectedTeeth}
			calculatedDoseMicrosv={calculatedDoseMicrosv}
			isSaving={isSaving}
			hasImage={hasImage}
			onClose={onClose}
			onExportDicom={onExportDicom}
			onSendToLab={onSendToLab}
			onSaveToEmr={onSaveToEmr}
			onSendToPlan={onSendToPlan}
			onRetake={onRetake}
			onPrintReport={onPrintReport}
		/>
	);
};

export default DirectRvgFooterActions;
