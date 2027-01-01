import React from "react";
import type { Appointment, UrgentScheduleRequest } from "@dental/shared";
import {
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { ScheduleGridCompatibilityTriggers } from "./ScheduleGridToolbar";
import { ScheduleGridChairsHeaderRow } from "./ScheduleGridChairsHeaderRow";
import { ScheduleAppointmentTrack } from "./ScheduleAppointmentTrack";
import { ScheduleGridFooter } from "./ScheduleGridFooter";
import { ScheduleGridModalsAndSheet } from "./ScheduleGridModalsAndSheet";
import { ScheduleCockpitLeftPanel } from "./ScheduleCockpitLeftPanel";
import { ScheduleAppointmentInspector } from "../inspector";
import { openVisitWithBackendSync } from "../appointmentCardActions/visitSyncHelper";
import {
  DEFAULT_EMPTY_SLOT_CELL_DATA,
  calcBaseSlotHeightPx,
  calcSlotStartMin,
  computeSmartGridInitialScrollTop,
} from "./scheduleAppointmentTrackModules/appointmentTrackUtils";
import type { ChairOffscreenBelowHint } from "./scheduleChairHeaderTypes";
import type { ScheduleGridDesktopLayoutProps } from "./scheduleGridDesktopLayoutTypes";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export type { ScheduleGridDesktopLayoutProps };

const EMPTY_PATIENT_LOOKUP_MAP = new Map<string, never>();
const EMPTY_STAFF_LOOKUP_MAP = new Map<string, never>();

export function ScheduleGridDesktopLayout({
  props,
  duty,
  interactions,
  gridData,
  timeSlots,
  earlyNightSummary,
  showNightHours,
  onToggleNightHours,
  dateKey,
  isToday,
  currentHour,
  timezone,
  patientName,
  effectiveMaintenanceBlocksOverride,
  onDeleteTimeReservation,
}: ScheduleGridDesktopLayoutProps) {
  const {
    dashboard,
    appointments = [],
    onSlotClick,
    onAppointmentClick,
    onQuickStatusChange,
    toDateTimeLocalValue,
    appointmentLabels,
    selectedDoctorId,
    onAppointmentMove,
    onEditChair,
  } = props;

  const [selectedInspectorAppt, setSelectedInspectorAppt] = React.useState<Appointment | null>(null);
  const [isInspectorOpen, setIsInspectorOpen] = React.useState<boolean>(false);
  const [isCockpitOpen, setIsCockpitOpen] = React.useState<boolean>(() => {
    const saved = safeLocalStorageGetItem("dente_schedule_left_cockpit_open");
    return saved === "true";
  });

  const handleToggleCockpit = React.useCallback(() => {
    setIsCockpitOpen((prev) => {
      const next = !prev;
      safeLocalStorageSetItem("dente_schedule_left_cockpit_open", next ? "true" : "false");
      return next;
    });
  }, []);

  const handleGridDragOver = React.useCallback((e: React.DragEvent<HTMLDivElement>) => {
    const container = interactions.gridContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const edgeZone = 56;
    const y = e.clientY;
    if (y - rect.top < edgeZone) {
      const intensity = Math.max(4, Math.round(((edgeZone - (y - rect.top)) / edgeZone) * 18));
      requestAnimationFrame(() => {
        container.scrollTop = Math.max(0, container.scrollTop - intensity);
      });
    } else if (rect.bottom - y < edgeZone) {
      const intensity = Math.max(4, Math.round(((edgeZone - (rect.bottom - y)) / edgeZone) * 18));
      requestAnimationFrame(() => {
        container.scrollTop += intensity;
      });
    }
  }, [interactions.gridContainerRef]);

  const handleRemoveMaintenanceBlock = React.useCallback(
    (blockId: string) => {
      if (blockId.startsWith("res::") && onDeleteTimeReservation) {
        void onDeleteTimeReservation(blockId);
        return;
      }
      interactions.handleRemoveMaintenance(blockId);
    },
    [interactions, onDeleteTimeReservation],
  );

  const handleBookUrgentRequest = React.useCallback(
    (req: UrgentScheduleRequest) => {
      const timeMatch = req.preferredSlotTime?.match(/(\d{2}:\d{2})/);
      const startTime = timeMatch?.[1] ?? "10:00";
      const firstChair = duty.effectiveChairs[0];
      const normalizedDoc = req.doctorName?.trim().toLowerCase() ?? "";
      const matchedDoctor = normalizedDoc
        ? duty.doctors.find((d) => d.fullName.toLowerCase().includes(normalizedDoc))
        : undefined;
      onSlotClick?.({
        dateKey,
        startTime,
        chairId: firstChair?.id ?? null,
        chairName: firstChair?.name ?? null,
        doctorUserId: matchedDoctor?.id ?? selectedDoctorId ?? duty.doctors[0]?.id ?? null,
        doctorName: matchedDoctor?.fullName ?? (req.doctorName || null),
        patientName: req.patientName,
        reason: req.requestType || "Острая боль",
        durationMinutes: 30,
        isCitoEmergency: true,
      });
    },
    [dateKey, duty.doctors, duty.effectiveChairs, onSlotClick, selectedDoctorId],
  );

  // Keep selectedInspectorAppt synced with latest appointments data
  const effectiveSelectedAppt = React.useMemo(() => {
    if (!selectedInspectorAppt) return null;
    return (
      appointments.find((a) => a.id === selectedInspectorAppt.id) ||
      selectedInspectorAppt
    );
  }, [selectedInspectorAppt, appointments]);

  const handleAppointmentClick = React.useCallback(
    (appt: Appointment) => {
      // Mandate [SCH-03]: Single click opens 0-click inspector in the right panel WITHOUT opening QuickBookingDrawer modal overlay.
      interactions.handleAppointmentMouseLeave();
      setSelectedInspectorAppt(appt);
      setIsInspectorOpen(true);
    },
    [interactions],
  );

  const handleAppointmentDoubleClick = React.useCallback(
    (appt: Appointment) => {
      // Mandate [SCH-03]: Detailed editing drawer opens strictly via double click or "Edit" button in inspector.
      setSelectedInspectorAppt(appt);
      if (onAppointmentClick) {
        onAppointmentClick(appt);
      }
    },
    [onAppointmentClick],
  );

  const handleDeselect = React.useCallback(() => {
    setSelectedInspectorAppt(null);
  }, []);

  const handleOpenVisit = React.useCallback((appointment: Appointment) => {
    void openVisitWithBackendSync(appointment, null);
  }, []);

  const handleDateChange = React.useCallback(
    (newDateKey: string) => {
      if (typeof props.onDateChange === "function") {
        props.onDateChange(newDateKey);
      }
      if (typeof window !== "undefined") {
        emitClinicEvent("schedule:date-change", newDateKey);
      }
    },
    [props],
  );

  const lastAutoScrollKeyRef = React.useRef<string | null>(null);
  const [chairOffscreenBelowMap, setChairOffscreenBelowMap] = React.useState<
    Record<string, ChairOffscreenBelowHint>
  >({});
  const chairOffscreenTargetPxRef = React.useRef<Record<string, number>>({});
  const offscreenSigRef = React.useRef<string>("");

  const handleJumpToChairOffscreen = React.useCallback(
    (chairId: string) => {
      const container = interactions.gridContainerRef.current;
      const targetPx = chairOffscreenTargetPxRef.current[chairId];
      if (!container || targetPx === undefined) return;
      container.scrollTo({ top: Math.max(0, targetPx - 48), behavior: "smooth" });
    },
    [interactions.gridContainerRef],
  );

  // Smart initial auto-scroll: when morning 08:00–13:00 is empty and first appointment is later (>= 13:00),
  // bring the earliest appointment and surrounding hours immediately into view on open/date switch.
  React.useEffect(() => {
    const container = interactions.gridContainerRef.current;
    if (!container) return;
    const autoScrollKey = `${dateKey}|${interactions.gridStep}|${appointments.length}`;
    if (lastAutoScrollKeyRef.current === autoScrollKey) return;
    lastAutoScrollKeyRef.current = autoScrollKey;

    const baseSlotHeightPx = calcBaseSlotHeightPx(interactions.gridStep);
    const stickyHeader = container.querySelector<HTMLElement>(".schedule-grid-chairs-header");
    const headerHeight = stickyHeader ? stickyHeader.getBoundingClientRect().height : 64;
    const viewportHeightPx = Math.max(320, container.clientHeight - headerHeight);
    const targetScrollTop = computeSmartGridInitialScrollTop({
      appointments,
      dateKey,
      timeSlots,
      gridStep: interactions.gridStep,
      baseSlotHeightPx,
      toDateTimeLocalValue,
      timezone,
      viewportHeightPx,
    });
    container.scrollTop = targetScrollTop;
  }, [
    appointments,
    dateKey,
    interactions.gridContainerRef,
    interactions.gridStep,
    timeSlots,
    timezone,
    toDateTimeLocalValue,
  ]);

  // Hide track items scrolled above the sticky chair header so offscreen cells never hit-test or collide with TopBar
  React.useEffect(() => {
    const container = interactions.gridContainerRef.current;
    if (!container) return;

    const updateGridClippedVisibility = () => {
      const cRect = container.getBoundingClientRect();
      if (cRect.width <= 0 || cRect.height <= 0) return;
      const stickyHeader = container.querySelector<HTMLElement>(".schedule-grid-chairs-header");
      const visibleTop = stickyHeader ? Math.max(cRect.top, stickyHeader.getBoundingClientRect().bottom) : cRect.top;
      const visibleBottom = cRect.bottom;
      const targets = container.querySelectorAll<HTMLElement>(
        ".schedule-grid-container .schedule-time-label, .schedule-grid-container .schedule-current-time-indicator, .schedule-grid-container .appointment-card, .schedule-grid-container .schedule-empty-slot-btn, .schedule-grid-container .schedule-slot--off-duty",
      );
      targets.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (el.classList.contains("schedule-time-label") || el.classList.contains("schedule-current-time-indicator")) {
          const innerSpan = el.querySelector<HTMLElement>("span:not(.sr-only)");
          const sr = innerSpan ? innerSpan.getBoundingClientRect() : r;
          const isTopSlot = el.getAttribute("data-slot-index") === "0";
          const off = isTopSlot
            ? r.bottom <= visibleTop + 4 || r.top >= visibleBottom - 2
            : sr.top < visibleTop - 2 ||
              sr.bottom > visibleBottom + 2 ||
              r.bottom <= visibleTop + 2 ||
              r.top >= visibleBottom - 2;
          if (off) {
            el.setAttribute("data-xray-offscreen", "true");
          } else {
            el.removeAttribute("data-xray-offscreen");
          }
          return;
        }
        const visibleH = Math.min(r.bottom, visibleBottom) - Math.max(r.top, visibleTop);
        const completelyOffscreen = r.bottom <= visibleTop + 2 || r.top >= visibleBottom - 2;
        const isClippedControl = el.matches("button, .appointment-card") && (r.top < visibleTop - 2 || r.bottom > visibleBottom + 2);
        const mostlyClipped = r.height > 0 && visibleH < r.height * 0.45;
        if (completelyOffscreen || mostlyClipped || isClippedControl) {
          el.setAttribute("data-xray-offscreen", "true");
        } else {
          el.removeAttribute("data-xray-offscreen");
        }
      });

      // Compute subtle "Ниже в расписании" hints for chairs whose visits are all below the current scroll fold
      const isSplitView = container.querySelector(".schedule-split-day-track") !== null;
      const nextHints: Record<string, ChairOffscreenBelowHint> = {};
      const nextTargets: Record<string, number> = {};
      if (!isSplitView && timeSlots.length > 0 && duty.effectiveChairs.length > 0) {
        const baseSlotHeightPx = calcBaseSlotHeightPx(interactions.gridStep);
        const firstSlotMin = calcSlotStartMin(timeSlots[0] ?? "08:00");
        const headerH = stickyHeader ? stickyHeader.getBoundingClientRect().height : 64;
        const viewTopPx = container.scrollTop;
        const viewBottomPx = container.scrollTop + Math.max(0, container.clientHeight - headerH);
        const chairIds = new Set(duty.effectiveChairs.map((c) => c.id));
        const fallbackChairId = duty.effectiveChairs[0]?.id;
        const perChair = new Map<string, { visible: number; belowCount: number; earliestBelowMin: number; earliestBelowTime: string; earliestBelowTopPx: number }>();

        for (const appt of appointments) {
          if (appt.status === "cancelled" || appt.status === "no_show") continue;
          const localStart = toDateTimeLocalValue(appt.startsAt, timezone);
          if (!localStart || localStart.slice(0, 10) !== dateKey) continue;
          const localEnd = appt.endsAt ? toDateTimeLocalValue(appt.endsAt, timezone) : "";
          const sH = Number.parseInt(localStart.slice(11, 13), 10);
          const sM = Number.parseInt(localStart.slice(14, 16), 10);
          if (!Number.isFinite(sH) || !Number.isFinite(sM)) continue;
          const startMin = sH * 60 + sM;
          const eH = localEnd ? Number.parseInt(localEnd.slice(11, 13), 10) : NaN;
          const eM = localEnd ? Number.parseInt(localEnd.slice(14, 16), 10) : NaN;
          const endMin = Number.isFinite(eH) && Number.isFinite(eM) && eH * 60 + eM > startMin
            ? eH * 60 + eM
            : startMin + 30;
          const cId = appt.chairId && chairIds.has(appt.chairId) ? appt.chairId : fallbackChairId;
          if (!cId) continue;

          const topPx = ((startMin - firstSlotMin) / interactions.gridStep) * baseSlotHeightPx;
          const bottomPx = ((endMin - firstSlotMin) / interactions.gridStep) * baseSlotHeightPx;
          let stats = perChair.get(cId);
          if (!stats) {
            stats = { visible: 0, belowCount: 0, earliestBelowMin: Number.POSITIVE_INFINITY, earliestBelowTime: "", earliestBelowTopPx: 0 };
            perChair.set(cId, stats);
          }
          if (bottomPx > viewTopPx + 8 && topPx < viewBottomPx - 8) {
            stats.visible += 1;
          } else if (topPx >= viewBottomPx - 8) {
            stats.belowCount += 1;
            if (startMin < stats.earliestBelowMin) {
              stats.earliestBelowMin = startMin;
              stats.earliestBelowTime = localStart.slice(11, 16);
              stats.earliestBelowTopPx = topPx;
            }
          }
        }

        for (const [cId, stats] of perChair) {
          if (stats.visible === 0 && stats.belowCount > 0 && stats.earliestBelowTime) {
            nextHints[cId] = { count: stats.belowCount, firstTime: stats.earliestBelowTime };
            nextTargets[cId] = stats.earliestBelowTopPx;
          }
        }
      }
      chairOffscreenTargetPxRef.current = nextTargets;
      const nextSig = Object.keys(nextHints)
        .sort()
        .map((k) => `${k}:${nextHints[k]?.count ?? 0}:${nextHints[k]?.firstTime ?? ""}`)
        .join("|");
      if (nextSig !== offscreenSigRef.current) {
        offscreenSigRef.current = nextSig;
        setChairOffscreenBelowMap(nextHints);
      }
    };

    updateGridClippedVisibility();
    const onScroll = () => updateGridClippedVisibility();
    container.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame(updateGridClippedVisibility) : null;
    return () => {
      if (raf !== null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
      container.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [
    interactions.gridContainerRef,
    interactions.gridStep,
    appointments,
    duty.effectiveChairs,
    timeSlots,
    dateKey,
    timezone,
    toDateTimeLocalValue,
  ]);

  return (
    <div className="space-y-1.5 sm:space-y-2">
      <ScheduleGridCompatibilityTriggers
        handleOpenAddChair={duty.handleOpenAddChair}
        setIsQuickAddDoctorOpen={duty.setIsQuickAddDoctorOpen}
      />

      <div className="flex flex-row items-stretch gap-2 w-full min-w-0">
        {isCockpitOpen && (
          <ScheduleCockpitLeftPanel
            isOpen={isCockpitOpen}
            onToggleOpen={handleToggleCockpit}
            dateKey={dateKey}
            onDateChange={handleDateChange}
            appointments={appointments}
            toDateTimeLocalValue={toDateTimeLocalValue}
            timezone={timezone}
            onBookUrgentRequest={handleBookUrgentRequest}
          />
        )}

        <div
          ref={interactions.gridContainerRef}
          onDragOver={handleGridDragOver}
          className="schedule-grid-container flex-1 min-w-0 overflow-x-auto overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--paper)] shadow-xs select-none"
          style={{ maxHeight: "calc(100dvh - 136px)", overflowY: "auto" }}
          data-testid="schedule-grid-view"
          role="region"
          aria-label="Сетка расписания по креслам и времени"
        >
          <ScheduleGridChairsHeaderRow
            duty={duty}
            interactions={interactions}
            gridData={gridData}
            dateKey={dateKey}
            isToday={isToday}
            currentHour={currentHour}
            dashboard={dashboard}
            onEditChair={onEditChair}
            chairOffscreenBelowMap={chairOffscreenBelowMap}
            onJumpToChairOffscreen={handleJumpToChairOffscreen}
            hideStepSelector={Boolean(props.hideToolbar)}
          />

          <ScheduleAppointmentTrack
            timeSlots={timeSlots}
            gridStep={interactions.gridStep}
            effectiveChairs={duty.effectiveChairs}
            dateKey={dateKey}
            chairSlotCellMap={gridData.chairSlotCellMap}
            EMPTY_SLOT_CELL_DATA={DEFAULT_EMPTY_SLOT_CELL_DATA}
            patientName={patientName}
            dashboard={dashboard}
            handleRemoveMaintenance={handleRemoveMaintenanceBlock}
            doctors={duty.doctors}
            patientLookupMap={gridData.patientLookupMap}
            staffLookupMap={gridData.staffLookupMap}
            labOrderLookupMap={gridData.labOrderLookupMap}
            collisionMap={gridData.collisionMap}
            timezone={timezone}
            toDateTimeLocalValue={toDateTimeLocalValue}
            appointmentLabels={appointmentLabels}
            hoveredApptId={interactions.hoveredApptId}
            activeStatusPickerApptId={interactions.activeStatusPickerApptId}
            activeMenuApptId={interactions.activeMenuApptId}
            onAppointmentClick={handleAppointmentClick}
            onAppointmentDoubleClick={handleAppointmentDoubleClick}
            handleSelectMobileAppt={interactions.handleSelectMobileAppt}
            onQuickStatusChange={onQuickStatusChange}
            handleAdjustAppointmentDuration={interactions.handleAdjustAppointmentDuration}
            handleShiftAppointmentLateness={interactions.handleShiftAppointmentLateness}
            handleReassignAppointmentChair={interactions.handleReassignAppointmentChair}
            handleReassignAppointmentDoctor={interactions.handleReassignAppointmentDoctor}
            handleFreeSlotToWaitlist={interactions.handleFreeSlotToWaitlist}
            handleAppointmentMouseEnter={interactions.handleAppointmentMouseEnter}
            handleAppointmentMouseLeave={interactions.handleAppointmentMouseLeave}
            handleKeepHovered={interactions.handleKeepHovered}
            handleToggleStatusPicker={interactions.handleToggleStatusPicker}
            handleToggleMenu={interactions.handleToggleMenu}
            handleCloseStatusPicker={interactions.handleCloseStatusPicker}
            handleCloseMenu={interactions.handleCloseMenu}
            appointments={appointments}
            getDoctorForChairAndHour={duty.getDoctorForChairAndHour}
            selectedDoctorId={selectedDoctorId}
            effectiveChairAssignments={duty.effectiveChairAssignments}
            effectiveMaintenanceBlocks={
              effectiveMaintenanceBlocksOverride ?? interactions.effectiveMaintenanceBlocks
            }
            onAppointmentMove={onAppointmentMove}
            onSlotClick={onSlotClick}
            emergencyReserveSlots={gridData.emergencyReserveSlots}
            emergencyReserveHourSet={gridData.emergencyReserveHourSet}
            earlyNightSummary={earlyNightSummary}
            showNightHours={showNightHours}
            onToggleNightHours={onToggleNightHours}
          />

          <ScheduleGridFooter
            dailyTally={gridData.dailyTally}
            effectiveChairs={duty.effectiveChairs}
            handleCopyWeekShiftsToNextWeek={duty.handleCopyWeekShiftsToNextWeek}
            showRevenue={interactions.showRevenue}
            handleToggleShowRevenue={interactions.handleToggleShowRevenue}
            isInspectorOpen={isInspectorOpen}
            onToggleInspector={() => setIsInspectorOpen((prev) => !prev)}
          />
        </div>

        {isInspectorOpen && (
          <ScheduleAppointmentInspector
            selectedAppointment={effectiveSelectedAppt}
            onDeselect={handleDeselect}
            dashboard={dashboard}
            appointments={appointments}
            dateKey={dateKey}
            onDateChange={handleDateChange}
            patientLookupMap={gridData.patientLookupMap || EMPTY_PATIENT_LOOKUP_MAP}
            staffLookupMap={gridData.staffLookupMap || EMPTY_STAFF_LOOKUP_MAP}
            toDateTimeLocalValue={toDateTimeLocalValue}
            timezone={timezone}
            appointmentLabels={appointmentLabels}
            onQuickStatusChange={onQuickStatusChange}
            onOpenVisit={handleOpenVisit}
            onEditAppointment={(appt) => onAppointmentClick?.(appt)}
            onSelectAppointment={(appt) => setSelectedInspectorAppt(appt)}
            isOpen={isInspectorOpen}
            onToggleOpen={() => setIsInspectorOpen((prev) => !prev)}
            hideMiniCalendar={true}
          />
        )}
      </div>

      <ScheduleGridModalsAndSheet
        props={props}
        duty={duty}
        interactions={interactions}
        dateKey={dateKey}
        timezone={timezone}
        patientName={patientName}
      />
    </div>
  );
}
