import type { Appointment } from "@dental/shared";
import React, { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useScheduleStore } from "../../../store/scheduleStore";
import { useWorkspaceProfileStore } from "../../../hooks/useWorkspaceProfile";
import { useClinicCapabilities } from "../../../hooks/useClinicCapabilities";
import { ResponsiveModalSurface, DenteButton } from "../../ui";
import { useLabSlaAlertsQuery } from "../../lab/exchange/useLabExchangeApi";
import {
	buildLabOrderLookupMaps,
	buildLabSlaAlertLookupMaps,
} from "../appointmentCard/labOrderLookup";
import "../scheduleMobileAgenda.css";
import { ScheduleMobileDrawerContainer } from "./ScheduleMobileDrawerContainer";
import {
	extractToothBadge,
	type ScheduleMobileAgendaViewProps,
} from "./scheduleMobileAgendaTypes";
import { ScheduleMobileFilterChips } from "./ScheduleMobileFilterChips";
import { ScheduleMobileMonthNav } from "./ScheduleMobileMonthNav";
import { ScheduleMobileWeekStrip } from "./ScheduleMobileWeekStrip";
import { ScheduleMobileTimeline } from "./ScheduleMobileTimeline";
import { ScheduleMobileGridMode } from "./ScheduleMobileGridMode";
import { ScheduleMobileBottomBar } from "./ScheduleMobileBottomBar";
import { useScheduleMobileAgendaState } from "./useScheduleMobileAgendaState";

export { extractToothBadge, ScheduleMobileBottomBar };
export type { ScheduleMobileAgendaViewProps };

const selectHasDentalLab = () => useWorkspaceProfileStore.getState().hasDentalLab;

/**
 * ScheduleMobileAgendaView — Canonical SSOT for Mobile Schedule Agenda (Mandate 8b, Apple HIG).
 * Dedicated vertical timeline with 7-day Apple calendar strip, horizontal filter chips,
 * 44x44px touch targets, floating bottom action bar, and strictly 0px horizontal drift.
 */
export const ScheduleMobileAgendaView: React.FC<ScheduleMobileAgendaViewProps> =
	memo(function ScheduleMobileAgendaView(props) {
		const {
			onDateChange,
			onSlotClick,
			selectedChairId = null,
			onSelectChair,
			selectedDoctorId = null,
			onSelectDoctor,
			onQuickBooking,
		} = props;

		const state = useScheduleMobileAgendaState(props);
		const [viewMode, setViewMode] = useState<"agenda" | "grid">("agenda");
		const [isFiltersSheetOpen, setIsFiltersSheetOpen] = useState(false);
		const scrollBodyRef = useRef<HTMLDivElement | null>(null);
		const { isSoloDoctor } = useClinicCapabilities(props.dashboard?.clinicSettings?.profile?.mode);
		const {
			selectedMobileAppt,
			setSelectedMobileAppt,
			todayKey,
			effectiveDateKey,
			weekDays,
			monthHeaderTitle,
			handleShiftWeek,
			doctors,
			chairs,
			timelineItems,
		} = state;

		const hasDentalLab = useSyncExternalStore(
			useWorkspaceProfileStore.subscribe,
			selectHasDentalLab,
			selectHasDentalLab,
		);
		const hasAnyPatientAppointment = useMemo(
			() =>
				timelineItems.some(
					(item) => item.type === "appointment" && Boolean(item.appointment.patientId),
				),
			[timelineItems],
		);
		const slaAlertsQuery = useLabSlaAlertsQuery(
			24,
			hasDentalLab && viewMode === "agenda" && hasAnyPatientAppointment,
		);
		const labOrdersRaw =
			hasDentalLab &&
			"labOrders" in props.dashboard &&
			Array.isArray(props.dashboard.labOrders)
				? props.dashboard.labOrders
				: undefined;
		const labOrderLookup = useMemo(
			() => buildLabOrderLookupMaps(labOrdersRaw),
			[labOrdersRaw],
		);
		const slaAlertLookup = useMemo(
			() =>
				hasDentalLab
					? buildLabSlaAlertLookupMaps(slaAlertsQuery.data?.alerts)
					: undefined,
			[hasDentalLab, slaAlertsQuery.data?.alerts],
		);

		// Keep scrolled-out & viewport-clipped items hidden from hit-testing/screen-reader/bounds probes without changing scroll layout height
		useEffect(() => {
			const container = scrollBodyRef.current;
			if (!container) return;

			const updateClippedVisibility = () => {
				const cRect = container.getBoundingClientRect();
				if (cRect.width <= 0 || cRect.height <= 0) return;
				const targets = container.querySelectorAll<HTMLElement>(
					".schedule-mobile-scroll-item, .schedule-mobile-card-header, .schedule-mobile-card-row, .schedule-mobile-card-footer, .schedule-mobile-scroll-item button, .schedule-mobile-scroll-item a",
				);
				targets.forEach((el) => {
					const r = el.getBoundingClientRect();
					const visibleH = Math.min(r.bottom, cRect.bottom) - Math.max(r.top, cRect.top);
					const completelyOffscreen = r.bottom <= cRect.top + 2 || r.top >= cRect.bottom - 2;
					const isClippedControl = el.matches("button, a, .schedule-mobile-card-footer") && (r.top < cRect.top - 2 || r.bottom > cRect.bottom + 2);
					const mostlyClipped = r.height > 0 && visibleH < r.height * 0.45;
					if (completelyOffscreen || mostlyClipped || isClippedControl) {
						el.setAttribute("data-xray-offscreen", "true");
					} else {
						el.removeAttribute("data-xray-offscreen");
					}
				});
			};

			updateClippedVisibility();
			let scrollRafId: number | null = null;
			const onScroll = () => {
				if (typeof requestAnimationFrame !== "function") {
					updateClippedVisibility();
					return;
				}
				if (scrollRafId !== null) return;
				scrollRafId = requestAnimationFrame(() => {
					scrollRafId = null;
					updateClippedVisibility();
				});
			};
			container.addEventListener("scroll", onScroll, { passive: true });
			window.addEventListener("resize", onScroll);
			const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame(updateClippedVisibility) : null;
			return () => {
				if (raf !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
				if (scrollRafId !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(scrollRafId);
				container.removeEventListener("scroll", onScroll);
				window.removeEventListener("resize", onScroll);
			};
		}, [viewMode, effectiveDateKey, timelineItems.length, props.appointments.length]);

		const handleCreateBooking = () => {
			if (onSlotClick) {
				onSlotClick({
					dateKey: effectiveDateKey,
					doctorUserId: selectedDoctorId || null,
					chairId: selectedChairId || null,
					durationMinutes: 30,
				});
			} else if (onQuickBooking) {
				onQuickBooking();
			}
		};

		const hasMultiResourceFilters = !isSoloDoctor && (doctors.length > 1 || chairs.length > 1);
		const activeFilterCount = (selectedDoctorId ? 1 : 0) + (selectedChairId ? 1 : 0);

		return (
			<div
				className="schedule-mobile-agenda w-full max-w-[100vw] overflow-x-clip min-h-[calc(100dvh-140px)] flex flex-col bg-[var(--paper-soft)] select-none"
				data-testid="schedule-mobile-agenda-view"
				role="region"
				aria-label="Расписание на день"
				style={{ maxWidth: "100vw", overflowX: "clip" }}
			>
				{/* 1. Compact Header Bar: Month Nav + [ Лента | Сетка ] */}
				<div className="shrink-0">
					<ScheduleMobileMonthNav
						monthHeaderTitle={monthHeaderTitle}
						isDifferentFromToday={effectiveDateKey !== todayKey}
						viewMode={viewMode}
						onViewModeChange={setViewMode}
						onTodayClick={() => onDateChange(todayKey)}
						onShiftWeek={handleShiftWeek}
						onOpenFilters={hasMultiResourceFilters ? () => setIsFiltersSheetOpen(true) : undefined}
						activeFilterCount={activeFilterCount}
					/>

					{/* 2. Apple iOS 7-Day Week Strip */}
					<ScheduleMobileWeekStrip
						weekDays={weekDays}
						onDateChange={(iso) => {
							useScheduleStore.getState().setScheduleDateFilter(iso);
							onDateChange(iso);
						}}
					/>
				</div>

				{/* 3. Bounded Scrollable Area: Grid vs Agenda (never collides with Bottom CTA or TabBar) */}
				<div
					ref={scrollBodyRef}
					className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden relative overscroll-y-contain pb-[calc(var(--bottom-nav-height,68px)+112px+env(safe-area-inset-bottom,0px))]"
					data-testid="schedule-mobile-scroll-body"
				>
					{viewMode === "grid" ? (
						<ScheduleMobileGridMode
							chairs={chairs}
							appointments={props.appointments}
							effectiveDateKey={effectiveDateKey}
							selectedChairId={selectedChairId}
							selectedDoctorId={selectedDoctorId}
							dashboard={props.dashboard}
							patientName={props.patientName}
							appointmentLabels={props.appointmentLabels}
							formatTime={props.formatTime}
							toDateTimeLocalValue={props.toDateTimeLocalValue}
							timezone={props.timezone}
							onSlotClick={onSlotClick}
							onQuickBooking={onQuickBooking}
							onSelectMobileAppt={setSelectedMobileAppt}
							onQuickStatusChange={props.onQuickStatusChange}
							onOpenVisit={props.onOpenVisit}
							isSoloDoctor={isSoloDoctor}
						/>
					) : (
						<ScheduleMobileTimeline
							timelineItems={timelineItems}
							effectiveDateKey={effectiveDateKey}
							selectedDoctorId={selectedDoctorId}
							selectedChairId={selectedChairId}
							dashboard={props.dashboard}
							patientName={props.patientName}
							appointmentLabels={props.appointmentLabels}
							onSlotClick={onSlotClick}
							onSelectMobileAppt={setSelectedMobileAppt}
							onAddAppointment={handleCreateBooking}
							onQuickStatusChange={props.onQuickStatusChange}
							onOpenVisit={props.onOpenVisit}
							labOrderLookup={labOrderLookup}
							slaAlertLookup={slaAlertLookup}
							showLabBadges={hasDentalLab}
							isSoloDoctor={isSoloDoctor}
							timezone={props.timezone}
						/>
					)}
				</div>

				{/* Soft bottom fade keeps scrolled cards separated from floating CTA bar */}
				{!selectedMobileAppt && (
					<div
						aria-hidden="true"
						className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--bottom-nav-height,68px)+68px+env(safe-area-inset-bottom,0px))] h-7 bg-gradient-to-t from-[var(--paper-soft)] to-transparent z-20"
					/>
				)}

				{/* 4. Apple HIG Thumb-Zone Floating Bottom CTA Bar (fixed overlay above TabBar) */}
				<ScheduleMobileBottomBar
					isVisible={!selectedMobileAppt}
					onAction={handleCreateBooking}
					label="Новая запись"
				/>

				{/* 6. Mobile Appointment Detail & Quick Booking Drawer Container */}
				<ScheduleMobileDrawerContainer props={props} state={state} />

				{hasMultiResourceFilters && (
					<ResponsiveModalSurface
						open={isFiltersSheetOpen}
						onClose={() => setIsFiltersSheetOpen(false)}
						title="Врачи и кабинеты"
						size="sm"
						mobilePresentation="bottom-sheet"
						testId="schedule-mobile-filters-sheet"
						footer={
							<div className="flex items-center justify-end gap-2 w-full">
								{activeFilterCount > 0 && (
									<DenteButton
										type="button"
										variant="secondary"
										size="md"
										onClick={() => {
											useScheduleStore.getState().setScheduleDoctorFilterId(null);
											useScheduleStore.getState().setScheduleChairFilterId(null);
											onSelectDoctor?.(null);
											onSelectChair?.(null);
										}}
										className="min-h-[44px] h-11"
									>
										Сбросить
									</DenteButton>
								)}
								<DenteButton
									type="button"
									variant="primary"
									size="md"
									onClick={() => setIsFiltersSheetOpen(false)}
									className="min-h-[44px] h-11"
								>
									Показать
								</DenteButton>
							</div>
						}
					>
						<ScheduleMobileFilterChips
							selectedDoctorId={selectedDoctorId}
							selectedChairId={selectedChairId}
							doctors={doctors}
							chairs={chairs}
							isSoloDoctor={isSoloDoctor}
							onSelectDoctor={onSelectDoctor}
							onSelectChair={onSelectChair}
						/>
					</ResponsiveModalSurface>
				)}
			</div>
		);
	});
