/**
 * CbctSidebarExportButtons.tsx — Кнопки быстрых действий экспорта в сайдбаре (Мандаты 8e, 8b).
 */

import React from "react";
import { Download, FileText, Printer, Receipt, Sparkles } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface CbctSidebarExportButtonsProps {
	readonly handleExportToEmr: () => void;
	readonly handleExportPdfReport: () => void;
	readonly handleExportToPlan: () => void;
	readonly handleExportToFinance?: (() => void) | undefined;
	readonly handleExport300DpiSnapshot?: (() => void) | undefined;
}

export const CbctSidebarExportButtons: React.FC<CbctSidebarExportButtonsProps> = ({
	handleExportToEmr,
	handleExportPdfReport,
	handleExportToPlan,
	handleExportToFinance,
	handleExport300DpiSnapshot,
}) => {
	return (
		<div className="flex flex-col gap-1.5 pt-2 border-t border-[var(--line)]">
			{handleExportToFinance && (
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={handleExportToFinance}
					className="w-full font-semibold gap-2 shadow-sm"
					title="Добавить имплантат и КЛКТ в смету приёма"
					leftIcon={<Receipt className="w-3.5 h-3.5" />}
				>
					<span>Добавить в смету</span>
				</DenteButton>
			)}

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={handleExportToEmr}
				className="w-full bg-[var(--paper-strong)] text-[var(--text)] hover:bg-[var(--line)] gap-2 shadow-none"
				title="Внести замеры и протокол в карту обследования"
				leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--warning,orange)]" />}
			>
				<span>В медицинскую карту</span>
			</DenteButton>

			<div className="grid grid-cols-2 gap-1.5">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleExportPdfReport}
					className="px-2 bg-[var(--paper-strong)] text-[var(--text)] hover:bg-[var(--line)] shadow-none"
					title="Печать отчета исследования"
					leftIcon={<Printer className="w-3.5 h-3.5" />}
				>
					<span>Печать A4</span>
				</DenteButton>

				{handleExport300DpiSnapshot ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleExport300DpiSnapshot}
						className="px-2 bg-[var(--paper-strong)] text-[var(--text)] hover:bg-[var(--line)] shadow-none"
						title="Экспорт HD снимка 300 DPI"
						leftIcon={<Download className="w-3.5 h-3.5" />}
					>
						<span>Экспорт HD</span>
					</DenteButton>
				) : (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleExportToPlan}
						className="px-2 bg-[var(--paper-strong)] text-[var(--text)] hover:bg-[var(--line)] shadow-none"
						title="Перенести в план лечения"
						leftIcon={<FileText className="w-3.5 h-3.5" />}
					>
						<span>В план</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
};
