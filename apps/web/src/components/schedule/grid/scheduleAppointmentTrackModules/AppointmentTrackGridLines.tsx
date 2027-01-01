import React, { memo, useMemo } from "react";
import { Moon, Sun } from "lucide-react";
import type { Appointment } from "@dental/shared";
import { DenteButton } from "../../../ui";
import { DecoupledDragGhost } from "../DecoupledDragGhost";
import type {
  ScheduleAppointmentTrackProps,
  AppointmentTrackController,
  SlotCellData,
} from "./types";
import {
  DEFAULT_EMPTY_SLOT_CELL_DATA,
  calcSlotStartMin,
  formatMinutesAsClock,
} from "./appointmentTrackUtils";
import { AppointmentTimeSlotCell } from "./AppointmentTimeSlotCell";
import {
  ScheduleCurrentTimeIndicator,
  shouldHideTimeAxisLabel,
  useClinicTimeInfo,
} from "../ScheduleCurrentTimeIndicator";

export interface AppointmentTrackGridLinesProps {
  props: ScheduleAppointmentTrackProps;
  controller: AppointmentTrackController;
}

const EMPTY_APPOINTMENTS: Appointment[] = [];

export function formatShiftHeaderLabel(
  slots: readonly string[],
  gridStep: number,
  shiftKind: "morning" | "evening",
): string {
  const firstSlot = slots[0];
  const lastSlot = slots[slots.length - 1];
  if (!firstSlot || !lastSlot) {
    return shiftKind === "morning" ? "Утро, 08:00–14:00" : "Вечер, 14:00–20:00";
  }
  const firstMin = calcSlotStartMin(firstSlot);
  const lastMin = calcSlotStartMin(lastSlot);
  const endMin = Math.min(24 * 60, lastMin + gridStep);
  const endH = String(Math.floor(endMin / 60)).padStart(2, "0");
  const endM = String(endMin % 60).padStart(2, "0");
  const prefix =
    shiftKind === "morning"
      ? firstMin < 6 * 60
        ? "Ночь и утро"
        : "Утро"
      : "Вечер";
  return `${prefix}, ${firstSlot}–${endH}:${endM}`;
}

function renderTimeAxisCell(
  hour: string,
  hIndex: number,
  totalSlots: number,
  gridStep: 15 | 30 | 60,
  baseSlotHeightPx: number,
  activeMinutes: number | null,
  showClosingEndLabel = false,
) {
  const isWholeHour = hour.endsWith(":00");
  const isHalfHour = hour.endsWith(":30");
  const isLastSlot = hIndex === totalSlots - 1;
  const showVisibleLabel =
    (isWholeHour || (gridStep <= 30 && isHalfHour)) &&
    !shouldHideTimeAxisLabel(hour, activeMinutes, gridStep, baseSlotHeightPx);
  const closingLabel =
    showClosingEndLabel && isLastSlot
      ? formatMinutesAsClock(calcSlotStartMin(hour) + gridStep)
      : null;

  return (
    <div
      key={`time-${hour}`}
      data-slot-index={hIndex}
      data-testid={`schedule-time-label-${hour.replace(":", "")}`}
      className="schedule-time-label relative pr-3 text-right border-r border-[var(--line)] sticky left-0 z-10 bg-[var(--paper)] select-none flex justify-end items-start"
      style={{
        gridColumn: 1,
        gridRow: hIndex + 1,
        height: `${baseSlotHeightPx}px`,
        minHeight: `${baseSlotHeightPx}px`,
      }}
    >
      {hIndex > 0 && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-0 right-0 h-px ${
            isWholeHour
              ? "w-2 bg-[var(--line-strong,var(--line))]"
              : "w-1 bg-[var(--line)]"
          }`}
        />
      )}
      {showVisibleLabel ? (
        <span
          className={`inline-block font-mono tabular-nums leading-none ${
            hIndex === 0 ? "pt-2" : "-translate-y-1/2"
          } ${
            isWholeHour
              ? "text-xs font-semibold text-[var(--ink)]"
              : "text-[11px] font-medium text-[var(--ink-muted)]"
          }`}
        >
          {hour}
        </span>
      ) : (
        <span className="sr-only">{hour}</span>
      )}
      {closingLabel ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0.5 right-3 font-mono tabular-nums text-[11px] font-medium leading-none text-[var(--ink-muted)]"
        >
          {closingLabel}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Isolated leaf owning the 30-second clinic clock tick (`useClinicTimeInfo`).
 * Keeps all 200+ slot cells & appointment cards completely immune to clock re-renders.
 */
export const ScheduleTimeAxisAndIndicator = memo(function ScheduleTimeAxisAndIndicator({
  timeSlots,
  gridStep,
  dateKey,
  timezone,
  baseSlotHeightPx,
  leftOffset,
  showClosingEndLabel = false,
}: {
  readonly timeSlots: string[];
  readonly gridStep: 15 | 30 | 60;
  readonly dateKey: string;
  readonly timezone: string;
  readonly baseSlotHeightPx: number;
  readonly leftOffset: string;
  readonly showClosingEndLabel?: boolean | undefined;
}) {
  const timeInfo = useClinicTimeInfo(dateKey, timezone);
  const activeMinutes = timeInfo.isToday ? timeInfo.currentTotalMinutes : null;

  return (
    <>
      {timeSlots.map((hour, hIndex) =>
        renderTimeAxisCell(
          hour,
          hIndex,
          timeSlots.length,
          gridStep,
          baseSlotHeightPx,
          activeMinutes,
          showClosingEndLabel,
        ),
      )}
      <ScheduleCurrentTimeIndicator
        timeSlots={timeSlots}
        gridStep={gridStep}
        dateKey={dateKey}
        timezone={timezone}
        baseSlotHeightPx={baseSlotHeightPx}
        leftOffset={leftOffset}
        timeInfoOverride={timeInfo}
      />
    </>
  );
});

const ContinuousTrackGridlines = memo(function ContinuousTrackGridlines({
  slots,
  chairCount,
}: {
  readonly slots: readonly string[];
  readonly chairCount: number;
}) {
  return (
    <>
      {slots.map((hour, hIndex) => {
        if (hIndex === 0) return null;
        const isWholeHour = hour.endsWith(":00");
        return (
          <div
            key={`bg-hline-${hour}`}
            aria-hidden="true"
            className="pointer-events-none border-0"
            style={{
              gridColumn: "2 / -1",
              gridRow: hIndex + 1,
              zIndex: 1,
              borderTop: isWholeHour
                ? "1px solid var(--line)"
                : "1px dashed color-mix(in srgb, var(--line) 68%, transparent)",
              borderRight: "none",
              borderBottom: "none",
              borderLeft: "none",
            }}
          />
        );
      })}
      {Array.from({ length: Math.max(0, chairCount - 1) }).map((_, idx) => (
        <div
          key={`bg-vline-${idx}`}
          aria-hidden="true"
          className="pointer-events-none border-0"
          style={{
            gridColumn: idx + 2,
            gridRow: "1 / -1",
            zIndex: 1,
            borderRight: "1px solid var(--line)",
            borderTop: "none",
            borderBottom: "none",
            borderLeft: "none",
          }}
        />
      ))}
    </>
  );
});

interface CellRenderMeta {
  readonly cellData: SlotCellData;
  readonly unrenderedContinuing: Appointment[];
  readonly skipCell: boolean;
}

/**
 * Pure deterministic O(S * C) precomputation of continuing-appointment ownership
 * so slot cells never mutate a shared Set during render and stay safe under React.memo.
 */
function buildSlotRenderMetaMap(
  slotGroups: readonly (readonly string[])[],
  chairs: readonly { id: string }[],
  chairSlotCellMap: Map<string, SlotCellData>,
  emptyCellData: SlotCellData,
): Map<string, CellRenderMeta> {
  const result = new Map<string, CellRenderMeta>();
  const renderedIds = new Set<string>();

  for (const slots of slotGroups) {
    for (const hour of slots) {
      const slotStartMin = calcSlotStartMin(hour);
      for (const chair of chairs) {
        const key = `${chair.id}_${slotStartMin}`;
        const cellData = chairSlotCellMap.get(key) ?? emptyCellData;
        if (cellData.cellAppointments.length > 0) {
          for (const a of cellData.cellAppointments) {
            renderedIds.add(a.id);
          }
          result.set(key, {
            cellData,
            unrenderedContinuing: EMPTY_APPOINTMENTS,
            skipCell: false,
          });
          continue;
        }
        if (cellData.continuingAppointments.length > 0) {
          const unrendered = cellData.continuingAppointments.filter(
            (cA) => !renderedIds.has(cA.id),
          );
          if (unrendered.length === 0) {
            result.set(key, {
              cellData,
              unrenderedContinuing: EMPTY_APPOINTMENTS,
              skipCell: true,
            });
          } else {
            for (const a of unrendered) {
              renderedIds.add(a.id);
            }
            result.set(key, {
              cellData,
              unrenderedContinuing: unrendered,
              skipCell: false,
            });
          }
          continue;
        }
        result.set(key, {
          cellData,
          unrenderedContinuing: EMPTY_APPOINTMENTS,
          skipCell: false,
        });
      }
    }
  }

  return result;
}

function resolveCellScopedInteractionId(
  targetId: string | null,
  appointments: readonly Appointment[],
): string | null {
  if (!targetId || appointments.length === 0) return null;
  for (let i = 0; i < appointments.length; i += 1) {
    if (appointments[i]?.id === targetId) return targetId;
  }
  return null;
}

const FALLBACK_SINGLE_CHAIR = { id: "chair-1", name: "Кресло 1" };

export function AppointmentTrackGridLines({
  props,
  controller,
}: AppointmentTrackGridLinesProps) {
  const {
    canSplitShift,
    morningSlots,
    eveningSlots,
    baseSlotHeightPx,
    effectiveDensityMode,
    handleSlotDrop,
  } = controller;

  const emptyCellData = props.EMPTY_SLOT_CELL_DATA ?? DEFAULT_EMPTY_SLOT_CELL_DATA;
  const splitChair = props.effectiveChairs[0] ?? FALLBACK_SINGLE_CHAIR;

  const slotRenderMetaMap = useMemo(
    () =>
      canSplitShift
        ? buildSlotRenderMetaMap(
            [morningSlots, eveningSlots],
            [splitChair],
            props.chairSlotCellMap,
            emptyCellData,
          )
        : buildSlotRenderMetaMap(
            [props.timeSlots],
            props.effectiveChairs,
            props.chairSlotCellMap,
            emptyCellData,
          ),
    [
      canSplitShift,
      morningSlots,
      eveningSlots,
      splitChair,
      props.timeSlots,
      props.effectiveChairs,
      props.chairSlotCellMap,
      emptyCellData,
    ],
  );

  // Destructure stable track props explicitly so fast-changing hover/menu IDs
  // stay cell-scoped and unaffected memoized slot cells skip re-rendering cleanly.
  const {
    densityMode,
    timeSlots,
    gridStep,
    effectiveChairs,
    dateKey,
    chairSlotCellMap,
    EMPTY_SLOT_CELL_DATA,
    patientName,
    dashboard,
    handleRemoveMaintenance,
    doctors,
    patientLookupMap,
    staffLookupMap,
    labOrderLookupMap,
    collisionMap,
    timezone,
    toDateTimeLocalValue,
    appointmentLabels,
    onAppointmentClick,
    onAppointmentDoubleClick,
    handleSelectMobileAppt,
    onQuickStatusChange,
    handleAdjustAppointmentDuration,
    handleShiftAppointmentLateness,
    handleReassignAppointmentChair,
    handleReassignAppointmentDoctor,
    handleFreeSlotToWaitlist,
    handleAppointmentMouseEnter,
    handleAppointmentMouseLeave,
    handleKeepHovered,
    handleToggleStatusPicker,
    handleToggleMenu,
    handleCloseStatusPicker,
    handleCloseMenu,
    appointments,
    getDoctorForChairAndHour,
    selectedDoctorId,
    effectiveChairAssignments,
    effectiveMaintenanceBlocks,
    onAppointmentMove,
    onSlotClick,
    emergencyReserveSlots,
    emergencyReserveHourSet,
  } = props;

  const stableTrackProps = useMemo<ScheduleAppointmentTrackProps>(
    () => ({
      densityMode,
      timeSlots,
      gridStep,
      effectiveChairs,
      dateKey,
      chairSlotCellMap,
      EMPTY_SLOT_CELL_DATA,
      patientName,
      dashboard,
      handleRemoveMaintenance,
      doctors,
      patientLookupMap,
      staffLookupMap,
      labOrderLookupMap,
      collisionMap,
      timezone,
      toDateTimeLocalValue,
      appointmentLabels,
      hoveredApptId: null,
      activeStatusPickerApptId: null,
      activeMenuApptId: null,
      onAppointmentClick,
      onAppointmentDoubleClick,
      handleSelectMobileAppt,
      onQuickStatusChange,
      handleAdjustAppointmentDuration,
      handleShiftAppointmentLateness,
      handleReassignAppointmentChair,
      handleReassignAppointmentDoctor,
      handleFreeSlotToWaitlist,
      handleAppointmentMouseEnter,
      handleAppointmentMouseLeave,
      handleKeepHovered,
      handleToggleStatusPicker,
      handleToggleMenu,
      handleCloseStatusPicker,
      handleCloseMenu,
      appointments,
      getDoctorForChairAndHour,
      selectedDoctorId,
      effectiveChairAssignments,
      effectiveMaintenanceBlocks,
      onAppointmentMove,
      onSlotClick,
      emergencyReserveSlots,
      emergencyReserveHourSet,
    }),
    [
      densityMode,
      timeSlots,
      gridStep,
      effectiveChairs,
      dateKey,
      chairSlotCellMap,
      EMPTY_SLOT_CELL_DATA,
      patientName,
      dashboard,
      handleRemoveMaintenance,
      doctors,
      patientLookupMap,
      staffLookupMap,
      labOrderLookupMap,
      collisionMap,
      timezone,
      toDateTimeLocalValue,
      appointmentLabels,
      onAppointmentClick,
      onAppointmentDoubleClick,
      handleSelectMobileAppt,
      onQuickStatusChange,
      handleAdjustAppointmentDuration,
      handleShiftAppointmentLateness,
      handleReassignAppointmentChair,
      handleReassignAppointmentDoctor,
      handleFreeSlotToWaitlist,
      handleAppointmentMouseEnter,
      handleAppointmentMouseLeave,
      handleKeepHovered,
      handleToggleStatusPicker,
      handleToggleMenu,
      handleCloseStatusPicker,
      handleCloseMenu,
      appointments,
      getDoctorForChairAndHour,
      selectedDoctorId,
      effectiveChairAssignments,
      effectiveMaintenanceBlocks,
      onAppointmentMove,
      onSlotClick,
      emergencyReserveSlots,
      emergencyReserveHourSet,
    ],
  );

  const nightNoticeNode =
    props.earlyNightSummary && props.earlyNightSummary.count > 0 && props.onToggleNightHours ? (
      <div
        className="flex items-center justify-between gap-2 px-3 py-0.5 bg-[var(--paper-soft)] border-b border-[var(--line)] text-xs text-[var(--ink-muted)]"
        data-testid="schedule-night-appointments-bar"
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          <Moon size={12} className="shrink-0" aria-hidden="true" />
          <span className="tabular-nums">
            {props.showNightHours
              ? `Показаны ночные часы (${props.earlyNightSummary.rangeLabel})`
              : `Ночные записи (${props.earlyNightSummary.count}): ${props.earlyNightSummary.rangeLabel}`}
          </span>
        </span>
        <DenteButton
          type="button"
          variant="ghost"
          size="sm"
          onClick={props.onToggleNightHours}
          data-testid="btn-toggle-night-hours"
          className="md:h-6 md:min-h-[24px] px-2 text-xs text-[var(--primary-text)] shrink-0"
        >
          {props.showNightHours ? "Скрыть" : "Показать"}
        </DenteButton>
      </div>
    ) : null;

  if (canSplitShift) {
    const chair = splitChair;
    return (
      <>
        <DecoupledDragGhost />
        {nightNoticeNode}
        <div
          className="schedule-split-day-track grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--line)] border-b border-[var(--line)] bg-[var(--paper)]"
          data-testid="schedule-split-day-track"
        >
          {/* Morning Shift (08:00 — 14:00) */}
          <div className="schedule-shift-subtrack flex flex-col min-w-0">
            <div className="schedule-shift-subbar schedule-shift-subbar-morning">
              <span className="flex items-center gap-1">
                <Sun size={12} className="text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
                <span>{formatShiftHeaderLabel(morningSlots, props.gridStep, "morning")}</span>
              </span>
              <span className="text-[11px] text-[var(--muted)] font-normal">
                Шаг {props.gridStep} мин
              </span>
            </div>
            <div
              className="schedule-grid-container grid min-w-full relative"
              style={{
                gridTemplateColumns: "clamp(72px, 5vw, 84px) 1fr",
                gridTemplateRows: `repeat(${morningSlots.length}, ${baseSlotHeightPx}px)`,
              }}
            >
              <ContinuousTrackGridlines slots={morningSlots} chairCount={1} />
              <ScheduleTimeAxisAndIndicator
                timeSlots={morningSlots}
                gridStep={props.gridStep}
                dateKey={props.dateKey}
                timezone={props.timezone}
                baseSlotHeightPx={baseSlotHeightPx}
                leftOffset="clamp(72px, 5vw, 84px)"
                showClosingEndLabel={true}
              />
              {morningSlots.map((hour, hIndex) => {
                const slotStartMin = calcSlotStartMin(hour);
                const meta = slotRenderMetaMap.get(`${chair.id}_${slotStartMin}`);
                if (meta?.skipCell) return null;
                const cellData = meta?.cellData ?? emptyCellData;
                const unrenderedContinuing =
                  meta?.unrenderedContinuing ?? EMPTY_APPOINTMENTS;
                const activeAppts =
                  cellData.cellAppointments.length > 0
                    ? cellData.cellAppointments
                    : unrenderedContinuing;
                return (
                  <AppointmentTimeSlotCell
                    key={`morning-slot-${chair.id}-${hour}`}
                    hour={hour}
                    hIndex={hIndex}
                    chair={chair}
                    chairIndex={0}
                    slotsList={morningSlots}
                    isLastCol={true}
                    colIndex={2}
                    cellData={cellData}
                    unrenderedContinuing={unrenderedContinuing}
                    scopedHoveredApptId={resolveCellScopedInteractionId(props.hoveredApptId, activeAppts)}
                    scopedActiveMenuApptId={resolveCellScopedInteractionId(props.activeMenuApptId, activeAppts)}
                    scopedActiveStatusPickerApptId={resolveCellScopedInteractionId(props.activeStatusPickerApptId, activeAppts)}
                    onSlotDrop={handleSlotDrop}
                    effectiveDensityMode={effectiveDensityMode}
                    props={stableTrackProps}
                  />
                );
              })}
            </div>
          </div>

          {/* Evening Shift (14:00 — 20:00) */}
          <div className="schedule-shift-subtrack flex flex-col min-w-0">
            <div className="schedule-shift-subbar schedule-shift-subbar-evening">
              <span className="flex items-center gap-1">
                <Moon size={12} className="text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
                <span>{formatShiftHeaderLabel(eveningSlots, props.gridStep, "evening")}</span>
              </span>
              <span className="text-[11px] text-[var(--muted)] font-normal">
                Шаг {props.gridStep} мин
              </span>
            </div>
            <div
              className="schedule-grid-container grid min-w-full relative"
              style={{
                gridTemplateColumns: "clamp(72px, 5vw, 84px) 1fr",
                gridTemplateRows: `repeat(${eveningSlots.length}, ${baseSlotHeightPx}px)`,
              }}
            >
              <ContinuousTrackGridlines slots={eveningSlots} chairCount={1} />
              <ScheduleTimeAxisAndIndicator
                timeSlots={eveningSlots}
                gridStep={props.gridStep}
                dateKey={props.dateKey}
                timezone={props.timezone}
                baseSlotHeightPx={baseSlotHeightPx}
                leftOffset="clamp(72px, 5vw, 84px)"
                showClosingEndLabel={true}
              />
              {eveningSlots.map((hour, hIndex) => {
                const slotStartMin = calcSlotStartMin(hour);
                const meta = slotRenderMetaMap.get(`${chair.id}_${slotStartMin}`);
                if (meta?.skipCell) return null;
                const cellData = meta?.cellData ?? emptyCellData;
                const unrenderedContinuing =
                  meta?.unrenderedContinuing ?? EMPTY_APPOINTMENTS;
                const activeAppts =
                  cellData.cellAppointments.length > 0
                    ? cellData.cellAppointments
                    : unrenderedContinuing;
                return (
                  <AppointmentTimeSlotCell
                    key={`evening-slot-${chair.id}-${hour}`}
                    hour={hour}
                    hIndex={hIndex}
                    chair={chair}
                    chairIndex={0}
                    slotsList={eveningSlots}
                    isLastCol={true}
                    colIndex={2}
                    cellData={cellData}
                    unrenderedContinuing={unrenderedContinuing}
                    scopedHoveredApptId={resolveCellScopedInteractionId(props.hoveredApptId, activeAppts)}
                    scopedActiveMenuApptId={resolveCellScopedInteractionId(props.activeMenuApptId, activeAppts)}
                    scopedActiveStatusPickerApptId={resolveCellScopedInteractionId(props.activeStatusPickerApptId, activeAppts)}
                    onSlotDrop={handleSlotDrop}
                    effectiveDensityMode={effectiveDensityMode}
                    props={stableTrackProps}
                  />
                );
              })}
            </div>
          </div>
        </div>
      </>
    );
  }

  // Multi-chair panoramic grid (all chairs side by side 1fr 1fr ...)
  return (
    <>
      <DecoupledDragGhost />
      {nightNoticeNode}
      <div
        className="schedule-grid-container grid min-w-full relative"
        style={{
          minWidth:
            props.effectiveChairs.length > 1
              ? `${Math.max(308, 132 + props.effectiveChairs.length * 180)}px`
              : undefined,
          gridTemplateColumns: `clamp(124px, 8.6vw, 132px) repeat(${props.effectiveChairs.length}, minmax(180px, 1fr))`,
          gridTemplateRows: `repeat(${props.timeSlots.length}, ${baseSlotHeightPx}px)`,
        }}
      >
        {/* 0. Continuous Background Gridlines (solid hour lines, dashed half-hour lines, vertical chair borders) */}
        <ContinuousTrackGridlines
          slots={props.timeSlots}
          chairCount={props.effectiveChairs.length}
        />

        {/* 1 & 3. Isolated Time Axis + Current-Time Anchor (30s tick never touches grid cells/cards) */}
        <ScheduleTimeAxisAndIndicator
          timeSlots={props.timeSlots}
          gridStep={props.gridStep}
          dateKey={props.dateKey}
          timezone={props.timezone}
          baseSlotHeightPx={baseSlotHeightPx}
          leftOffset="clamp(124px, 8.6vw, 132px)"
        />

        {/* 2. Chair Grid Cells (Columns 2 .. effectiveChairs.length + 1) */}
        {props.timeSlots.map((hour, hIndex) => {
          const slotStartMin = calcSlotStartMin(hour);
          return props.effectiveChairs.map((chair, chairIndex) => {
            const colIndex = chairIndex + 2;
            const isLastCol = chairIndex === props.effectiveChairs.length - 1;
            const meta = slotRenderMetaMap.get(`${chair.id}_${slotStartMin}`);
            if (meta?.skipCell) return null;
            const cellData = meta?.cellData ?? emptyCellData;
            const unrenderedContinuing =
              meta?.unrenderedContinuing ?? EMPTY_APPOINTMENTS;
            const activeAppts =
              cellData.cellAppointments.length > 0
                ? cellData.cellAppointments
                : unrenderedContinuing;
            return (
              <AppointmentTimeSlotCell
                key={`panoramic-slot-${chair.id}-${hour}`}
                hour={hour}
                hIndex={hIndex}
                chair={chair}
                chairIndex={chairIndex}
                slotsList={props.timeSlots}
                isLastCol={isLastCol}
                colIndex={colIndex}
                cellData={cellData}
                unrenderedContinuing={unrenderedContinuing}
                scopedHoveredApptId={resolveCellScopedInteractionId(props.hoveredApptId, activeAppts)}
                scopedActiveMenuApptId={resolveCellScopedInteractionId(props.activeMenuApptId, activeAppts)}
                scopedActiveStatusPickerApptId={resolveCellScopedInteractionId(props.activeStatusPickerApptId, activeAppts)}
                onSlotDrop={handleSlotDrop}
                effectiveDensityMode={effectiveDensityMode}
                props={stableTrackProps}
              />
            );
          });
        })}
      </div>
    </>
  );
}
