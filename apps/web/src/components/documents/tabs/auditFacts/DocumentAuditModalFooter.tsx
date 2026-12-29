import React from "react";
import { Download, FileText, Printer } from "lucide-react";
import { DenteButton } from "../../../ui/index.js";

export interface DocumentAuditModalFooterProps {
	documentId?: string;
	hasHtmlDownloadUrl?: boolean;
	onClose: () => void;
	onOpenHtml: (id: string) => Promise<void> | void;
	onDownloadHtml: (id: string) => Promise<void> | void;
	onDownloadPdf: (id: string) => Promise<void> | void;
}

export const DocumentAuditModalFooter: React.FC<DocumentAuditModalFooterProps> = React.memo(
	function DocumentAuditModalFooter({
		documentId,
		hasHtmlDownloadUrl,
		onClose,
		onOpenHtml,
		onDownloadHtml,
		onDownloadPdf,
	}) {
		return (
			<div className="document-package-modal-footer flex items-center justify-between p-3 px-4 border-t border-[var(--line)] bg-[var(--paper-soft)] flex-wrap gap-2">
				<DenteButton type="button" variant="secondary" size="md" onClick={onClose}>
					Закрыть
				</DenteButton>
				<div className="flex items-center gap-2 flex-wrap">
					{documentId && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() => void onOpenHtml(documentId)}
							leftIcon={<FileText className="w-4 h-4" />}
						>
							Открыть бланк
						</DenteButton>
					)}
					{hasHtmlDownloadUrl && documentId && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() => void onDownloadHtml(documentId)}
							leftIcon={<Download className="w-4 h-4" />}
						>
							Скачать копию
						</DenteButton>
					)}
					{documentId && (
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={() => void onDownloadPdf(documentId)}
							leftIcon={<Printer className="w-4 h-4" />}
						>
							Печать и PDF
						</DenteButton>
					)}
				</div>
			</div>
		);
	},
);
