import React from "react";
import type { GeneratedDocument } from "@dental/shared";
import { FileSignature, MessageCircle, Printer, Share2 } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

interface MobileDocumentPreviewThumbBarProps {
	document: GeneratedDocument;
	isDraft: boolean;
	onVerifyAndIssue?: ((doc: GeneratedDocument) => void) | undefined;
	onPrint: (doc: GeneratedDocument) => void;
	onSendWhatsApp: () => void;
	onShare: () => void;
}

export function MobileDocumentPreviewThumbBar({
	document,
	isDraft,
	onVerifyAndIssue,
	onPrint,
	onSendWhatsApp,
	onShare,
}: MobileDocumentPreviewThumbBarProps) {
	const hasIssuePrimary = Boolean(isDraft && onVerifyAndIssue);

	return (
		<div className="p-4 border-t border-[var(--line-subtle)] bg-[var(--paper)] pb-[max(16px,env(safe-area-inset-bottom))] space-y-2">
			{hasIssuePrimary && onVerifyAndIssue && (
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					fullWidth
					onClick={() => onVerifyAndIssue(document)}
					leftIcon={<FileSignature className="w-4 h-4" />}
					data-testid="mobile-btn-verify-issue"
				>
					Проверить и выдать документ
				</DenteButton>
			)}

			<div className="grid grid-cols-3 gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="lg"
					fullWidth
					onClick={() => onPrint(document)}
					leftIcon={<Printer className="w-4 h-4" />}
					className="mobile-print-secondary-btn"
					data-testid="mobile-btn-print-doc"
					aria-label="Печать документа"
				>
					Печать
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="lg"
					fullWidth
					onClick={onSendWhatsApp}
					leftIcon={<MessageCircle className="w-4 h-4" />}
					className="mobile-whatsapp-secondary-btn"
					data-testid="mobile-btn-whatsapp-doc"
					aria-label="Отправить документ в WhatsApp"
				>
					WhatsApp
				</DenteButton>

				<DenteButton
					type="button"
					variant={hasIssuePrimary ? "secondary" : "primary"}
					size="lg"
					fullWidth
					onClick={onShare}
					leftIcon={<Share2 className="w-4 h-4" />}
					className="mobile-share-pdf-cta-btn"
					data-testid="mobile-btn-share-doc"
				>
					Поделиться PDF
				</DenteButton>
			</div>
		</div>
	);
}
