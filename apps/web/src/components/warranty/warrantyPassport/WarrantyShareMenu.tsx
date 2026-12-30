/**
 * ============================================================================
 * WARRANTY PASSPORT STUDIO — LAYER 2: SHARE & MESSENGER POPOVER
 * Кнопка и поповер отправки гарантийной памятки в WhatsApp / Telegram
 * ============================================================================
 */

import { Check, Copy, MessageSquare, Send, Share2 } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../ui";

export interface WarrantyShareMenuProps {
	isOpen: boolean;
	phone?: string | null | undefined;
	copiedMemo: boolean;
	copiedLink: boolean;
	onToggle: () => void;
	onShareWhatsApp: () => void;
	onShareTelegram: () => void;
	onCopyMemo: () => void;
	onCopyLink: () => void;
}

export const WarrantyShareMenu: React.FC<WarrantyShareMenuProps> = ({
	isOpen,
	phone,
	copiedMemo,
	copiedLink,
	onToggle,
	onShareWhatsApp,
	onShareTelegram,
	onCopyMemo,
	onCopyLink,
}) => {
	return (
		<div className="warranty-share-dropdown-wrap shrink-0 max-md:w-full">
			<DenteButton
				variant="secondary"
				size="sm"
				className="max-md:w-full max-md:px-2 max-md:gap-1"
				onClick={onToggle}
				title="Отправить памятку пациенту в WhatsApp или Telegram"
				leftIcon={<MessageSquare className="w-3.5 h-3.5" strokeWidth={1.75} />}
			>
				<span className="md:hidden">Памятка</span>
				<span className="hidden md:inline">Памятка в мессенджер</span>
			</DenteButton>
			{isOpen && (
				<div className="warranty-share-popover">
					<DenteButton
						variant="ghost"
						size="md"
						className="!w-full !justify-start !h-auto !py-2 !px-2.5 text-left"
						onClick={onShareWhatsApp}
						leftIcon={<Send className="w-3.5 h-3.5 text-[var(--primary-text)]" strokeWidth={1.75} />}
					>
						<div className="min-w-0 text-left">
							<div className="text-xs font-semibold text-[var(--ink)]">Отправить в WhatsApp</div>
							<div className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
								{phone || "Без номера (выбор чата)"}
							</div>
						</div>
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="md"
						className="!w-full !justify-start !h-auto !py-2 !px-2.5 text-left"
						onClick={onShareTelegram}
						leftIcon={<Share2 className="w-3.5 h-3.5 text-[var(--primary-text)]" strokeWidth={1.75} />}
					>
						<div className="min-w-0 text-left">
							<div className="text-xs font-semibold text-[var(--ink)]">Поделиться в Telegram</div>
							<div className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
								В личный чат пациента
							</div>
						</div>
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="md"
						className="!w-full !justify-start !h-auto !py-2 !px-2.5 text-left"
						onClick={onCopyMemo}
						leftIcon={
							copiedMemo ? (
								<Check className="w-3.5 h-3.5 text-[var(--ok-fg)]" strokeWidth={1.75} />
							) : (
								<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
							)
						}
					>
						<div className="min-w-0 text-left">
							<div className="text-xs font-semibold text-[var(--ink)]">
								{copiedMemo ? "Текст скопирован" : "Скопировать памятку"}
							</div>
							<div className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
								Для любого мессенджера
							</div>
						</div>
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="md"
						className="!w-full !justify-start !h-auto !py-2 !px-2.5 text-left"
						onClick={onCopyLink}
						leftIcon={
							copiedLink ? (
								<Check className="w-3.5 h-3.5 text-[var(--ok-fg)]" strokeWidth={1.75} />
							) : (
								<Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
							)
						}
					>
						<div className="min-w-0 text-left">
							<div className="text-xs font-semibold text-[var(--ink)]">
								{copiedLink ? "Ссылка скопирована" : "Скопировать онлайн-ссылку"}
							</div>
							<div className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
								Портал проверки гарантии
							</div>
						</div>
					</DenteButton>
				</div>
			)}
		</div>
	);
};
