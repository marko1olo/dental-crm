import { ExternalLink, MessageSquare, Phone, Send } from "lucide-react";
import React from "react";
import { sanitizeTelHref } from "@dental/shared";
import type { PatientChatChannel } from "./types";
import { DenteButton } from "../../ui";

interface WhatsappSendActionsProps {
	readonly busy: boolean;
	readonly cleanPhone: string;
	readonly phoneHint: string;
	readonly message: string;
	readonly channel: PatientChatChannel;
	readonly onSend: () => void;
	readonly onOpenWebWhatsApp: () => void;
}

export function WhatsappSendActions({
	busy,
	cleanPhone,
	phoneHint,
	message,
	channel,
	onSend,
	onOpenWebWhatsApp,
}: WhatsappSendActionsProps) {
	const channelLabel = channel === "whatsapp" ? "WhatsApp" : channel === "max" ? "MAX" : "Telegram";
	const telHref = cleanPhone ? sanitizeTelHref(`+${cleanPhone}`) : null;
	return (
		<div className="flex flex-wrap items-center justify-between gap-1.5">
			<div className="flex items-center gap-1.5 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="patient-whatsapp-send-submit"
					disabled={busy}
					onClick={onSend}
					className="max-md:min-h-[44px] rounded-xl shadow-sm"
					leftIcon={<Send className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>{busy ? "Отправляю…" : `Отправить в ${channelLabel}`}</span>
				</DenteButton>

				{cleanPhone ? (
					<div className="flex items-center gap-1.5 flex-wrap">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onOpenWebWhatsApp}
							className="max-md:min-h-[44px] rounded-xl"
							title="Открыть в веб-версии WhatsApp"
							leftIcon={<MessageSquare className="w-3.5 h-3.5 shrink-0" />}
							rightIcon={<ExternalLink className="w-3 h-3 shrink-0 opacity-60" />}
						>
							<span>wa.me</span>
						</DenteButton>

						<a
							href={`https://t.me/+${cleanPhone}`}
							target="_blank"
							rel="noreferrer"
							className="min-h-[44px] md:min-h-[32px] px-3 py-2 text-xs font-medium rounded-xl bg-[var(--paper)] hover:bg-[var(--paper-soft)] active:scale-95 text-[var(--ink)] border border-[var(--line)] inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
							title="Написать пациенту в Telegram"
						>
							<span>Telegram</span>
							<ExternalLink size={11} className="opacity-60" />
						</a>

						<a
							href={`sms:+${cleanPhone}?body=${encodeURIComponent(message.trim() || "")}`}
							className="min-h-[44px] md:min-h-[32px] px-3 py-2 text-xs font-medium rounded-xl bg-[var(--paper)] hover:bg-[var(--paper-soft)] active:scale-95 text-[var(--ink)] border border-[var(--line)] inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
							title="Отправить SMS"
						>
							<span>SMS</span>
						</a>

						{telHref ? (
							<a
								href={telHref}
								className="min-h-[44px] md:min-h-[32px] px-3 py-2 text-xs font-medium rounded-xl bg-[var(--paper)] hover:bg-[var(--paper-soft)] active:scale-95 text-[var(--ink)] border border-[var(--line)] inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
								title={`Позвонить на ${phoneHint}`}
							>
								<Phone size={14} />
								<span>Звонок</span>
							</a>
						) : null}
					</div>
				) : null}
			</div>

			<span
				className="text-xs text-[var(--muted)] font-medium"
				data-testid="patient-whatsapp-send-hint"
			>
				{message.trim().length > 0
					? `${message.trim().length} симв.`
					: "Выберите шаблон или введите текст"}
			</span>
		</div>
	);
}
