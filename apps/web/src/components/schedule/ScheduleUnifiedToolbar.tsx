/**
 * DENTE Dental CRM — Schedule Unified Single-Row Toolbar (SSOT)
 *
 * Consolidates navigation, doctor/chair filters, view modes, and primary CTA into
 * STRICTLY 1 COMPACT ROW (36-40px, sm:h-9) per Apple macOS & Linear standards.
 * Eliminates 27-button clutter landfill and direct prop-drilling by connecting to useScheduleStore.
 *
 * Architecture (Mandate 8b: Modular Orchestrator <= 300 lines):
 * - Island 1 (Left): DateNavigator (Date Stepper + "Сегодня" + Mini-Calendar)
 * - Island 2 (Center): ScheduleFilterChips (Wheel Scrollable Doctor & Chair Chips + Моё кресло)
 * - Island 3 (Right): Exactly 1 Primary CTA ("+ Запись", #0d9488) + ScheduleViewModeSwitch + ScheduleOptionsMenu
 *
 * Invariants:
 * - Desktop height: sm:min-h-[36px] sm:h-9 sm:max-h-9
 * - Horizontal wheel scroll: e.currentTarget.scrollLeft += e.deltaY
 * - Tools & Chips: Моё кресло
 * - Zero multi-row wrapping (flex-nowrap, overflow-hidden)
 * - Zero hardcoded hex colors, 100% design tokens (var(--paper), var(--ink), var(--line), var(--teal))
 */

import React, { useRef, useState, useEffect, useMemo, useSyncExternalStore, type ReactElement } from "react";
import { appointmentStatusSchema, shiftCalendarDay, todayDateKeyInTimeZone, type Appointment } from "@dental/shared";
import { Plus } from "lucide-react";
import { DenteButton } from "../ui";
import { useScheduleStore } from "../../store/scheduleStore";
import { useUiSurfaceStore } from "../../store/uiSurfaceStore";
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
	const isTrainingTourActive = useSyncExternalStore(
		useUiSurfaceStore.subscribe,
		() => useUiSurfaceStore.getState().isTrainingTourActive,
		() => useUiSurfaceStore.getState().isTrainingTourActive,
	);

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
		if (isOptionsMenuOpen && typeof document !== "undefined") {
			document.addEventListener("mousedown", handleOutside);
			document.addEventListener("keydown", handleKeyDown);
		}
		return () => {
			if (typeof document !== "undefined") {
				document.removeEventListener("mousedown", handleOutside);
				document.removeEventListener("keydown", handleKeyDown);
			}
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

	const hideRedundantChairStrip =
		props.scheduleViewMode === "grid" &&
		displayChairs.length <= 3 &&
		!chairFilterId &&
		!doctorFilterId &&
		!hasMultipleDoctors &&
		!props.activeFilterSummary;

	const hideRedundantChairChips =
		props.scheduleViewMode === "grid" &&
		displayChairs.length <= 3 &&
		!chairFilterId;

	return (
		<>
			<section
				className={`schedule-unified-toolbar schedule-filter-strip relative z-40 min-h-[40px] sm:min-h-[38px] h-auto max-h-none flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 px-3 py-0.5 border-b border-[var(--line)] bg-[var(--paper)] max-w-full overflow-visible shrink-0 select-none ${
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

				{/* Спокойная текстовая сводка дня в 1-м ряду (когда полоса чипов кресел скрыта или >=2xl) */}
				{props.daySummaryText && (
					<div
						className={`order-2 ${hideRedundantChairStrip ? "hidden lg:inline-flex" : "hidden 2xl:inline-flex"} items-center text-xs font-medium text-[var(--muted)] tabular-nums select-none px-1.5 truncate`}
						data-testid="schedule-toolbar-day-summary"
					>
						{props.daySummaryText}
					</div>
				)}

				{/* ══════ ОСТРОВ 2: ПОЛОСА ЧИПОВ КРЕСЕЛ (только при >= 4 креслах, активных фильтрах или в Ленте — без дубля колонок сетки!) ══════ */}
				{!hideRedundantChairStrip && (!props.isSoloDoctor || props.activeFilterSummary) && (
					<ScheduleFilterChips
						isAllActive={isAllActive}
						onResetAll={handleResetAll}
						queueCounts={props.queueCounts}
						displayChairs={displayChairs}
						hideChairChips={hideRedundantChairChips}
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
						onOpenAddChair={handleOpenAddChair}
						activeFilterSummary={props.activeFilterSummary}
						daySummaryText={props.daySummaryText}
					/>
				)}

				{/* ══════ ОСТРОВ 3: РЕЖИМ СЕТКИ, МЕНЮ «ОПЦИИ» И КРАЙНИЙ ПРАВЫЙ PRIMARY CTA ══════ */}
				<div className="schedule-toolbar-island-actions order-2 xl:order-3 ml-auto flex items-center gap-1.5 shrink-0 bg-[var(--paper)] relative z-40">
					{/* Переключатель режимов: [ Лента | Сетка | Кресла ] */}
					<ScheduleViewModeSwitch
						viewMode={props.scheduleViewMode}
						onViewModeChange={props.setScheduleViewMode}
					/>

					{/* Меню «Опции» (вторичные режимы: Свободные окна, Ожидают даты, Резерв времени) */}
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
						onToggleConfirmations={props.onToggleConfirmations}
						showConfirmationsPanel={props.showConfirmationsPanel}
						onToggleFreedSlots={props.onToggleFreedSlots}
						showFreedSlotsPanel={props.showFreedSlotsPanel}
						onToggleClipboard={props.onToggleClipboard}
						showClipboardPanel={props.showClipboardPanel}
						onOpenRecallsHub={props.onOpenRecallsHub ?? props.onOpenPreventiveInspection}
						recallsCount={props.recallsCount ?? props.preventiveInspectionCount}
						onGridStepChange={props.onGridStepChange}
						gridStepMinutes={props.gridStepMinutes}
						onOpenTimeReservation={props.onOpenTimeReservation}
					/>

					{/* Primary CTA: крайний правый акцент тулбара («+ Запись», h-9 bg-[var(--primary)] text-[var(--primary-fg)]) */}
					{props.onQuickBooking && (
						<DenteButton
							type="button"
							variant={isTrainingTourActive ? "secondary" : "primary"}
							size="md"
							onClick={props.onQuickBooking}
							leftIcon={
								<Plus
									className={`w-4 h-4 shrink-0 ${isTrainingTourActive ? "text-[var(--primary-text)]" : "text-[var(--primary-fg)]"}`}
									aria-hidden="true"
								/>
							}
							className={
								isTrainingTourActive
									? "schedule-toolbar-primary-quick-booking-btn h-9 min-h-[36px] px-3.5 rounded-lg text-sm font-medium border border-[var(--primary)] text-[var(--primary-text)] ring-2 ring-[var(--primary)]/50"
									: "schedule-toolbar-primary-quick-booking-btn h-9 min-h-[36px] px-3.5 rounded-lg text-sm font-medium"
							}
							data-testid="schedule-toolbar-primary-quick-booking-btn"
							data-tour="schedule-booking"
							title="Новая запись на прием (+ Запись)"
							aria-label="Новая запись (N)"
						>
							Запись
						</DenteButton>
					)}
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
