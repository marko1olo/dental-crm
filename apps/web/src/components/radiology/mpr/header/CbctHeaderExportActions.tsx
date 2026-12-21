/**
 * CbctHeaderExportActions.tsx — Кнопки экспорта в ЭМК, смету и протокол (Мандаты 8e, 8x, 8b).
 */

import React from "react";
import { Camera, FileText, Receipt, Sparkles } from "lucide-react";
import { DenteButton } from "../../../ui";
import type { StudioMode } from "../cbctStudioTypes";

export interface CbctHeaderExportActionsProps {
	readonly studioMode?: StudioMode | undefined;
	readonly isSidebarOpen?: boolean | undefined;
	readonly hasVolume?: boolean | undefined;
	readonly handleExportToEmr: () => void;
	readonly handleExportCbctToFinance?: (() => void) | undefined;
	readonly handleExportPdfReport: () => void;
	readonly onCopySnapshotToClipboard?: (() => void) | undefined;
}

export const CbctHeaderExportActions: React.FC<CbctHeaderExportActionsProps> = ({
	studioMode,
	isSidebarOpen = false,
	hasVolume = true,
	handleExportToEmr,
	handleExportCbctToFinance,
	handleExportPdfReport,
	onCopySnapshotToClipboard,
}) => {
	const hideQuickExports = Boolean(isSidebarOpen) || studioMode === "implant" || studioMode === "endo";

	return (
		<div className="max-md:hidden flex items-center gap-1.5 flex-shrink-0">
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
						<span className="max-2xl:hidden">Снимок</span>
					</DenteButton>
				)}

				{!hideQuickExports && handleExportCbctToFinance && (
					<DenteButton
						type="button"
						variant={hasVolume ? "primary" : "secondary"}
						size={hasVolume ? "md" : "sm"}
						onClick={handleExportCbctToFinance}
						className="gap-1.5 shadow-none"
						title="Добавить КЛКТ-исследование в смету приёма"
						leftIcon={<Receipt className="w-3.5 h-3.5 text-current" />}
					>
						<span className="max-xl:hidden">В смету</span>
					</DenteButton>
				)}

				{!hideQuickExports && (
					<DenteButton
						type="button"
						variant={hasVolume && !handleExportCbctToFinance ? "primary" : "secondary"}
						size={hasVolume && !handleExportCbctToFinance ? "md" : "sm"}
						onClick={handleExportToEmr}
						className="gap-1.5 shadow-none"
						title="Сохранить протокол в медицинскую карту приёма"
						leftIcon={<Sparkles className={`w-3.5 h-3.5 ${hasVolume && !handleExportCbctToFinance ? "text-current" : "text-[var(--primary)]"}`} />}
					>
						<span className="max-xl:hidden">В карту</span>
					</DenteButton>
				)}
			</div>

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={handleExportPdfReport}
				className="max-md:hidden px-2.5 font-medium gap-1.5 whitespace-nowrap text-[var(--ink)] shadow-none"
				title="Сформировать печатный клинический отчёт А4"
				leftIcon={<FileText className="w-3.5 h-3.5 text-current" />}
			>
				<span>Отчёт А4</span>
			</DenteButton>
		</div>
	);
};
