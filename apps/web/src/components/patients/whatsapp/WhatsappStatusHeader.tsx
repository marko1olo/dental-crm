import { Bot, MessageSquare, Send } from "lucide-react";
import React from "react";
import type { PatientChatChannel } from "./types";
import { formatPhoneDisplay } from "../patientCatalogData";
import { DenteButton } from "../../ui";

interface WhatsappStatusHeaderProps {
	readonly phoneHint: string;
	readonly nameHint: string;
	readonly error: string | null;
	readonly lastOk: string | null;
	readonly channel: PatientChatChannel;
	readonly onChannelChange: (c: PatientChatChannel) => void;
}

export function WhatsappStatusHeader({
	phoneHint,
	error,
	lastOk,
	channel,
	onChannelChange,
}: WhatsappStatusHeaderProps) {
	return (
		<>
			<div className="mb-2 pb-1.5 border-b border-[var(--line-subtle)]">
				<div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
					<h3 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-1.5 min-w-0 m-0">
						<MessageSquare size={15} className="text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<span className="whitespace-nowrap">Сообщение пациенту</span>
					</h3>
					<div className="flex flex-wrap items-center gap-2 min-w-0">
						{/* Omnichannel Channel Selector (Apple HIG Segmented Control) */}
						<div
							className="inline-flex flex-wrap items-center p-0.5 rounded-lg bg-[var(--paper-soft)] shrink-0"
							role="radiogroup"
							aria-label="Канал связи с пациентом"
						>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onChannelChange("whatsapp")}
								className={`max-sm:min-h-[44px] h-7 px-2 rounded-md whitespace-nowrap text-xs ${
									channel === "whatsapp"
										? "bg-[var(--paper)] text-[var(--ink)] shadow-xs"
										: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
								}`}
								role="radio"
								aria-checked={channel === "whatsapp"}
								title="Отправить через WhatsApp"
								leftIcon={<MessageSquare className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>WhatsApp</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onChannelChange("telegram")}
								className={`max-sm:min-h-[44px] h-7 px-2 rounded-md whitespace-nowrap text-xs ${
									channel === "telegram"
										? "bg-[var(--paper)] text-[var(--ink)] shadow-xs"
										: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
								}`}
								role="radio"
								aria-checked={channel === "telegram"}
								title="Отправить через Telegram"
								leftIcon={<Send className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>Telegram</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onChannelChange("max")}
								className={`max-sm:min-h-[44px] h-7 px-2 rounded-md whitespace-nowrap text-xs ${
									channel === "max"
										? "bg-[var(--paper)] text-[var(--ink)] shadow-xs"
										: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
								}`}
								role="radio"
								aria-checked={channel === "max"}
								title="Отправить через MAX (VK Max)"
								leftIcon={<Bot className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>MAX</span>
							</DenteButton>
						</div>
					</div>
				</div>
				{phoneHint && (
					<div className="mt-1 flex items-center gap-2 text-xs text-[var(--muted)]">
						<span className="font-sans tabular-nums">{formatPhoneDisplay(phoneHint)}</span>
					</div>
				)}
			</div>

			{error ? (
				<p
					className="mb-3 text-xs text-[var(--danger-ink)] bg-[var(--danger-soft)] border border-[var(--danger-line)] rounded-xl px-3 py-2"
					data-testid="patient-whatsapp-send-error"
					role="alert"
				>
					{error}
				</p>
			) : null}

			{lastOk ? (
				<p
					className="mb-3 text-xs text-[var(--success-ink)] bg-[var(--success-soft)] border border-[var(--success-line)] rounded-xl px-3 py-2"
					data-testid="patient-whatsapp-send-ok"
					role="status"
				>
					{lastOk}
				</p>
			) : null}
		</>
	);
}
