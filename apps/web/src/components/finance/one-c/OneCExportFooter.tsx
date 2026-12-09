import React from "react";
import { Copy, Download, FileText } from "lucide-react";
import { DenteButton } from "../../ui";

export interface OneCExportFooterProps {
	readonly handleCopyAccountantSummary: () => void;
	readonly handleCopyXml: () => void;
	readonly handleDownloadXml: () => void;
	readonly onClose: () => void;
}

export const OneCExportFooter: React.FC<OneCExportFooterProps> = ({
	handleCopyAccountantSummary,
	handleCopyXml,
	handleDownloadXml,
	onClose,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3 w-full">
			<div className="contents sm:flex sm:items-center sm:gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleCopyAccountantSummary}
					leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					title="Сводка для бухгалтерии"
				>
					<span>
						<span className="hidden sm:inline">Сводка для бухгалтерии</span>
						<span className="sm:hidden">Сводка</span>
					</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleCopyXml}
					leftIcon={<Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					title="Скопировать XML CommerceML"
				>
					<span>
						<span className="hidden sm:inline">Скопировать XML</span>
						<span className="sm:hidden">XML</span>
					</span>
				</DenteButton>
			</div>

			<div className="contents sm:flex sm:items-center sm:gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onClose}
				>
					Отмена
				</DenteButton>
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={handleDownloadXml}
					className="w-full sm:w-auto"
					leftIcon={<Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					title="Скачать официальный XML CommerceML 2.09 для загрузки в 1С:Бухгалтерия 8.3"
					data-testid="billing-1c-download-xml-button"
				>
					<span>Экспорт в 1С (XML)</span>
				</DenteButton>
			</div>
		</div>
	);
};
