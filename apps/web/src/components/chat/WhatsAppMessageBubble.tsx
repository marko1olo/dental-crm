import { AlertCircle, Check, CheckCheck } from "lucide-react";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../store/appStore";
import type { ChatMessage } from "./WhatsAppChatPanel";

export interface WhatsAppMessageBubbleProps {
	msg: ChatMessage;
	clinicTimezone?: string | null | undefined;
}

/**
 * Message bubble with upgraded typography, responsive layout for 390px mobile viewports (min-w-0 break-words),
 * and status indicators (sent, delivered, read, failed).
 */
export function WhatsAppMessageBubble({ msg, clinicTimezone: propClinicTimezone }: WhatsAppMessageBubbleProps) {
	const storeClinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const tz = resolveClinicTimeZone(propClinicTimezone ?? storeClinicTimezone);
	const isClinic = msg.sender === "clinic";
	const parsed = new Date(msg.timestamp);
	const timeStr = Number.isNaN(parsed.getTime()) ? "—" : formatInClinicTz(parsed, tz, "HH:mm");

	return (
		<div
			key={msg.id}
			className={`flex flex-col ${isClinic ? "items-end" : "items-start"} max-w-full`}
		>
			{/* Bubble Container: min-w-0 break-words to protect 390px mobile viewports */}
			<div
				className={`min-w-0 break-words max-w-[85%] sm:max-w-[75%] px-4 py-2.5 rounded-2xl shadow-sm text-xs sm:text-sm font-normal leading-relaxed ${
					isClinic
						? "bg-[var(--primary)] text-white rounded-tr-sm border border-[var(--primary-strong,var(--primary))]"
						: "bg-[var(--paper-soft)] text-[var(--ink)] rounded-tl-sm border border-[var(--line)]"
				}`}
			>
				{/* Sender name on incoming message */}
				{!isClinic && msg.senderName && (
					<div className="font-bold text-[11px] text-[var(--primary-text)] mb-1">
						{msg.senderName}
					</div>
				)}

				{/* Message Body Text */}
				<div className="whitespace-pre-wrap select-text">{msg.text}</div>

				{/* Timestamp & Status Icon */}
				<div
					className={`flex items-center justify-end gap-1 mt-1 text-[10px] font-mono ${
						isClinic ? "text-[var(--primary-fg)]/85" : "text-[var(--muted)]"
					}`}
				>
					<span>{timeStr}</span>
					{isClinic && (
						<span
							className="inline-flex items-center"
							title={
								msg.status === "read"
									? "Прочитано"
									: msg.status === "delivered"
										? "Доставлено"
										: msg.status === "failed"
											? "Ошибка доставки"
											: "Отправлено"
							}
						>
							{msg.status === "read" ? (
								<CheckCheck size={13} className="text-[var(--primary-fg)]" />
							) : msg.status === "delivered" ? (
								<CheckCheck size={13} className="opacity-70" />
							) : msg.status === "failed" ? (
								<AlertCircle size={13} className="text-[var(--danger,#ef4444)]" />
							) : (
								<Check size={13} className="opacity-70" />
							)}
						</span>
					)}
				</div>
			</div>
		</div>
	);
}
