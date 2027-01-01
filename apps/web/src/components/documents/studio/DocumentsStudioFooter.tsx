/**
 * apps/web/src/components/documents/studio/DocumentsStudioFooter.tsx
 *
 * Канонический подвал Студии документов DENTE CRM (Мандаты 8am, 8e & Apple HIG).
 * Содержит РОВНО ОДНУ Primary CTA кнопку var(--primary) (Мандат 8am).
 * В кнопках ZERO disabled атрибутов (Мандат 8e, Автономия врача).
 * На смартфонах закреплен в нижней трети экрана (Apple HIG Natural Thumb Zone).
 */

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronUp, Download, Printer, Send, Zap, FileText, CheckCircle2 } from "lucide-react";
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
	readonly onCancel?: (() => void) | undefined;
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
	onCancel,
}) => {
	const isTax = activePackage === "tax_certificate";
	const isConsent = activePackage === "informed_consent";
	const isPdn = activePackage === "pdn_consent";
	const isEgiszRefusal = activePackage === "egisz_refusal";
	const [isMoreOpen, setIsMoreOpen] = useState(false);
	const [menuAnchorRect, setMenuAnchorRect] = useState<{ bottom: number; right: number } | null>(null);
	const moreButtonRef = useRef<HTMLButtonElement | null>(null);
	const moreMenuRef = useRef<HTMLDivElement | null>(null);

	const hasMobileMoreActions = Boolean(
		onDownloadTxt || onSendMessenger || (isConsent && (onPrintBlank || onConfirmPaper)) || (isTax && (onDownloadXml || onDownloadNoMedopl)),
	);

	useEffect(() => {
		if (!isMoreOpen) return;
		const handlePointerDown = (event: MouseEvent) => {
			const target = event.target instanceof Node ? event.target : null;
			if (
				target &&
				!moreButtonRef.current?.contains(target) &&
				!moreMenuRef.current?.contains(target)
			) {
				setIsMoreOpen(false);
			}
		};
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setIsMoreOpen(false);
			}
		};
		document.addEventListener("mousedown", handlePointerDown);
		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("mousedown", handlePointerDown);
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [isMoreOpen]);

	const handleToggleMore = () => {
		if (!isMoreOpen && moreButtonRef.current) {
			const rect = moreButtonRef.current.getBoundingClientRect();
			setMenuAnchorRect({
				bottom: window.innerHeight - rect.top + 8,
				right: Math.max(12, window.innerWidth - rect.right),
			});
		}
		setIsMoreOpen((prev) => !prev);
	};

	const portalTarget = typeof document !== "undefined" ? document.body : null;

	return (
		<footer className="dente-docs-footer-bar" data-testid="documents-studio-footer">
			<div className="dente-docs-footer-secondary-actions flex items-center gap-2 sm:flex-wrap">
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
						Чистый бланк
					</DenteButton>
				)}

				{isTax && onDownloadXml && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						className="dente-docs-desktop-only-action max-md:hidden"
						data-testid="btn-download-fns-xml"
						onClick={onDownloadXml}
						leftIcon={<Download className="w-4 h-4" />}
						title="Скачать XML-файл справки для загрузки в личный кабинет ФНС"
					>
						Скачать XML для ФНС
					</DenteButton>
				)}

				{isTax && onDownloadNoMedopl && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						className="dente-docs-desktop-only-action max-md:hidden"
						data-testid="btn-download-fns-registry-xml"
						onClick={onDownloadNoMedopl}
						leftIcon={<Download className="w-4 h-4" />}
						title="Скачать электронный реестр справок для налоговой службы"
					>
						Реестр XML для ФНС
					</DenteButton>
				)}

				{isConsent && onPrintBlank && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						className="max-md:hidden"
						data-testid="btn-print-blank-consent"
						onClick={onPrintBlank}
						leftIcon={<FileText className="w-4 h-4 text-[var(--ink-muted)]" />}
						title="Распечатать чистый бланк согласия"
						aria-label="Печать чистого бланка А4"
					>
						Печать чистого бланка А4
					</DenteButton>
				)}

				{isConsent && onConfirmPaper && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						className="max-md:hidden"
						data-testid="btn-confirm-paper-signed"
						onClick={onConfirmPaper}
						leftIcon={<CheckCircle2 className="w-4 h-4 text-[var(--ink-muted)]" />}
						title="Подтвердить наличие физического бумажного оригинала с подписью"
					>
						Подпись на бумаге
					</DenteButton>
				)}

				{hasMobileMoreActions && (
					<DenteButton
						ref={moreButtonRef}
						type="button"
						variant="secondary"
						size="md"
						className="dente-docs-mobile-more-btn md:hidden max-md:min-h-[44px] max-md:h-11"
						data-testid="btn-docs-mobile-more"
						aria-haspopup="menu"
						aria-expanded={isMoreOpen}
						onClick={handleToggleMore}
						leftIcon={<ChevronUp className="w-4 h-4" />}
						title="Дополнительные действия"
					>
						Ещё
					</DenteButton>
				)}
			</div>

			{isMoreOpen &&
				menuAnchorRect &&
				portalTarget &&
				createPortal(
					<div
						ref={moreMenuRef}
						role="menu"
						data-testid="docs-mobile-more-menu"
						className="fixed z-[140] min-w-[210px] rounded-xl border border-[var(--line)] bg-[var(--paper-strong)] p-1.5 shadow-xl flex flex-col gap-1"
						style={{
							bottom: `${menuAnchorRect.bottom}px`,
							right: `${menuAnchorRect.right}px`,
						}}
					>
						{isConsent && onPrintBlank && (
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								role="menuitem"
								className="md:hidden w-full justify-start min-h-[44px]"
								leftIcon={<FileText className="w-4 h-4" />}
								onClick={() => {
									setIsMoreOpen(false);
									onPrintBlank();
								}}
							>
								Печать чистого бланка А4
							</DenteButton>
						)}
						{isConsent && onConfirmPaper && (
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								role="menuitem"
								className="md:hidden w-full justify-start min-h-[44px]"
								leftIcon={<CheckCircle2 className="w-4 h-4" />}
								onClick={() => {
									setIsMoreOpen(false);
									onConfirmPaper();
								}}
							>
								Подпись на бумаге
							</DenteButton>
						)}
						{onDownloadTxt && (
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								role="menuitem"
								className="w-full justify-start min-h-[44px]"
								leftIcon={<Download className="w-4 h-4" />}
								onClick={() => {
									setIsMoreOpen(false);
									onDownloadTxt();
								}}
							>
								Экспорт
							</DenteButton>
						)}
						{onSendMessenger && (
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								role="menuitem"
								className="w-full justify-start min-h-[44px]"
								leftIcon={<Send className="w-4 h-4" />}
								onClick={() => {
									setIsMoreOpen(false);
									onSendMessenger();
								}}
							>
								В мессенджер
							</DenteButton>
						)}
						{isTax && onDownloadXml && (
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								role="menuitem"
								className="w-full justify-start min-h-[44px]"
								leftIcon={<Download className="w-4 h-4" />}
								onClick={() => {
									setIsMoreOpen(false);
									onDownloadXml();
								}}
							>
								Скачать XML для ФНС
							</DenteButton>
						)}
						{isTax && onDownloadNoMedopl && (
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								role="menuitem"
								className="w-full justify-start min-h-[44px]"
								leftIcon={<Download className="w-4 h-4" />}
								onClick={() => {
									setIsMoreOpen(false);
									onDownloadNoMedopl();
								}}
							>
								Реестр XML для ФНС
							</DenteButton>
						)}
					</div>,
					portalTarget,
				)}

			<div className="dente-docs-footer-cta-container">
				{onCancel && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						className="dente-docs-cancel-btn max-md:hidden"
						onClick={onCancel}
						data-testid="btn-docs-cancel"
					>
						Отмена
					</DenteButton>
				)}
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
							: isPdn
								? "Распечатать отдельное согласие ПДн (А4)"
								: isEgiszRefusal
									? "Распечатать отказ от передачи в госреестр (А4)"
									: isConsent
										? "Подписать пакет согласий и распечатать"
										: hasSigned
											? "Распечатать подписанный пакет приёма"
											: "Распечатать пакет приёма и подписать"}
					</span>
					<span className="sm:hidden">
						{isTax
							? "Печать справки (А4)"
							: isPdn
								? "Печать согласия"
								: isEgiszRefusal
									? "Печать отказа"
									: isConsent
										? "Подписать пакет"
										: "Распечатать"}
					</span>
				</DenteButton>
			</div>
		</footer>
	);
};

DocumentsStudioFooter.displayName = "DocumentsStudioFooter";
