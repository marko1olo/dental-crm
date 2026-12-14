import React from "react";
import { Check, Download, Send } from "lucide-react";
import { showToast } from "../../GlobalToast";
import type { HotFolderIntakeFooterActionsProps } from "./types";
import { DenteButton } from "../../ui";

export const HotFolderIntakeFooterActions: React.FC<HotFolderIntakeFooterActionsProps> = ({
	activeItem,
	protocolNote,
	onAttachToEmr,
	onExportDicom,
	onSendToLab,
}) => {
	const handleExport = () => {
		if (activeItem) {
			onExportDicom?.(activeItem);
			showToast(`Экспорт DICOM (${activeItem.filename}) выполнен`, "info");
		} else {
			showToast("Выберите снимок для экспорта", "info");
		}
	};

	const handleSendLab = () => {
		if (activeItem) {
			onSendToLab?.(activeItem, protocolNote);
			showToast("Снимок отправлен в зуботехническую лабораторию", "info");
		} else {
			showToast("Выберите снимок для отправки", "info");
		}
	};

	return (
		<div className="hfi-right-footer">
			<DenteButton
				type="button"
				variant="primary"
				onClick={() => {
					if (!activeItem) {
						showToast("Выберите или перетащите снимок слева для сохранения в карту", "info");
						return;
					}
					onAttachToEmr();
				}}
				className="hfi-primary-attach-btn"
				data-testid="hfi-primary-attach-btn"
				leftIcon={<Check className="w-4 h-4" />}
			>
				<span>Сохранить в карту</span>
			</DenteButton>

			<div className="hfi-secondary-actions-row">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleExport}
					className="hfi-secondary-btn [&.dente-ui-btn]:px-2 [&.dente-ui-btn]:text-xs"
					title="Экспорт DICOM"
					data-testid="hfi-export-dicom-btn"
					leftIcon={<Download className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Экспорт</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleSendLab}
					className="hfi-secondary-btn [&.dente-ui-btn]:px-2 [&.dente-ui-btn]:text-xs"
					title="Отправить в лабораторию"
					data-testid="hfi-send-lab-btn"
					leftIcon={<Send className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Лаборатория</span>
				</DenteButton>
			</div>
		</div>
	);
};
