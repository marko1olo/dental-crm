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
	nameHint,
	error,
	lastOk,
	channel,
	onChannelChange,
}: WhatsappStatusHeaderProps) {
	return (
		<>
			<div className="mb-3">
				<div className="flex items-center justify-between gap-2 flex-wrap">
					<h3 className="text-sm font-semibold text-[var(--ink)] tracking-wide flex items-center gap-1.5">
						<MessageSquare size={16} className="text-[var(--primary)]" />
						<span>
							Сообщение пациенту ({channel === "whatsapp" ? "WhatsApp" : channel === "max" ? "MAX" : "Telegram"})
						</span>
					</h3>
					<div className="flex items-center gap-2 flex-wrap">
						{/* Omnichannel Channel Selector (Apple HIG Segmented Control) */}
						<div
							className="inline-flex items-center p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] shadow-xs shrink-0"
							role="radiogroup"
							aria-label="Канал связи с пациентом"
						>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onChannelChange("whatsapp")}
								className={`max-sm:min-h-[44px] rounded-lg whitespace-nowrap ${
									channel === "whatsapp"
										? "bg-[var(--paper)] text-[var(--ink)] shadow-xs"
										: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
								}`}
								role="radio"
								aria-checked={channel === "whatsapp"}
								title="Отправить через WhatsApp"
								leftIcon={<MessageSquare className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>WA</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onChannelChange("telegram")}
								className={`max-sm:min-h-[44px] rounded-lg whitespace-nowrap ${
									channel === "telegram"
										? "bg-[var(--paper)] text-[var(--ink)] shadow-xs"
										: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
								}`}
								role="radio"
								aria-checked={channel === "telegram"}
								title="Отправить через Telegram"
								leftIcon={<Send className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>TG</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onChannelChange("max")}
								className={`max-sm:min-h-[44px] rounded-lg whitespace-nowrap ${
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

						{phoneHint && (
							<span className="text-xs font-mono font-medium text-[var(--success-ink)] bg-[var(--success-soft)] px-2.5 py-1 rounded-lg border border-[var(--success-line)] whitespace-nowrap shrink-0">
								{formatPhoneDisplay(phoneHint)}
							</span>
						)}
					</div>
				</div>
				<p className="text-xs text-[var(--muted)] mt-1 leading-relaxed">
					Быстрая отправка уведомления пациенту{nameHint ? ` (${nameHint})` : ""}: подставляются ФИО, лечащий врач и параметры записи.
				</p>
			</div>

			{error ? (
				<p
					className="mb-3 text-xs text-[var(--danger)] bg-[var(--danger-soft)] border border-[var(--danger-soft)] rounded-xl px-3 py-2"
					data-testid="patient-whatsapp-send-error"
					role="alert"
				>
					{error}
				</p>
			) : null}

			{lastOk ? (
				<p
					className="mb-3 text-xs text-[var(--success)] bg-[var(--success-soft)] border border-[var(--success-soft)] rounded-xl px-3 py-2"
					data-testid="patient-whatsapp-send-ok"
					role="status"
				>
					{lastOk}
				</p>
			) : null}
		</>
	);
}
