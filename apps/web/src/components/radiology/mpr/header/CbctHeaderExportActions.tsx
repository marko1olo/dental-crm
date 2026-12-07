/**
 * CbctHeaderExportActions.tsx — Кнопки экспорта в ЭМК, смету и протокол (Мандаты 8e, 8x, 8b).
 */

import React from "react";
import { Camera, FileText, Receipt, Sparkles } from "lucide-react";
import { DenteButton } from "../../../ui";
import type { StudioMode } from "../cbctStudioTypes";

export interface CbctHeaderExportActionsProps {
	readonly studioMode?: StudioMode | undefined;
	readonly handleExportToEmr: () => void;
	readonly handleExportCbctToFinance?: (() => void) | undefined;
	readonly handleExportPdfReport: () => void;
	readonly onCopySnapshotToClipboard?: (() => void) | undefined;
}

export const CbctHeaderExportActions: React.FC<CbctHeaderExportActionsProps> = ({
	studioMode,
	handleExportToEmr,
	handleExportCbctToFinance,
	handleExportPdfReport,
	onCopySnapshotToClipboard,
}) => {
	const isImplantMode = studioMode === "implant";

	return (
		<div className="flex items-center gap-1.5 flex-shrink-0">
			<div className="max-sm:hidden flex items-center gap-1.5">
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
						<span className="max-xl:hidden">Снимок</span>
					</DenteButton>
				)}

				{!isImplantMode && handleExportCbctToFinance && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleExportCbctToFinance}
						className="gap-1.5 shadow-none"
						title="Добавить КЛКТ-исследование в смету приёма"
						leftIcon={<Receipt className="w-3.5 h-3.5 text-[var(--primary)]" />}
					>
						<span className="max-xl:hidden">В смету</span>
					</DenteButton>
				)}

				{!isImplantMode && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleExportToEmr}
						className="gap-1.5 shadow-none"
						title="Сохранить протокол в медицинскую карту приёма"
						leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--warning,orange)]" />}
					>
						<span className="max-xl:hidden">В карту</span>
					</DenteButton>
				)}
			</div>

			<DenteButton
				type="button"
				variant={isImplantMode ? "secondary" : "primary"}
				size="sm"
				onClick={handleExportPdfReport}
				className={`px-3 font-semibold gap-1.5 ${isImplantMode ? "shadow-none text-[var(--ink)]" : "text-white"}`}
				title="Сформировать печатный клинический отчет A4"
				leftIcon={
					<FileText
						className={`w-3.5 h-3.5 ${isImplantMode ? "text-[var(--ink-muted)]" : "text-white"}`}
					/>
				}
			>
				<span>Отчет A4</span>
			</DenteButton>
		</div>
	);
};
