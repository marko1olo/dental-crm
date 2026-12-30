/**
 * tabs/registry/DocumentRowExportActions.tsx
 * Specialized export and integration menu actions (Mandate 8b <= 120 lines)
 */

import React from "react";
import { FileCheck, FileCode2, FileText, Loader2, Printer, X } from "lucide-react";
import { DenteButton } from "../../../ui/index.js";
import type { DocumentRowProps } from "./documentRegistryTypes";

export const DocumentRowExportActions: React.FC<DocumentRowProps & { onClose: () => void }> = React.memo(
	function DocumentRowExportActions(props) {
		const {
			document,
			onClose,
			documentStatusSavingId,
			downloadIssuedDocumentHtml,
			downloadIssuedDocumentPdf,
			handleDirectPrintDocumentA4,
			openIssuedDocumentHtml,
			downloadTaxDocumentXml,
			setIsFnsNdflXmlOpen,
			setIsEgiszRemdOpen,
			requestDocumentVoid,
		} = props;

		const isSaving = documentStatusSavingId === document.id;
		const hasArchive = (document.status === "issued" || document.status === "voided") &&
			Boolean(document.issuedSnapshotSha256 && document.issuedSnapshotCreatedAt);

		return (
			<>
				{hasArchive && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						className="justify-start"
						leftIcon={<FileCode2 className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
						onClick={() => { onClose(); void downloadIssuedDocumentHtml?.(document.id); }}
					>
						Скачать HTML
					</DenteButton>
				)}
				{document.status === "draft" && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						className="justify-start"
						leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
						onClick={() => { onClose(); void downloadIssuedDocumentPdf(document.id); }}
					>
						Печать PDF (Черновик)
					</DenteButton>
				)}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-start"
					leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
					onClick={() => { onClose(); if (handleDirectPrintDocumentA4) void handleDirectPrintDocumentA4(document.id, document.title); else void openIssuedDocumentHtml(document.id); }}
				>
					Прямая печать (A4)
				</DenteButton>
				{document.kind === "tax_deduction_certificate" && document.status === "issued" && (
					<>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start"
							leftIcon={<FileText className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
							onClick={() => { onClose(); void downloadTaxDocumentXml?.(document.id); }}
						>
							Файл для налоговой
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start"
							leftIcon={<FileText className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
							onClick={() => { onClose(); setIsFnsNdflXmlOpen?.(true); }}
						>
							Справка для вычета
						</DenteButton>
					</>
				)}
				{(document.kind === "dental_medical_card_043u" || document.kind === "orthodontic_medical_card_043_1u" || document.kind === "medical_record_extract") && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						className="justify-start"
						leftIcon={<FileCheck className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
						onClick={() => { onClose(); setIsEgiszRemdOpen?.(true); }}
					>
						Передача в госреестр
					</DenteButton>
				)}
				{document.status !== "voided" && (
					<DenteButton
						type="button"
						variant="destructive-ghost"
						size="sm"
						fullWidth
						className="justify-start"
						loading={isSaving}
						leftIcon={isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
						onClick={() => {
							if (isSaving) return;
							onClose();
							requestDocumentVoid(document);
						}}
					>
						{isSaving ? "Аннулирование..." : "Аннулировать"}
					</DenteButton>
				)}
			</>
		);
	},
);
