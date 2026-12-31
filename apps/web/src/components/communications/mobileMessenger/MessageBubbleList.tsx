import React from "react";
import { AlertCircle, Bot, Check, CheckCheck } from "lucide-react";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { DenteButton } from "../../ui";
import type { MobileChatMessageItem } from "./types";

export interface MessageBubbleListProps {
	chatMessages: MobileChatMessageItem[];
	isCurrentMobileIntercepted: boolean;
	onTakeover: () => void;
	messagesEndRef: React.RefObject<HTMLDivElement | null>;
}

export const MessageBubbleList: React.FC<MessageBubbleListProps> = ({
	chatMessages,
	isCurrentMobileIntercepted,
	onTakeover,
	messagesEndRef,
}) => {
	const resolvedClinicTz = useEffectiveClinicTimezone();

	return (
		<div className="mobile-chat-messages-area" data-testid="mobile-chat-messages-area">
			{/* Баннер перехвата диалога, если диалог ещё у бота */}
			{!isCurrentMobileIntercepted && (
				<div className="mx-3 mt-2 mb-1 rounded-xl bg-[var(--paper)]">
					<div
						className="p-2 rounded-xl bg-[var(--warning-soft)] border border-[var(--warning-line)] flex items-center justify-between gap-2 text-xs text-[var(--warning-ink)]"
						data-testid="mobile-chat-bot-banner"
					>
						<div className="flex items-center gap-1.5 min-w-0">
							<Bot size={15} className="text-[var(--warning-ink)] shrink-0" aria-hidden="true" />
							<span className="truncate">Диалог ведёт Telegram / VK бот</span>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onTakeover}
							className="shrink-0 bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line-strong)]"
							data-testid="btn-mobile-banner-takeover"
						>
							Перехватить
						</DenteButton>
					</div>
				</div>
			)}

			<div className="mobile-chat-date-separator">Сегодня</div>

			{chatMessages.map((msg) => {
				const isClinic = msg.direction === "outbound";
				const parsed = new Date(msg.timestamp);
				const timeStr = Number.isNaN(parsed.getTime())
					? "—"
					: formatInClinicTz(parsed, resolvedClinicTz, "HH:mm");

				return (
					<div
						key={msg.id}
						className={`flex flex-col ${isClinic ? "items-end" : "items-start"} max-w-full`}
					>
						<div
							className={`min-w-0 break-words max-w-[85%] px-4 py-2.5 rounded-2xl shadow-sm text-sm leading-relaxed ${
								isClinic
									? "bg-[var(--primary)] text-[var(--primary-fg)] rounded-tr-xs border border-[var(--teal-border)]"
									: "bg-[var(--paper-soft)] text-[var(--ink)] rounded-tl-xs border border-[var(--line)]"
							}`}
						>
							{/* Text */}
							<div className="whitespace-pre-wrap select-text">{msg.text}</div>

							{/* Time & Delivery Checkmarks */}
							<div
								className={`flex items-center justify-end gap-1 mt-1 text-[10px] font-mono ${
									isClinic ? "text-[var(--primary-fg)]" : "text-[var(--muted)]"
								}`}
							>
								<span>{timeStr}</span>
								{isClinic && (
									<span className="inline-flex items-center">
										{msg.status === "read" ? (
											<CheckCheck size={13} className="text-[var(--primary-fg)]" aria-label="Прочитано" />
										) : msg.status === "delivered" ? (
											<CheckCheck size={13} className="text-[var(--primary-fg)]" aria-label="Доставлено" />
										) : msg.status === "failed" ? (
											<AlertCircle size={13} className="text-[var(--primary-fg)]" aria-label="Ошибка отправки" />
										) : (
											<Check size={13} className="text-[var(--primary-fg)]" aria-label="Отправлено" />
										)}
									</span>
								)}
							</div>
						</div>
					</div>
				);
			})}
			<div ref={messagesEndRef} />
		</div>
	);
};
