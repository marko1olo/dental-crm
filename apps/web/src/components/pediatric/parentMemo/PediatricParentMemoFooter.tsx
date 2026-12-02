import React from "react";
import { Copy, MessageCircle, Send, Printer } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

interface PediatricParentMemoFooterProps {
	readonly onCopy: () => void;
	readonly onWhatsApp: () => void;
	readonly onTelegram: () => void;
	readonly onPrint: () => void;
}

export const PediatricParentMemoFooter: React.FC<PediatricParentMemoFooterProps> = ({
	onCopy,
	onWhatsApp,
	onTelegram,
	onPrint,
}) => {
	return (
		<div className="mt-4 pt-3 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
			<DenteButton
				variant="secondary"
				size="md"
				onClick={onCopy}
				leftIcon={<Copy className="h-4 w-4 shrink-0" />}
				className="text-xs"
				data-testid="pediatric-memo-copy-btn"
			>
				Скопировать текст
			</DenteButton>

			<div className="flex flex-wrap items-center gap-2">
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onWhatsApp}
					leftIcon={<MessageCircle className="h-4 w-4 shrink-0" />}
					className="text-xs"
					data-testid="pediatric-memo-whatsapp-btn"
				>
					WhatsApp
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onTelegram}
					leftIcon={<Send className="h-4 w-4 shrink-0" />}
					className="text-xs"
					data-testid="pediatric-memo-telegram-btn"
				>
					Telegram
				</DenteButton>
				<DenteButton
					variant="primary"
					size="md"
					onClick={onPrint}
					leftIcon={<Printer className="h-4 w-4 shrink-0" />}
					className="px-4 text-xs"
					data-testid="pediatric-memo-print-btn"
				>
					Печать памятки
				</DenteButton>
			</div>
		</div>
	);
};
