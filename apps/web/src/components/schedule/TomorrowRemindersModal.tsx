import { MessageSquare } from "lucide-react";
import type { Dashboard } from "@dental/shared";
import React, { useEffect } from "react";
import { showToast } from "../GlobalToast";
import { dispatchBatchReminders } from "./tomorrowRemindersEngine";
import {
	TomorrowReminderCard,
	TomorrowRemindersBatchFooter,
	TomorrowRemindersFilterBar,
	TomorrowRemindersHeader,
	useTomorrowRemindersLogic,
} from "./tomorrowRemindersModules";

export * from "./tomorrowRemindersModules";

export interface TomorrowRemindersModalProps {
	dashboard: Dashboard;
	isOpen: boolean;
	onClose: () => void;
	targetDateIso?: string | undefined;
}

export function TomorrowRemindersModal({
	dashboard,
	isOpen,
	onClose,
	targetDateIso,
}: TomorrowRemindersModalProps) {
	const logic = useTomorrowRemindersLogic(dashboard, targetDateIso);

	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape" && isOpen) onClose();
		};
		if (isOpen) window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isOpen, onClose]);

	if (!isOpen) return null;

	const handleBatchDispatch = async () => {
		logic.setIsDispatching(true);
		logic.setDispatchProgress({ current: 0, total: logic.summary.dispatchableCount ?? 0 });
		try {
			const batchResult = await dispatchBatchReminders(
				logic.summary.reminders,
				{
					onProgress: (current, total) => logic.setDispatchProgress({ current, total }),
					allowQuietHoursOverride: logic.allowQuietHoursOverride,
					dateIso: logic.summary.targetDateIso,
					clinicTimeZone: dashboard?.clinicSettings?.profile?.timezone || "Europe/Moscow",
				},
			);
			const failedResults = batchResult.results.filter((r) => r.status === "error");
			if (failedResults.length > 0) {
				const firstErr = failedResults[0]?.error;
				showToast(
					firstErr || `Не удалось отправить ${failedResults.length} напоминаний`,
					"error",
				);
				return;
			}
			if (batchResult.dispatched === 0 && batchResult.skippedQuietHours > 0) {
				showToast(
					`Отложено из-за режима «Тихий час»: ${batchResult.skippedQuietHours}`,
					"info",
				);
				return;
			}
			showToast(`Отправлено ${batchResult.dispatched} напоминаний`, "success");
			onClose();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Ошибка пакетной отправки напоминаний";
			showToast(msg, "error");
		} finally {
			logic.setIsDispatching(false);
			logic.setDispatchProgress(null);
		}
	};

	return (
		<div
			className="tomorrow-reminders-backdrop dente-modal-backdrop fixed inset-0 z-[100] flex items-end md:items-center justify-center p-0 md:p-4 bg-black/50 backdrop-blur-[2px] animate-in fade-in duration-150"
			onClick={(e) => {
				if (e.target === e.currentTarget) onClose();
			}}
			role="presentation"
		>
			<div
				data-testid="tomorrow-reminders-modal"
				role="dialog"
				aria-modal="true"
				aria-label="Напоминания на завтра"
				className="tomorrow-reminders-modal w-full max-w-2xl rounded-t-[24px] md:rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xl overflow-hidden flex flex-col max-h-[90dvh] text-[var(--ink)] animate-in zoom-in-95 duration-150"
				onClick={(e) => e.stopPropagation()}
			>
				<div className="md:hidden flex justify-center pt-2.5 pb-1 shrink-0" aria-hidden="true">
					<div className="w-9 h-1.5 rounded-full bg-[var(--line-strong,var(--line))]" />
				</div>
				<TomorrowRemindersHeader
					summary={logic.summary}
					onCopyAll={logic.handleCopyAll}
					onClose={onClose}
				/>
				<TomorrowRemindersFilterBar
					searchQuery={logic.searchQuery}
					setSearchQuery={logic.setSearchQuery}
					selectedChannel={logic.selectedChannelFilter}
					setSelectedChannel={logic.setSelectedChannelFilter}
				/>
				<div className="p-4 sm:p-6 overflow-y-auto space-y-2.5 flex-1">
					{logic.filteredReminders.length === 0 ? (
						<div className="py-12 flex flex-col items-center text-center gap-2.5 text-sm text-[var(--ink-muted)]">
							<MessageSquare className="w-10 h-10 text-[var(--ink-muted)]" strokeWidth={1.5} aria-hidden="true" />
							<span className="font-medium text-[var(--ink)]">
								{logic.summary.reminders.length === 0 && !logic.searchQuery.trim()
									? "На завтра записей для напоминаний нет"
									: "Нет записей, соответствующих критериям поиска"}
							</span>
							<span className="text-xs text-[var(--ink-muted)] max-w-xs">
								{logic.summary.reminders.length === 0 && !logic.searchQuery.trim()
									? "Когда появятся записи на завтра, здесь отобразится список для отправки."
									: "Попробуйте изменить строку поиска или фильтр каналов."}
							</span>
						</div>
					) : (
						logic.filteredReminders.map((reminder) => (
							<TomorrowReminderCard
								key={reminder.appointmentId}
								reminder={reminder}
								isSent={logic.sentAppointmentIds.has(reminder.appointmentId)}
								onCopy={logic.handleCopySingle}
								onSendWhatsApp={logic.handleSendWhatsApp}
								onSendTelegram={logic.handleSendTelegram}
								onSendSms={logic.handleSendSms}
							/>
						))
					)}
				</div>
				<TomorrowRemindersBatchFooter
					summary={logic.summary}
					isDispatching={logic.isDispatching}
					dispatchProgress={logic.dispatchProgress}
					allowQuietHoursOverride={logic.allowQuietHoursOverride}
					setAllowQuietHoursOverride={logic.setAllowQuietHoursOverride}
					onBatchDispatch={handleBatchDispatch}
					onClose={onClose}
				/>
			</div>
		</div>
	);
}
