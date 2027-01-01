import { Copy, MessageSquare } from "lucide-react";
import type { Dashboard } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import React from "react";
import { showToast } from "../GlobalToast";
import { DenteButton, ResponsiveModalSurface } from "../ui";
import { dispatchBatchReminders } from "./tomorrowRemindersEngine";
import {
	TomorrowReminderCard,
	TomorrowRemindersBatchFooter,
	TomorrowRemindersFilterBar,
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
					clinicTimeZone:
						dashboard?.clinicSettings?.profile?.timezone || DEFAULT_CLINIC_TIMEZONE,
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

	const dateSuffix =
		logic.summary.targetDateLabel || logic.summary.targetDateFormatted
			? ` (${logic.summary.targetDateLabel || logic.summary.targetDateFormatted})`
			: "";

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={`Напоминания на завтра${dateSuffix}`}
			mobileTitle="Напоминания на завтра"
			subtitle="Отправка через WhatsApp, Telegram, SMS или буфер обмена"
			size="lg"
			mobilePresentation="bottom-sheet"
			testId="tomorrow-reminders-modal"
			headerActions={
				<div className="flex items-center gap-2">
					<span className="h-6 px-2.5 rounded-full text-xs font-semibold bg-[var(--primary-soft)] text-[var(--primary-text)] border border-[var(--primary)]/25 whitespace-nowrap shrink-0 inline-flex items-center">
						{logic.summary.totalAppointmentsCount} записей
					</span>
					{logic.summary.totalAppointmentsCount > 0 && (
						<div className="hidden sm:block">
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={logic.handleCopyAll}
								title="Скопировать все напоминания"
								leftIcon={<Copy />}
							>
								Копировать все
							</DenteButton>
						</div>
					)}
				</div>
			}
			footer={
				<TomorrowRemindersBatchFooter
					summary={logic.summary}
					isDispatching={logic.isDispatching}
					dispatchProgress={logic.dispatchProgress}
					allowQuietHoursOverride={logic.allowQuietHoursOverride}
					setAllowQuietHoursOverride={logic.setAllowQuietHoursOverride}
					onBatchDispatch={handleBatchDispatch}
					onClose={onClose}
				/>
			}
		>
			<div className="-m-4 sm:-m-5 flex flex-col">
				<TomorrowRemindersFilterBar
					searchQuery={logic.searchQuery}
					setSearchQuery={logic.setSearchQuery}
					selectedChannel={logic.selectedChannelFilter}
					setSelectedChannel={logic.setSelectedChannelFilter}
				/>
				<div className="p-4 sm:p-5 space-y-2.5">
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
			</div>
		</ResponsiveModalSurface>
	);
}
