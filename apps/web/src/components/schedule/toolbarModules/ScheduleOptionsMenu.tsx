import React from "react";
import { tomorrowDateKeyInTimeZone } from "@dental/shared";
import {
	MoreVertical,
	Plus,
	Calendar,
	Clock,
	RefreshCw,
	Search,
	AlertCircle,
	Bell,
	Lock,
	PhoneCall,
	CalendarPlus,
	ClipboardList,
} from "lucide-react";
import { DenteButton, DenteSegmented } from "../../ui";

export interface ScheduleOptionsMenuProps {
	isOpen: boolean;
	onToggle: () => void;
	onClose: () => void;
	menuRef: React.RefObject<HTMLDivElement | null>;
	onQuickBooking?: (() => void) | undefined;
	onSetDate: (date: string) => void;
	localNow: Date;
	timezone?: string | undefined;
	onSelectWholeWeek?: (() => void) | undefined;
	statusFilter?: string | null | undefined;
	onSetStatusFilter: (status: string) => void;
	queueCounts?: {
		all?: number;
		arrived?: number;
		inTreatment?: number;
		awaitingPayment?: number;
	} | undefined;
	onOpenAddChair: () => void;
	onOpenWaitlist?: (() => void) | undefined;
	waitlistCount?: number | undefined;
	onOpenPendingOnlineBookings?: (() => void) | undefined;
	pendingOnlineBookingsCount?: number | undefined;
	onToggleShiftAnalytics?: (() => void) | undefined;
	onOpenCalendarSync?: (() => void) | undefined;
	onOpenDoctorFreeSlots?: (() => void) | undefined;
	onOpenPatientSearch?: (() => void) | undefined;
	onEmergencyCitoBooking?: (() => void) | undefined;
	onOpenTomorrowReminders?: (() => void) | undefined;
	onToggleConfirmations?: (() => void) | undefined;
	showConfirmationsPanel?: boolean | undefined;
	onToggleFreedSlots?: (() => void) | undefined;
	showFreedSlotsPanel?: boolean | undefined;
	onToggleClipboard?: (() => void) | undefined;
	showClipboardPanel?: boolean | undefined;
	onOpenRecallsHub?: (() => void) | undefined;
	recallsCount?: number | undefined;
	onOpenPreventiveInspection?: (() => void) | undefined;
	preventiveInspectionCount?: number | undefined;
	onGridStepChange?: ((step: 15 | 30 | 60) => void) | undefined;
	gridStepMinutes?: number | undefined;
	onOpenTimeReservation?: (() => void) | undefined;
}

export function ScheduleOptionsMenu({
	isOpen,
	onToggle,
	onClose,
	menuRef,
	onQuickBooking,
	onSetDate,
	localNow,
	timezone,
	onSelectWholeWeek,
	statusFilter,
	onSetStatusFilter,
	queueCounts,
	onOpenAddChair,
	onOpenWaitlist,
	waitlistCount,
	onOpenPendingOnlineBookings,
	pendingOnlineBookingsCount,
	onToggleShiftAnalytics,
	onOpenCalendarSync,
	onOpenDoctorFreeSlots,
	onOpenPatientSearch,
	onEmergencyCitoBooking,
	onOpenTomorrowReminders,
	onToggleConfirmations,
	showConfirmationsPanel,
	onToggleFreedSlots,
	showFreedSlotsPanel,
	onToggleClipboard,
	showClipboardPanel,
	onOpenRecallsHub,
	recallsCount,
	onOpenPreventiveInspection,
	preventiveInspectionCount,
	onGridStepChange,
	gridStepMinutes,
	onOpenTimeReservation,
}: ScheduleOptionsMenuProps) {
	return (
		<div className="relative inline-flex items-center shrink-0" ref={menuRef}>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onToggle}
				leftIcon={<MoreVertical size={14} className="shrink-0" aria-hidden="true" />}
				className="schedule-toolbar-options-btn secondary-button bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-xs rounded-lg"
				title="Вид сетки и фильтры расписания"
				aria-label="Вид и фильтры расписания"
				aria-expanded={isOpen}
				data-testid="schedule-toolbar-options-btn"
			>
				<span className="hidden sm:inline-flex items-center gap-1.5 font-medium">
					<span>Вид и фильтры</span>
					{((waitlistCount ?? 0) + (pendingOnlineBookingsCount ?? 0)) > 0 && (
						<span className="px-1.5 py-0.5 rounded-full text-[11px] leading-none font-semibold bg-[var(--primary-soft)] text-[var(--primary-text,var(--primary))] tabular-nums">
							{(waitlistCount ?? 0) + (pendingOnlineBookingsCount ?? 0)}
						</span>
					)}
				</span>
			</DenteButton>

			<div
				className={`schedule-options-dropdown absolute right-0 top-full mt-1.5 z-50 flex flex-col gap-1 p-2 bg-[var(--paper)] border border-[var(--line)] rounded-xl shadow-2xl min-w-[248px] max-w-[320px] max-h-[80vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-100 text-xs ${
					isOpen ? "flex" : "hidden"
				}`}
				role="menu"
				aria-hidden={!isOpen}
			>
				{/* 1. Быстрая запись дубль в меню */}
				{onQuickBooking && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						fullWidth
						leftIcon={<Plus size={14} className="shrink-0" />}
						onClick={() => {
							onClose();
							onQuickBooking();
						}}
						className="justify-start font-bold text-[var(--primary-text)] bg-[var(--primary-soft)] hover:bg-[var(--primary)] hover:text-[var(--primary-fg)] border-transparent"
						role="menuitem"
						data-testid="schedule-options-quick-booking-btn"
						title="Новая запись на приём"
					>
						Быстрая запись
					</DenteButton>
				)}

				{/* 2. Быстрые даты */}
				<div className="pt-1 border-t border-[var(--line)] flex flex-col gap-0.5">
					<div className="text-[11px] font-bold text-[var(--muted)] px-2 py-0.5">Навигация по датам</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						rightIcon={<Calendar size={13} className="text-[var(--muted)]" />}
						onClick={() => {
							onClose();
							onSetDate(tomorrowDateKeyInTimeZone(timezone, localNow));
						}}
						className="justify-between text-[var(--ink)]"
					>
						Завтра
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						rightIcon={<Calendar size={13} className="text-[var(--muted)]" />}
						onClick={() => {
							onClose();
							onSelectWholeWeek?.();
						}}
						className="justify-between text-[var(--ink)]"
					>
						Вся неделя
					</DenteButton>
				</div>

				{/* 3. Статусы смены (тихая телеметрия) */}
				<div className="pt-1 border-t border-[var(--line)] flex flex-col gap-0.5">
					<div className="text-[11px] font-bold text-[var(--muted)] px-2 py-0.5">Очередь смены</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						data-testid="schedule-status-filter-arrived"
						onClick={() => {
							onClose();
							onSetStatusFilter(statusFilter === "arrived" ? "all" : "arrived");
						}}
						className="justify-between text-[var(--ink)]"
					>
						<span className="flex w-full items-center justify-between gap-2">
							<span>Ожидает приёма</span>
							{queueCounts?.arrived !== undefined && (
								<span data-testid="schedule-queue-count-arrived" className="text-[11px] font-bold text-[var(--muted)]">
									{queueCounts.arrived}
								</span>
							)}
						</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						data-testid="schedule-status-filter-in-treatment"
						onClick={() => {
							onClose();
							onSetStatusFilter(statusFilter === "in_treatment" ? "all" : "in_treatment");
						}}
						className="justify-between text-[var(--ink)]"
					>
						<span className="flex w-full items-center justify-between gap-2">
							<span>На приёме</span>
							{queueCounts?.inTreatment !== undefined && (
								<span data-testid="schedule-queue-count-in-treatment" className="text-[11px] font-bold text-[var(--muted)]">
									{queueCounts.inTreatment}
								</span>
							)}
						</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						data-testid="schedule-status-filter-completed"
						onClick={() => {
							onClose();
							onSetStatusFilter(statusFilter === "awaiting_payment" ? "all" : "awaiting_payment");
						}}
						className="justify-between text-[var(--ink)]"
					>
						<span className="flex w-full items-center justify-between gap-2">
							<span>Ожидает оплаты</span>
							{queueCounts?.awaitingPayment !== undefined && (
								<span data-testid="schedule-queue-count-completed" className="text-[11px] font-bold text-[var(--muted)]">
									{queueCounts.awaitingPayment}
								</span>
							)}
						</span>
					</DenteButton>
				</div>

				{/* 4. Вторичные инструменты и списки */}
				<div className="pt-1 border-t border-[var(--line)] flex flex-col gap-0.5">
					<div className="text-[11px] font-bold text-[var(--muted)] px-2 py-0.5">Инструменты и списки</div>

					<DenteButton
						type="button"
						variant="ghost"
						size="md"
						fullWidth
						onClick={() => {
							onClose();
							onOpenAddChair();
						}}
						className="justify-start text-[var(--ink)]"
						data-testid="schedule-options-add-chair-btn"
					>
						Добавить кресло
					</DenteButton>

					{(onOpenRecallsHub || onOpenPreventiveInspection) && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							leftIcon={<Clock size={13} className="text-[var(--muted)]" />}
							onClick={() => {
								onClose();
								(onOpenRecallsHub ?? onOpenPreventiveInspection)?.();
							}}
							className="justify-between text-[var(--ink)]"
							data-testid="schedule-options-recalls-hub-btn"
							title="Реколлы и плановые профосмотры пациентов"
						>
							<span className="flex w-full items-center justify-between gap-2">
								<span>Реколлы и профосмотры</span>
								{((recallsCount ?? preventiveInspectionCount) ?? 0) > 0 && (
									<span className="text-[11px] font-bold text-[var(--teal-text)]">
										{recallsCount ?? preventiveInspectionCount}
									</span>
								)}
							</span>
						</DenteButton>
					)}

					{onOpenWaitlist && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							leftIcon={<Clock size={13} className="text-[var(--muted)]" />}
							onClick={() => {
								onClose();
								onOpenWaitlist();
							}}
							className="justify-between text-[var(--ink)]"
							data-testid="schedule-options-waitlist-btn"
						>
							<span className="flex w-full items-center justify-between gap-2">
								<span>Ожидают даты</span>
								{(waitlistCount ?? 0) > 0 && (
									<span className="text-[11px] font-bold text-[var(--primary-text,var(--primary))] tabular-nums">{waitlistCount}</span>
								)}
							</span>
						</DenteButton>
					)}

					{onOpenPendingOnlineBookings && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							onClick={() => {
								onClose();
								onOpenPendingOnlineBookings();
							}}
							className="justify-between text-[var(--ink)]"
						>
							<span className="flex w-full items-center justify-between gap-2">
								<span>Онлайн-заявки</span>
								{(pendingOnlineBookingsCount ?? 0) > 0 && (
									<span className="text-[11px] font-bold text-[var(--teal-text)]">{pendingOnlineBookingsCount}</span>
								)}
							</span>
						</DenteButton>
					)}

					{onToggleShiftAnalytics && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							onClick={() => {
								onClose();
								onToggleShiftAnalytics();
							}}
							className="justify-start text-[var(--ink)]"
						>
							Аналитика смены
						</DenteButton>
					)}

					{onOpenCalendarSync && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							leftIcon={<RefreshCw size={13} className="text-[var(--muted)]" />}
							onClick={() => {
								onClose();
								onOpenCalendarSync();
							}}
							className="justify-start text-[var(--ink)]"
						>
							Синхронизация календаря
						</DenteButton>
					)}

					{onOpenDoctorFreeSlots && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							leftIcon={<Clock size={13} className="text-[var(--muted)]" />}
							onClick={() => {
								onClose();
								onOpenDoctorFreeSlots();
							}}
							className="justify-start text-[var(--ink)]"
							data-testid="schedule-options-free-slots-btn"
						>
							Свободные окна
						</DenteButton>
					)}

					{onOpenPatientSearch && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							leftIcon={<Search size={13} className="text-[var(--muted)]" />}
							onClick={() => {
								onClose();
								onOpenPatientSearch();
							}}
							className="justify-start text-[var(--ink)]"
							title="Пациент (Ctrl+K)"
						>
							Пациент (Ctrl+K)
						</DenteButton>
					)}

					{onEmergencyCitoBooking && (
						<DenteButton
							type="button"
							variant="destructive-ghost"
							size="sm"
							fullWidth
							leftIcon={<AlertCircle size={13} />}
							onClick={() => {
								onClose();
								onEmergencyCitoBooking();
							}}
							className="justify-start font-semibold"
							aria-label="Пациент с острой болью: быстрая запись дежурному врачу"
						>
							Острая боль (срочно)
						</DenteButton>
					)}

					{onOpenTimeReservation && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							leftIcon={<Lock size={13} className="text-[var(--muted)]" />}
							onClick={() => {
								onClose();
								onOpenTimeReservation();
							}}
							className="justify-start text-[var(--ink)]"
							data-testid="schedule-options-time-reservation-btn"
						>
							Резерв времени
						</DenteButton>
					)}

					{onOpenTomorrowReminders && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							leftIcon={<Bell size={13} className="text-[var(--muted)]" />}
							onClick={() => {
								onClose();
								onOpenTomorrowReminders();
							}}
							className="justify-start text-[var(--ink)]"
						>
							Напомнить на завтра
						</DenteButton>
					)}

					{onToggleConfirmations && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							leftIcon={<PhoneCall size={13} className="text-[var(--muted)]" aria-hidden="true" />}
							onClick={() => {
								onClose();
								onToggleConfirmations();
							}}
							className={`justify-start text-[var(--ink)] ${
								showConfirmationsPanel ? "bg-[var(--paper-soft)] font-semibold" : ""
							}`}
							role="menuitem"
							data-testid="schedule-options-confirmations-btn"
							title="Список пациентов для подтверждения записи"
						>
							Обзвон и подтверждения
						</DenteButton>
					)}

					{onToggleFreedSlots && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							leftIcon={<CalendarPlus size={13} className="text-[var(--muted)]" aria-hidden="true" />}
							onClick={() => {
								onClose();
								onToggleFreedSlots();
							}}
							className={`justify-start text-[var(--ink)] ${
								showFreedSlotsPanel ? "bg-[var(--paper-soft)] font-semibold" : ""
							}`}
							role="menuitem"
							data-testid="schedule-options-freed-slots-btn"
							title="Окна после отмены или неявки с подбором пациентов"
						>
							Освободившиеся окна
						</DenteButton>
					)}

					{onToggleClipboard && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							leftIcon={<ClipboardList size={13} className="text-[var(--muted)]" aria-hidden="true" />}
							onClick={() => {
								onClose();
								onToggleClipboard();
							}}
							className={`justify-start text-[var(--ink)] ${
								showClipboardPanel ? "bg-[var(--paper-soft)] font-semibold" : ""
							}`}
							role="menuitem"
							data-testid="schedule-options-clipboard-btn"
							title="Скопированные приёмы для вставки на другое время"
						>
							Буфер расписания
						</DenteButton>
					)}
				</div>

				{/* 5. Шаг сетки (15 / 30 / 60 мин) */}
				{onGridStepChange && (
					<div className="pt-1 border-t border-[var(--line)] space-y-1">
						<div className="text-[11px] font-bold text-[var(--muted)] px-2 py-0.5">Шаг сетки</div>
						<DenteSegmented<"15" | "30" | "60">
							size="sm"
							fullWidth
							ariaLabel="Шаг сетки"
							value={gridStepMinutes === 15 ? "15" : gridStepMinutes === 60 ? "60" : "30"}
							onChange={(val) => {
								const parsedStep = val === "15" ? 15 : val === "60" ? 60 : 30;
								onGridStepChange(parsedStep);
								onClose();
							}}
							options={[
								{ value: "15", label: "15 мин", testId: "btn-grid-step-15" },
								{ value: "30", label: "30 мин", testId: "btn-grid-step-30" },
								{ value: "60", label: "60 мин", testId: "btn-grid-step-60" },
							]}
						/>
					</div>
				)}
			</div>
		</div>
	);
}
