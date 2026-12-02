/**
 * apps/web/src/components/documents/studio/DocumentsStudioFooter.tsx
 *
 * Канонический подвал Студии документов DENTE CRM (Мандаты 8am, 8e & Apple HIG).
 * Содержит РОВНО ОДНУ Primary CTA кнопку #0d9488 (var(--teal), Мандат 8am).
 * В кнопках ZERO disabled атрибутов (Мандат 8e, Автономия врача).
 * На смартфонах закреплен в нижней трети экрана (Apple HIG Natural Thumb Zone).
 */

import React from "react";
import { Download, Printer, Send, Zap, FileText, CheckCircle2 } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import type { DocumentPackageKey } from "../../consents/consentCatalogData";

export interface DocumentsStudioFooterProps {
	readonly onPrimarySignAndPrint: () => void;
	readonly onDownloadTxt?: () => void;
	readonly onSendMessenger?: () => void;
	readonly onPrintBlank?: () => void;
	readonly onConfirmPaper?: () => void;
	readonly onDownloadXml?: () => void;
	readonly onDownloadNoMedopl?: () => void;
	readonly hasSigned?: boolean;
	readonly activePackage?: DocumentPackageKey;
}

export const DocumentsStudioFooter: React.FC<DocumentsStudioFooterProps> = ({
	onPrimarySignAndPrint,
	onDownloadTxt,
	onSendMessenger,
	onPrintBlank,
	onConfirmPaper,
	onDownloadXml,
	onDownloadNoMedopl,
	hasSigned,
	activePackage,
}) => {
	const isTax = activePackage === "tax_certificate";
	const isConsent = activePackage === "informed_consent";

	return (
		<footer className="dente-docs-footer-bar" data-testid="documents-studio-footer">
			<div className="dente-docs-footer-secondary-actions flex items-center gap-2 sm:flex-wrap">
				{onDownloadTxt && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onDownloadTxt}
						leftIcon={<Download className="w-4 h-4" />}
						title="Экспорт текста документа"
					>
						Экспорт
					</DenteButton>
				)}

				{onSendMessenger && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onSendMessenger}
						leftIcon={<Send className="w-4 h-4" />}
						title="Отправить в мессенджер"
					>
						Мессенджер
					</DenteButton>
				)}

				{isTax && onPrintBlank && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						data-testid="btn-tax-print-blank"
						onClick={onPrintBlank}
						leftIcon={<FileText className="w-4 h-4" />}
						title="Распечатать чистый бланк справки для заполнения от руки"
					>
						Чистый бланк («________»)
					</DenteButton>
				)}

				{isTax && onDownloadXml && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onDownloadXml}
						leftIcon={<Download className="w-4 h-4" />}
						title="Выгрузить XML для отправки через оператора ТКС"
					>
						Выгрузить XML (ТКС)
					</DenteButton>
				)}

				{isTax && onDownloadNoMedopl && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onDownloadNoMedopl}
						leftIcon={<Download className="w-4 h-4" />}
						title="Скачать файл электронного реестра NO_MEDOPL (5.01)"
					>
						NO_MEDOPL (5.01)
					</DenteButton>
				)}

				{isConsent && onPrintBlank && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						data-testid="btn-print-blank-consent"
						onClick={onPrintBlank}
						leftIcon={<FileText className="w-4 h-4" />}
						title="Распечатать чистый бланк согласия"
					>
						<span className="hidden sm:inline">Печать бланка А4 (Чистый бланк)</span>
						<span className="sm:hidden">Чистый бланк А4</span>
					</DenteButton>
				)}

				{isConsent && onConfirmPaper && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						data-testid="btn-confirm-paper-signed"
						onClick={onConfirmPaper}
						leftIcon={<CheckCircle2 className="w-4 h-4 text-[var(--primary)]" />}
						title="Подтвердить наличие физического бумажного оригинала с подписью"
					>
						Подпись на бумаге
					</DenteButton>
				)}
			</div>

			<div className="dente-docs-footer-cta-container">
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					className="dente-btn-primary-cta"
					onClick={onPrimarySignAndPrint}
					leftIcon={isTax ? <Zap className="w-4 h-4" /> : <Printer className="w-4 h-4" />}
					data-testid={isTax ? "tax-cert-print-btn" : isConsent ? "btn-batch-sign-consents" : "primary-batch-print-cta"}
					title={isTax ? "Печать справки для налогового вычета (А4)" : isConsent ? "Подписать пакет согласий" : "Распечатать комплект документов и утвердить"}
				>
					<span className="hidden sm:inline">
						{isTax
							? "Печать справки для налогового вычета (А4)"
							: isConsent
								? "Подписать пакет согласий и распечатать"
								: hasSigned
									? "Распечатать подписанный пакет приёма"
									: "Распечатать пакет приёма и подписать"}
					</span>
					<span className="sm:hidden">
						{isTax ? "Печать справки (А4)" : isConsent ? "Подписать пакет" : "Распечатать"}
					</span>
				</DenteButton>
			</div>
		</footer>
	);
};

DocumentsStudioFooter.displayName = "DocumentsStudioFooter";
