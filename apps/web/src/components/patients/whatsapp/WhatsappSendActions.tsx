import { Send } from "lucide-react";
import React from "react";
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
	message,
	channel,
	onSend,
}: WhatsappSendActionsProps) {
	const channelLabel = channel === "whatsapp" ? "WhatsApp" : channel === "max" ? "MAX" : "Telegram";
	const charCount = message.trim().length;
	return (
		<div className="flex flex-wrap items-center justify-between gap-2">
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				data-testid="patient-whatsapp-send-submit"
				disabled={busy}
				onClick={onSend}
				className="max-md:min-h-[44px] md:min-h-[32px] rounded-xl shadow-sm"
				leftIcon={<Send className="w-3.5 h-3.5 shrink-0" />}
			>
				<span>{busy ? "Отправляю…" : `Отправить в ${channelLabel}`}</span>
			</DenteButton>

			{charCount > 0 ? (
				<span
					className="text-xs text-[var(--muted)] font-medium tabular-nums whitespace-nowrap"
					data-testid="patient-whatsapp-send-hint"
				>
					{charCount} симв.
				</span>
			) : null}
		</div>
	);
}
