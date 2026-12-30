import React from "react";
import { Copy, MessageSquare, X } from "lucide-react";
import { DenteButton } from "../../ui";
import type { TomorrowRemindersSummary } from "../tomorrowRemindersEngine";

interface TomorrowRemindersHeaderProps {
	summary: TomorrowRemindersSummary;
	onCopyAll: () => void;
	onClose: () => void;
}

export function TomorrowRemindersHeader({
	summary,
	onCopyAll,
	onClose,
}: TomorrowRemindersHeaderProps) {
	return (
		<div className="p-4 sm:p-5 border-b border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2.5 shrink-0">
			<div className="flex items-center gap-3 min-w-[200px] flex-1 order-1">
				<div className="w-10 h-10 rounded-2xl bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center border border-[var(--primary)]/20 shrink-0">
					<MessageSquare className="w-5 h-5" aria-hidden="true" />
				</div>
				<div className="min-w-0 flex-1">
					<div className="flex flex-wrap items-center gap-2">
						<h2 className="text-base sm:text-lg font-semibold text-[var(--ink)] leading-tight">
							Напоминания на завтра
							{summary.targetDateLabel || summary.targetDateFormatted
								? ` (${summary.targetDateLabel || summary.targetDateFormatted})`
								: ""}
						</h2>
						<span className="h-6 px-2.5 rounded-full text-xs font-semibold bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--primary)]/25 whitespace-nowrap shrink-0 inline-flex items-center">
							{summary.totalAppointmentsCount} записей
						</span>
					</div>
					<p className="text-xs text-[var(--ink-muted)] mt-0.5">
						Быстрая отправка через WhatsApp, Telegram, SMS или буфер обмена
					</p>
				</div>
			</div>

			<div className="flex items-center gap-2 shrink-0 order-2 sm:order-3">
				{summary.totalAppointmentsCount > 0 && (
					<div className="hidden sm:block">
						<DenteButton
							variant="secondary"
							size="md"
							onClick={onCopyAll}
							title="Скопировать все напоминания"
							leftIcon={<Copy />}
						>
							Копировать все
						</DenteButton>
					</div>
				)}
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onClose}
					aria-label="Закрыть окно"
					leftIcon={<X />}
				/>
			</div>
		</div>
	);
}
