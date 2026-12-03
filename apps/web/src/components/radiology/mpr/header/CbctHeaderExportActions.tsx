/**
 * CbctHeaderExportActions.tsx — Кнопки экспорта в ЭМК, смету и протокол (Мандаты 8e, 8x, 8b).
 */

import React from "react";
import { Camera, FileText, Receipt, Sparkles } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface CbctHeaderExportActionsProps {
	readonly handleExportToEmr: () => void;
	readonly handleExportCbctToFinance?: (() => void) | undefined;
	readonly handleExportPdfReport: () => void;
	readonly onCopySnapshotToClipboard?: (() => void) | undefined;
}

export const CbctHeaderExportActions: React.FC<CbctHeaderExportActionsProps> = ({
	handleExportToEmr,
	handleExportCbctToFinance,
	handleExportPdfReport,
	onCopySnapshotToClipboard,
}) => {
	return (
		<div className="flex items-center gap-1.5 flex-shrink-0">
			{onCopySnapshotToClipboard && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onCopySnapshotToClipboard}
					className="gap-1.5 shadow-none"
					title="Скопировать текущий снимок в буфер обмена"
					leftIcon={<Camera className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
				>
					<span className="hidden xl:inline">Снимок</span>
				</DenteButton>
			)}

			{handleExportCbctToFinance && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleExportCbctToFinance}
					className="gap-1.5 shadow-none"
					title="Добавить КЛКТ-исследование в смету приёма"
					leftIcon={<Receipt className="w-3.5 h-3.5 text-[var(--primary)]" />}
				>
					<span className="hidden xl:inline">В смету</span>
				</DenteButton>
			)}

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={handleExportToEmr}
				className="gap-1.5 shadow-none"
				title="Сохранить протокол в медицинскую карту приёма"
				leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--warning,orange)]" />}
			>
				<span className="hidden xl:inline">В карту</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="primary"
				size="sm"
				onClick={handleExportPdfReport}
				className="px-3 font-semibold gap-1.5"
				title="Сформировать печатный клинический отчет A4"
				leftIcon={<FileText className="w-3.5 h-3.5" />}
			>
				<span>Отчет A4</span>
			</DenteButton>
		</div>
	);
};
