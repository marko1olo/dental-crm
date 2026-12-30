/**
 * SurgeryPostOpMemoSection.tsx — Секция памятки пациенту после хирургического вмешательства (DENTE CRM).
 * WhatsApp, Telegram и копирование рекомендаций врача (Мандаты 8e, 8x).
 */

import React from "react";
import { Copy, MessageSquare, Printer, Send, Share2 } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteTextarea } from "../ui/DenteTextarea";

export interface SurgeryPostOpMemoSectionProps {
	readonly memoText: string;
	readonly toothFdi: number | null;
	readonly scenarioTitle: string;
	readonly onShareWhatsApp: () => void;
	readonly onShareTelegram: () => void;
	readonly onCopy: () => void;
	readonly onPrint?: () => void;
}

export const SurgeryPostOpMemoSection: React.FC<SurgeryPostOpMemoSectionProps> = ({
	memoText,
	toothFdi,
	scenarioTitle,
	onShareWhatsApp,
	onShareTelegram,
	onCopy,
	onPrint,
}) => {
	return (
		<div className="surgery-postop-memo-container min-h-0" data-testid="surgery-memo-content">
			<div className="surgery-postop-memo-header">
				<div className="flex items-center gap-2 min-w-0">
					<MessageSquare size={16} className="text-[var(--primary-text)] shrink-0" />
					<span className="text-xs font-bold text-[var(--ink)] truncate">
						Памятка пациенту ({toothFdi !== null && toothFdi > 0 ? `#${toothFdi} · ` : ""}{scenarioTitle}):
					</span>
				</div>
				<div className="surgery-postop-memo-actions">
					{onPrint && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onPrint}
							leftIcon={<Printer size={14} className="shrink-0" />}
							className="surgery-memo-action-btn"
							data-testid="btn-print-memo"
							title="Распечатать памятку пациенту"
						>
							Печать памятки
						</DenteButton>
					)}
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onShareWhatsApp}
						leftIcon={<Share2 size={14} />}
						className="surgery-memo-action-btn whatsapp"
						data-testid="btn-share-whatsapp-memo"
						title="Отправить памятку в WhatsApp"
					>
						WhatsApp
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onShareTelegram}
						leftIcon={<Send size={14} />}
						className="surgery-memo-action-btn telegram"
						data-testid="btn-share-telegram-memo"
						title="Отправить памятку в Telegram"
					>
						Telegram
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onCopy}
						leftIcon={<Copy size={14} />}
						className="surgery-memo-action-btn"
						data-testid="btn-copy-memo"
						title="Скопировать текст памятки"
					>
						Скопировать
					</DenteButton>
				</div>
			</div>
			<DenteTextarea
				readOnly
				value={memoText}
				className="surgery-postop-memo-text h-72 bg-[var(--paper)] font-mono text-xs sm:h-80"
				style={{ resize: "none" }}
				data-testid="surgery-memo-textarea"
			/>
		</div>
	);
};
