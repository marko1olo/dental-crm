/**
 * MarketingCampaignMessageCard.tsx — Message Content & Delivery Channel Parameters.
 * Clean, honest clinical card without fake chat simulation (Mandate 8ap, THE HAMMER).
 * Governed by Mandate 8b (<= 120 lines), Mandate 8e & 8am (Consistent Design System).
 */

import React, { useEffect, useRef, useState } from "react";
import { MessageSquare, Copy, Check, Info } from "lucide-react";
import type { MessageChannel } from "./marketingTypes";
import { showToast } from "../GlobalToast";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented } from "../ui/DenteSegmented";

export interface MarketingCampaignMessageCardProps {
	readonly selectedChannel: MessageChannel;
	readonly onSelectChannel: (channel: MessageChannel) => void;
	readonly compiledText: string;
	readonly channelRateLabel: string;
}

const CHANNEL_OPTIONS: readonly {
	readonly value: MessageChannel;
	readonly label: string;
	readonly testId: string;
}[] = [
	{ value: "sms", label: "SMS", testId: "channel-sms-btn" },
	{ value: "whatsapp", label: "WhatsApp", testId: "channel-whatsapp-btn" },
	{ value: "telegram", label: "Telegram", testId: "channel-telegram-btn" },
];

export const MarketingCampaignMessageCard: React.FC<MarketingCampaignMessageCardProps> = ({
	selectedChannel,
	onSelectChannel,
	compiledText,
	channelRateLabel,
}) => {
	const [isCopied, setIsCopied] = useState(false);
	const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (copyTimerRef.current !== null) {
				clearTimeout(copyTimerRef.current);
				copyTimerRef.current = null;
			}
		};
	}, []);

	const handleCopyText = () => {
		void copyToClinicClipboard(compiledText).then((ok) => {
			if (ok) {
				setIsCopied(true);
				showToast("Текст сообщения скопирован в буфер", "info");
				if (copyTimerRef.current !== null) {
					clearTimeout(copyTimerRef.current);
				}
				copyTimerRef.current = setTimeout(() => {
					setIsCopied(false);
					copyTimerRef.current = null;
				}, 1400);
			} else {
				setIsCopied(false);
				showToast("Не удалось скопировать текст сообщения", "error");
			}
		});
	};

	return (
		<div className="marketing-section" data-testid="marketing-preview-section">
			<div className="marketing-section-header">
				<div className="flex items-center gap-1.5">
					<MessageSquare size={16} className="text-[var(--primary-text)]" aria-hidden="true" />
					<h4 className="marketing-section-title">Текст и параметры сообщения</h4>
				</div>

				<DenteSegmented
					options={CHANNEL_OPTIONS}
					value={selectedChannel}
					onChange={onSelectChannel}
					size="sm"
					ariaLabel="Канал доставки сообщения"
				/>
			</div>

			<div className="marketing-message-box p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
				<div className="flex items-center justify-between gap-2 mb-2 pb-1.5 border-b border-[var(--line-subtle)] text-xs text-[var(--muted)]">
					<div className="flex items-center gap-1.5 font-medium text-[var(--ink)]">
						<Info size={13} className="text-[var(--primary-text)]" aria-hidden="true" />
						<span>{channelRateLabel}</span>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleCopyText}
						title="Скопировать текст сообщения"
						aria-label="Скопировать текст сообщения"
						leftIcon={isCopied ? <Check className="w-3.5 h-3.5 text-[var(--primary-text)]" /> : <Copy className="w-3.5 h-3.5" />}
					>
						{isCopied ? "Скопировано" : "Копировать"}
					</DenteButton>
				</div>

				<p className="marketing-message-body m-0 text-sm leading-relaxed text-[var(--ink)] font-normal whitespace-pre-wrap select-text">
					{compiledText}
				</p>
			</div>

			<div className="marketing-vars-strip mt-3 flex items-center gap-2 flex-wrap text-xs">
				<span className="marketing-vars-label text-[var(--muted)] font-medium">Переменные:</span>
				<div className="marketing-vars-chips flex items-center gap-1.5 flex-wrap">
					{["{Имя}", "{Клиника}", "{Скидка}", "{Промокод}", "{Срок}", "{Ссылка}"].map((v) => (
						<span key={v} className="marketing-var-chip px-2 py-0.5 rounded-md bg-[var(--paper-strong)] border border-[var(--line)] font-mono text-[11px] text-[var(--muted)]">
							{v}
						</span>
					))}
				</div>
			</div>
		</div>
	);
};
