import React from "react";
import { Check, Copy, MessageCircle, Send } from "lucide-react";
import type { TomorrowReminderItem } from "../tomorrowRemindersEngine";

interface TomorrowReminderCardProps {
	reminder: TomorrowReminderItem;
	isSent: boolean;
	onCopy: (r: TomorrowReminderItem) => void;
	onSendWhatsApp: (r: TomorrowReminderItem) => void;
	onSendTelegram: (r: TomorrowReminderItem) => void;
	onSendSms: (r: TomorrowReminderItem) => void;
}

export function TomorrowReminderCard({
	reminder,
	isSent,
	onCopy,
	onSendWhatsApp,
	onSendTelegram,
	onSendSms,
}: TomorrowReminderCardProps) {
	return (
		<div className="p-3.5 rounded-2xl border border-[var(--line,#e2e8f0)] bg-[var(--paper,#ffffff)] hover:bg-[var(--paper-soft,#f8fafc)] transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-2">
					<span className="text-sm font-bold text-[var(--ink,#0f172a)] truncate">
						{reminder.patientName}
					</span>
					{reminder.preferredLocale && reminder.preferredLocale !== "ru-RU" && (
						<span
							className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)] shrink-0"
							title={`Язык напоминания пациента: ${reminder.preferredLocale}`}
						>
							{reminder.preferredLocale.split("-")[0]?.toUpperCase()}
						</span>
					)}
					{isSent && (
						<span className="px-2 py-0.5 rounded text-xs font-semibold bg-[var(--primary-soft)] text-[var(--primary)] flex items-center gap-1">
							<Check className="w-3 h-3" /> Отправлено
						</span>
					)}
				</div>
				<div className="text-xs text-[var(--muted)] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
					<span className="font-semibold text-[var(--primary)]">
						{reminder.timeRangeFormatted}
					</span>
					<span>•</span>
					<span>{reminder.doctorName}</span>
					{reminder.patientPhone && (
						<>
							<span>•</span>
							<span>{reminder.patientPhone}</span>
						</>
					)}
				</div>
				<p
					dir={reminder.preferredLocale === "ar-AE" ? "rtl" : undefined}
					className="text-xs text-[var(--ink,#0f172a)]/80 mt-1.5 bg-[var(--paper-soft,#f8fafc)] p-2 rounded-xl border border-[var(--line-subtle,#f1f5f9)] line-clamp-2 select-text"
				>
					{reminder.reminderText}
				</p>
			</div>

			<div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
				<button
					type="button"
					onClick={() => onCopy(reminder)}
					className="min-h-[36px] max-md:min-h-[44px] min-w-[36px] max-md:min-w-[44px] px-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-xs font-semibold text-[var(--ink)] flex items-center gap-1 cursor-pointer"
					title="Скопировать текст"
				>
					<Copy className="w-3.5 h-3.5 text-[var(--muted)]" />
					<span className="hidden sm:inline">Копия</span>
				</button>
				{reminder.availableChannels.includes("whatsapp") && (
					<button
						type="button"
						onClick={() => onSendWhatsApp(reminder)}
						className="min-h-[36px] max-md:min-h-[44px] px-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
					>
						<MessageCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
						<span>WhatsApp</span>
					</button>
				)}
				{reminder.availableChannels.includes("telegram") && (
					<button
						type="button"
						onClick={() => onSendTelegram(reminder)}
						className="min-h-[36px] max-md:min-h-[44px] px-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
					>
						<Send className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
						<span>Telegram</span>
					</button>
				)}
				{reminder.availableChannels.includes("sms") && (
					<button
						type="button"
						onClick={() => onSendSms(reminder)}
						className="min-h-[36px] max-md:min-h-[44px] px-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
					>
						<span>SMS</span>
					</button>
				)}
			</div>
		</div>
	);
}
