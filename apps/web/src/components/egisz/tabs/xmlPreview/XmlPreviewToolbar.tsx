/**
 * XmlPreviewToolbar.tsx — Top toolbar for validating, exporting, copying and submitting CDA XML
 */

import React from "react";
import { CheckCircle2, Copy, Download, FileArchive, Send } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface XmlPreviewToolbarProps {
	readonly tagCount: number;
	readonly onValidateCdaXml: () => void;
	readonly onDownloadXml: () => void;
	readonly onExportCurrentPackageZip: () => void;
	readonly onSendToRegistry: () => void;
	readonly onCopyXml: () => void;
	readonly isSending: boolean;
}

export const XmlPreviewToolbar: React.FC<XmlPreviewToolbarProps> = ({
	tagCount,
	onValidateCdaXml,
	onDownloadXml,
	onExportCurrentPackageZip,
	onSendToRegistry,
	onCopyXml,
	isSending,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-between gap-2">
			<div className="text-xs text-[var(--ink-muted)]">
				Структура данных документа (XML, тегов: {tagCount})
			</div>
			<div className="flex flex-wrap items-center gap-2">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onValidateCdaXml}
					leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary)]" strokeWidth={1.75} />}
				>
					Проверить XML
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onDownloadXml}
					data-testid="btn-export-cda-xml"
					leftIcon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					Скачать XML
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onExportCurrentPackageZip}
					data-testid="btn-export-current-zip"
					leftIcon={<FileArchive className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					Скачать архив (XML и подпись)
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					loading={isSending}
					onClick={onSendToRegistry}
					data-testid="btn-submit-egisz-remd"
					leftIcon={<Send className="w-3.5 h-3.5 text-[var(--primary)]" strokeWidth={1.75} />}
				>
					Отправить в Минздрав
				</DenteButton>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onCopyXml}
					leftIcon={<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					Копировать
				</DenteButton>
			</div>
		</div>
	);
};
