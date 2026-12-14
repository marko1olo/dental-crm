/**
 * ExportActionButtons.tsx — Кнопки действий экспорта (Печать, Telegram, Архив, Сохранить) (Мандат 8b <= 120 строк).
 */

import React from "react";
import { Archive, Download, Printer, Send } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

interface ExportActionButtonsProps {
	isSaving: boolean;
	onPrint: () => void;
	onSendTelegram: () => void;
	onDownload: (isArchive: boolean) => void;
}

export const ExportActionButtons: React.FC<ExportActionButtonsProps> = ({
	isSaving,
	onPrint,
	onSendTelegram,
	onDownload,
}) => {
	return (
		<div className="w-full flex flex-wrap items-center justify-between gap-2">
			<div className="flex items-center gap-2 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onPrint}
					className="max-md:min-h-[44px] text-xs"
					data-testid="btn-print-imaging-report"
					title="Печать медицинского бланка исследования"
					leftIcon={<Printer className="w-4 h-4 text-current" />}
				>
					Печать бланка
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onSendTelegram}
					className="max-md:min-h-[44px] text-xs"
					data-testid="btn-export-telegram"
					title="Отправить снимок пациенту в Telegram"
					leftIcon={<Send className="w-4 h-4 text-current shrink-0" />}
				>
					В Telegram
				</DenteButton>
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => onDownload(true)}
					className="max-md:min-h-[44px] text-xs"
					data-testid="btn-export-zip-archive"
					title="Скачать полный архив исследования"
					leftIcon={<Archive className="w-4 h-4 text-current" />}
				>
					В архив
				</DenteButton>
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					loading={isSaving}
					onClick={() => onDownload(false)}
					className="max-md:min-h-[44px] text-xs font-bold"
					data-testid="btn-download-imaging-file"
					leftIcon={<Download className="w-4 h-4 text-current" />}
				>
					{isSaving ? "Экспорт..." : "Сохранить файл"}
				</DenteButton>
			</div>
		</div>
	);
};
