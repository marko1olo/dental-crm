/**
 * DENTE Dental CRM — Schedule Unified Single-Row Toolbar (SSOT)
 *
 * Consolidates navigation, doctor/chair filters, view modes, and primary CTA into
 * STRICTLY 1 COMPACT ROW (36-40px, sm:h-9) per Apple macOS & Linear standards.
 * Eliminates 27-button clutter landfill and direct prop-drilling by connecting to useScheduleStore.
 *
 * Architecture (Mandate 8b: Modular Orchestrator <= 300 lines):
 * - Island 1 (Left): DateNavigator (Date Stepper + "Сегодня" + Mini-Calendar)
 * - Island 2 (Center): ScheduleFilterChips (Wheel Scrollable Doctor & Chair Chips + Моё кресло + Автодозвон)
 * - Island 3 (Right): Exactly 1 Primary CTA ("+ Запись", #0d9488) + ScheduleViewModeSwitch + ScheduleOptionsMenu
 *
 * Invariants:
 * - Desktop height: sm:min-h-[36px] sm:h-9 sm:max-h-9
 * - Horizontal wheel scroll: e.currentTarget.scrollLeft += e.deltaY
 * - Tools & Chips: Автодозвон, Моё кресло
 * - Zero multi-row wrapping (flex-nowrap, overflow-hidden)
 * - Zero hardcoded hex colors, 100% design tokens (var(--paper), var(--ink), var(--line), var(--teal))
 */

import React, { useRef, useState, useEffect, useMemo, type ReactElement } from "react";
import { appointmentStatusSchema, shiftCalendarDay, todayDateKeyInTimeZone, type Appointment } from "@dental/shared";
import { CalendarOff, CalendarSearch, Clock, Plus } from "lucide-react";
import { DenteButton } from "../ui";
import { useScheduleStore } from "../../store/scheduleStore";
import { QuickAddChairModal } from "./QuickAddChairModal";
import { DEFAULT_CLINIC_CHAIRS } from "./toolbarModules/toolbarConstants";
import type { ScheduleFilterStripProps, ScheduleChair } from "./toolbarModules/toolbarTypes";

export { DEFAULT_CLINIC_CHAIRS } from "./toolbarModules/toolbarConstants";
export type { ScheduleFilterStripProps, ScheduleChair } from "./toolbarModules/toolbarTypes";

// Toolbar decomposed modules (Mandate 8b Sweet Spot)
import { DateNavigator } from "./toolbarModules/DateNavigator";
import { ScheduleFilterChips } from "./toolbarModules/ScheduleFilterChips";
import { ScheduleViewModeSwitch } from "./toolbarModules/ScheduleViewModeSwitch";
import { ScheduleOptionsMenu } from "./toolbarModules/ScheduleOptionsMenu";
import { useShallow } from "zustand/react/shallow";

export interface ScheduleUnifiedToolbarProps extends Partial<ScheduleFilterStripProps> {
	className?: string | undefined;
	onOpenRecallsHub?: (() => void) | undefined;
	recallsCount?: number | undefined;
}

export function ScheduleUnifiedToolbar(props: ScheduleUnifiedToolbarProps): ReactElement {
	// 1. Direct integration with useScheduleStore for SSOT state (eliminates prop-drilling)
	const store = useScheduleStore(useShallow((s) => s));

	const dateFilter = props.scheduleDateFilter !== undefined ? props.scheduleDateFilter : (store.scheduleDateFilter ?? "");
	const setDateFilter = props.setScheduleDateFilter ?? store.setScheduleDateFilter;
	const doctorFilterId = props.scheduleDoctorFilterId !== undefined ? props.scheduleDoctorFilterId : store.scheduleDoctorFilterId;
	const setDoctorFilterId = props.setScheduleDoctorFilterId ?? store.setScheduleDoctorFilterId;
	const chairFilterId = props.scheduleChairFilterId !== undefined ? props.scheduleChairFilterId : store.scheduleChairFilterId;
	const setChairFilterId = props.setScheduleChairFilterId ?? store.setScheduleChairFilterId;
	const statusFilter = props.scheduleStatusFilter !== undefined ? props.scheduleStatusFilter : store.scheduleStatusFilter;
	const setStatusFilter = props.setScheduleStatusFilter ?? store.setScheduleStatusFilter;

	// Dates & Timestamps
	const localNow = useMemo(() => new Date(), []);
	const localTodayIso = todayDateKeyInTimeZone(props.clinicTimezone);
	const todayIso = props.todayIso || localTodayIso;
	const currentDateIso = dateFilter || todayIso;
	const isToday = currentDateIso === todayIso;

	const formattedCurrentDate = useMemo(() => {
		const parts = currentDateIso.split("-");
		if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
			return `${parts[2]}.${parts[1]}.${parts[0]}`;
		}
		return currentDateIso;
	}, [currentDateIso]);

	// Stepper delta handler
	const handleStepDay = (delta: number) => {
		if (props.stepScheduleDay) {
			props.stepScheduleDay(delta);
			return;
		}
		setDateFilter(shiftCalendarDay(currentDateIso, delta));
	};

	// 2. Data items: Chairs & Doctors
	const activeChairs = (props.chairs || []).filter((c) => c?.active !== false);
	const displayChairs: readonly ScheduleChair[] = activeChairs.length > 0 ? activeChairs : DEFAULT_CLINIC_CHAIRS;
	const activeDoctors = useMemo(() => {
		return (props.staffMembers || []).filter(
			(m) => m?.active && (m?.role === "doctor" || m?.role === "owner")
		);
	}, [props.staffMembers]);

	const hasMultipleChairs = displayChairs.length > 1 && !props.isSoloDoctor;
	const hasMultipleDoctors = activeDoctors.length > 1 && !props.isSoloDoctor;

	// On-duty "Моё кресло" detection
	const myChair = useMemo(() => {
		if (displayChairs.length === 0) return null;
		if (props.currentDoctorId || doctorFilterId) {
			const effectiveDoc = props.currentDoctorId || doctorFilterId;
			if (props.chairDoctorAssignments) {
				const assignedChairId = Object.keys(props.chairDoctorAssignments).find(
					(cId) =>
						props.chairDoctorAssignments?.[cId]?.doctorId === effectiveDoc ||
						props.chairDoctorAssignments?.[cId]?.subShifts?.some((s) => s.doctorId === effectiveDoc)
				);
				if (assignedChairId) {
					return displayChairs.find((c) => c.id === assignedChairId) || null;
				}
			}
		}
		return displayChairs[0] || null;
	}, [displayChairs, props.chairDoctorAssignments, props.currentDoctorId, doctorFilterId]);

	const isMyChairActive = Boolean(myChair && chairFilterId === myChair.id);

	// 3. Dropdown Menu & Modals State
	const [isOptionsMenuOpen, setIsOptionsMenuOpen] = useState(false);
	const [isAddChairModalOpen, setIsAddChairModalOpen] = useState(false);
	const optionsMenuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const handleOutside = (e: MouseEvent) => {
			if (optionsMenuRef.current && e.target instanceof Node && !optionsMenuRef.current.contains(e.target)) {
				setIsOptionsMenuOpen(false);
			}
		};
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") setIsOptionsMenuOpen(false);
		};
		if (isOptionsMenuOpen) {
			document.addEventListener("mousedown", handleOutside);
			document.addEventListener("keydown", handleKeyDown);
		}
		return () => {
			document.removeEventListener("mousedown", handleOutside);
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [isOptionsMenuOpen]);

	const isAllActive =
		(!doctorFilterId &&
			!chairFilterId &&
			(!statusFilter || statusFilter === "all") &&
			(props.activeScheduleFilterCount === undefined || props.activeScheduleFilterCount === 0));

	const handleResetAll = () => {
		props.resetScheduleFilters?.();
		setDoctorFilterId(null);
		setChairFilterId(null);
		setStatusFilter("all");
	};

	const handleSelectMyChair = () => {
		if (props.onSelectMyChair) {
			props.onSelectMyChair();
		} else if (myChair) {
			if (chairFilterId === myChair.id) {
				setChairFilterId(null);
			} else {
				setChairFilterId(myChair.id);
				const effectiveDoc =
					props.currentDoctorId ||
					doctorFilterId ||
					(props.staffMembers?.find((m) => m?.active && (m?.role === "doctor" || m?.role === "owner"))?.id ?? null);
				if (effectiveDoc) {
					setDoctorFilterId(effectiveDoc);
				}
			}
		}
	};

	const handleOpenAddChair = () => {
		if (props.onOpenAddChair) {
			props.onOpenAddChair();
		} else {
			setIsAddChairModalOpen(true);
		}
	};

	return (
		<>
			<section
				className={`schedule-unified-toolbar schedule-filter-strip relative z-40 min-h-[44px] sm:min-h-[40px] h-auto max-h-none flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-3 py-1.5 border-b border-[var(--line)] bg-[var(--paper)] max-w-full overflow-visible shrink-0 select-none ${
					props.className || ""
				}`}
				aria-label="Панель инструментов расписания"
				data-testid="schedule-toolbar"
				role="toolbar"
			>
				{/* ══════ ОСТРОВ 1: НАВИГАЦИЯ И ДАТА ══════ */}
				<div className="order-1 shrink-0">
					<DateNavigator
						formattedCurrentDate={formattedCurrentDate}
						currentDateIso={currentDateIso}
						todayIso={todayIso}
						isToday={isToday}
						isWholeWeek={dateFilter === "week" || dateFilter === "all"}
						onStepDay={handleStepDay}
						onSetDate={setDateFilter}
						onSelectWholeWeek={props.onSelectWholeWeek}
					/>
				</div>

				{/* Спокойная текстовая сводка дня (на широких экранах >=2xl в 1-м ряду, на 1440px — не ломает 1-й ряд) */}
				{props.daySummaryText && (
					<div
						className="order-2 hidden 2xl:inline-flex items-center text-xs font-medium text-[var(--muted)] tabular-nums select-none px-1.5 truncate"
						data-testid="schedule-toolbar-day-summary"
					>
						{props.daySummaryText}
					</div>
				)}

				{/* ══════ ОСТРОВ 2: ПОЛОСА ЧИПОВ КРЕСЕЛ (СТРОКА 2, ЧИСТЫЕ ТАБЫ БЕЗ СУПА) ══════ */}
				{(!props.isSoloDoctor || props.activeFilterSummary) && (
					<ScheduleFilterChips
						isAllActive={isAllActive}
						onResetAll={handleResetAll}
						queueCounts={props.queueCounts}
						displayChairs={displayChairs}
						chairFilterId={chairFilterId}
						onSelectChair={(id) => setChairFilterId(id)}
						hasMultipleDoctors={hasMultipleDoctors}
						activeDoctors={activeDoctors}
						doctorFilterId={doctorFilterId}
						onSelectDoctor={(id) => setDoctorFilterId(id)}
						hasMultipleChairs={hasMultipleChairs}
						myChair={myChair}
						isMyChairActive={isMyChairActive}
						onSelectMyChair={handleSelectMyChair}
						onToggleConfirmations={props.onToggleConfirmations}
						onOpenAddChair={handleOpenAddChair}
						activeFilterSummary={props.activeFilterSummary}
						daySummaryText={props.daySummaryText}
					/>
				)}

				{/* ══════ ОСТРОВ 3: РЕЖИМ СЕТКИ, PRIMARY CTA И МЕНЮ «ОПЦИИ» (БЕЗ ВИСЯЩЕЙ |) ══════ */}
				<div className="schedule-toolbar-island-actions order-2 ml-auto flex items-center gap-1 shrink-0 bg-[var(--paper)] relative z-40">
					{/* Переключатель режимов: [ Лента | Сетка | Кресла ] */}
					<ScheduleViewModeSwitch
						viewMode={props.scheduleViewMode}
						onViewModeChange={props.setScheduleViewMode}
					/>

					{/* Primary CTA: на экране расписания ровно одна акцентная кнопка («+ Запись», bg-[var(--primary)] text-white) */}
					{props.onQuickBooking && (
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							onClick={props.onQuickBooking}
							leftIcon={<Plus size={14} className="shrink-0 stroke-[2.5] text-white" aria-hidden="true" />}
							className="schedule-toolbar-primary-quick-booking-btn dente-btn dente-btn-primary rounded-lg text-xs font-bold px-2.5"
							data-testid="schedule-toolbar-primary-quick-booking-btn"
							data-tour="schedule-booking"
							title="Новая запись на прием (+ Запись)"
							aria-label="Новая запись (N)"
						>
							Запись
						</DenteButton>
					)}

					{/* Вторичная кнопка: подбор свободных окон (W62) */}
					{props.onOpenDoctorFreeSlots && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={props.onOpenDoctorFreeSlots}
							leftIcon={<CalendarSearch className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							className="dente-btn rounded-lg text-xs font-medium px-2.5 hidden md:inline-flex"
							data-testid="schedule-toolbar-free-slots-btn"
							title="Найти ближайшее свободное окно"
							aria-label="Свободные окна"
						>
							<span className="hidden lg:inline whitespace-nowrap">Свободные окна</span>
							<span className="lg:hidden whitespace-nowrap">Окна</span>
						</DenteButton>
					)}

					{/* Вторичная кнопка: ожидающие даты / лист ожидания (W62 / H-34) */}
					{props.onOpenWaitlist && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={props.onOpenWaitlist}
							leftIcon={<Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							className="dente-btn rounded-lg text-xs font-medium px-2.5 hidden lg:inline-flex"
							data-testid="schedule-toolbar-waitlist-btn"
							title="Пациенты, ожидающие дату приёма (лист ожидания)"
							aria-label="Ожидают даты"
						>
							<span className="inline-flex items-center gap-1 whitespace-nowrap">
								<span>Ожидают даты</span>
								{(props.waitlistCount ?? 0) > 0 && (
									<span className="px-1.5 py-0.2 rounded-full text-[11px] font-semibold bg-[var(--primary-soft)] text-[var(--primary)] tabular-nums">
										{props.waitlistCount}
									</span>
								)}
							</span>
						</DenteButton>
					)}

					{/* Вторичная кнопка: технологический резерв времени */}
					{props.onOpenTimeReservation && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={props.onOpenTimeReservation}
							leftIcon={<CalendarOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							className="dente-btn rounded-lg text-xs font-medium px-2.5 hidden xl:inline-flex"
							data-testid="schedule-toolbar-time-reservation-btn"
							title="Резерв времени (Обед, Планёрка, Ремонт кресла)"
							aria-label="Резерв времени"
						>
							<span className="whitespace-nowrap">Резерв</span>
						</DenteButton>
					)}

					{/* Меню «... Ещё / Опции» (куда убраны все вторичные действия) */}
					<ScheduleOptionsMenu
						isOpen={isOptionsMenuOpen}
						onToggle={() => setIsOptionsMenuOpen((prev) => !prev)}
						onClose={() => setIsOptionsMenuOpen(false)}
						menuRef={optionsMenuRef}
						onQuickBooking={props.onQuickBooking}
						onSetDate={setDateFilter}
						localNow={localNow}
						timezone={props.clinicTimezone}
						onSelectWholeWeek={props.onSelectWholeWeek}
						statusFilter={statusFilter}
						onSetStatusFilter={(st: string) => {
							if (st === "all") {
								setStatusFilter("all");
								return;
							}
							const parsed = appointmentStatusSchema.safeParse(st);
							if (parsed.success) {
								setStatusFilter(parsed.data);
							}
						}}
						queueCounts={props.queueCounts}
						onOpenAddChair={handleOpenAddChair}
						onOpenWaitlist={props.onOpenWaitlist}
						waitlistCount={props.waitlistCount}
						onOpenPendingOnlineBookings={props.onOpenPendingOnlineBookings}
						pendingOnlineBookingsCount={props.pendingOnlineBookingsCount}
						onToggleShiftAnalytics={props.onToggleShiftAnalytics}
						onOpenCalendarSync={props.onOpenCalendarSync}
						onOpenDoctorFreeSlots={props.onOpenDoctorFreeSlots}
						onOpenPatientSearch={props.onOpenPatientSearch}
						onEmergencyCitoBooking={props.onEmergencyCitoBooking}
						onOpenTomorrowReminders={props.onOpenTomorrowReminders}
						onOpenRecallsHub={props.onOpenRecallsHub ?? props.onOpenPreventiveInspection}
						recallsCount={props.recallsCount ?? props.preventiveInspectionCount}
						onGridStepChange={props.onGridStepChange}
						gridStepMinutes={props.gridStepMinutes}
						onOpenTimeReservation={props.onOpenTimeReservation}
					/>
				</div>
			</section>

			{/* Модалка добавления кресла при необходимости */}
			{!props.onOpenAddChair && isAddChairModalOpen && (
				<QuickAddChairModal
					isOpen={isAddChairModalOpen}
					onClose={() => setIsAddChairModalOpen(false)}
					existingChairsCount={props.chairs?.length || displayChairs.length}
					{...(props.onAddChair ? { onAddChair: props.onAddChair } : {})}
				/>
			)}
		</>
	);
}

export default ScheduleUnifiedToolbar;
