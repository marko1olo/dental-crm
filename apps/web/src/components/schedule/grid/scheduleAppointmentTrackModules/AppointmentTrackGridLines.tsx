import React from "react";
import { Moon, Sun } from "lucide-react";
import { DecoupledDragGhost } from "../DecoupledDragGhost";
import type {
  ScheduleAppointmentTrackProps,
  AppointmentTrackController,
} from "./types";
import {
  DEFAULT_EMPTY_SLOT_CELL_DATA,
  calcSlotStartMin,
} from "./appointmentTrackUtils";
import { AppointmentTimeSlotCell } from "./AppointmentTimeSlotCell";
import { ScheduleCurrentTimeIndicator, getCurrentTimeInfo } from "../ScheduleCurrentTimeIndicator";

export interface AppointmentTrackGridLinesProps {
  props: ScheduleAppointmentTrackProps;
  controller: AppointmentTrackController;
}

function isNearActiveTimeLabel(
  slotHour: string,
  activeMinutes: number | null,
  gridStep: number,
  baseSlotHeightPx: number,
): boolean {
  if (activeMinutes === null || gridStep <= 0) return false;
  const [hStr, mStr] = slotHour.split(":");
  const slotMin = Number.parseInt(hStr || "0", 10) * 60 + Number.parseInt(mStr || "0", 10);
  const minuteDiff = Math.abs(slotMin - activeMinutes);
  const pixelDistance = (minuteDiff / gridStep) * baseSlotHeightPx;
  return minuteDiff <= 12 || (minuteDiff <= 16 && pixelDistance < 28);
}

function renderTimeAxisCell(
  hour: string,
  hIndex: number,
  gridStep: 15 | 30 | 60,
  baseSlotHeightPx: number,
  activeMinutes: number | null,
) {
  const isWholeHour = hour.endsWith(":00");
  const isHalfHour = hour.endsWith(":30");
  const showVisibleLabel =
    (isWholeHour || (gridStep <= 30 && isHalfHour)) &&
    !isNearActiveTimeLabel(hour, activeMinutes, gridStep, baseSlotHeightPx);

  return (
    <div
      key={`time-${hour}`}
      data-slot-index={hIndex}
      data-testid={`schedule-time-label-${hour.replace(":", "")}`}
      className="schedule-time-label relative pr-3 text-right border-r border-[var(--line)] sticky left-0 z-10 bg-[var(--paper)] select-none flex items-start justify-end"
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
    </div>
  );
}

function renderContinuousTrackGridlines(
  slots: readonly string[],
  chairCount: number,
) {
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
}

export function AppointmentTrackGridLines({
  props,
  controller,
}: AppointmentTrackGridLinesProps) {
  const renderedApptIds = new Set<string>();
  const timeInfo = getCurrentTimeInfo(props.dateKey, props.timezone);
  const activeMinutes = timeInfo.isToday ? timeInfo.currentTotalMinutes : null;
  const {
    canSplitShift,
    morningSlots,
    eveningSlots,
    baseSlotHeightPx,
    effectiveDensityMode,
    handleSlotDrop,
  } = controller;

  if (canSplitShift) {
    const chair = props.effectiveChairs[0] ?? { id: "chair-1", name: "Кресло 1" };
    return (
      <>
        <DecoupledDragGhost />
        <div
          className="schedule-split-day-track grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--line)] border-b border-[var(--line)] bg-[var(--paper)]"
          data-testid="schedule-split-day-track"
        >
          {/* Morning Shift (08:00 — 14:00) */}
          <div className="schedule-shift-subtrack flex flex-col min-w-0">
            <div className="schedule-shift-header schedule-shift-header-morning">
              <span className="flex items-center gap-1.5">
                <Sun size={14} className="text-amber-600 dark:text-amber-400 shrink-0" />
                <span>1-я смена / Утро (08:00 — 14:00)</span>
              </span>
              <span className="text-[11px] text-[var(--muted)] font-medium">
                {morningSlots.length} слотов · {props.gridStep} мин
              </span>
            </div>
            <div
              className="schedule-grid-container grid min-w-full relative"
              style={{
                gridTemplateColumns: "clamp(72px, 5vw, 84px) 1fr",
                gridTemplateRows: `repeat(${morningSlots.length}, ${baseSlotHeightPx}px)`,
              }}
            >
              {renderContinuousTrackGridlines(morningSlots, 1)}
              {morningSlots.map((hour, hIndex) =>
                renderTimeAxisCell(hour, hIndex, props.gridStep, baseSlotHeightPx, activeMinutes),
              )}
              {morningSlots.map((hour, hIndex) => {
                const slotStartMin = calcSlotStartMin(hour);
                const cellData =
                  props.chairSlotCellMap.get(`${chair.id}_${slotStartMin}`) ??
                  props.EMPTY_SLOT_CELL_DATA ??
                  DEFAULT_EMPTY_SLOT_CELL_DATA;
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
                    renderedApptIds={renderedApptIds}
                    onSlotDrop={handleSlotDrop}
                    effectiveDensityMode={effectiveDensityMode}
                    props={props}
                  />
                );
              })}
              <ScheduleCurrentTimeIndicator
                timeSlots={morningSlots}
                gridStep={props.gridStep}
                dateKey={props.dateKey}
                timezone={props.timezone}
                baseSlotHeightPx={baseSlotHeightPx}
                leftOffset="clamp(72px, 5vw, 84px)"
              />
            </div>
          </div>

          {/* Evening Shift (14:00 — 20:00) */}
          <div className="schedule-shift-subtrack flex flex-col min-w-0">
            <div className="schedule-shift-header schedule-shift-header-evening">
              <span className="flex items-center gap-1.5">
                <Moon size={14} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>2-я смена / Вечер (14:00 — 20:00)</span>
              </span>
              <span className="text-[11px] text-[var(--muted)] font-medium">
                {eveningSlots.length} слотов · {props.gridStep} мин
              </span>
            </div>
            <div
              className="schedule-grid-container grid min-w-full relative"
              style={{
                gridTemplateColumns: "clamp(72px, 5vw, 84px) 1fr",
                gridTemplateRows: `repeat(${eveningSlots.length}, ${baseSlotHeightPx}px)`,
              }}
            >
              {renderContinuousTrackGridlines(eveningSlots, 1)}
              {eveningSlots.map((hour, hIndex) =>
                renderTimeAxisCell(hour, hIndex, props.gridStep, baseSlotHeightPx, activeMinutes),
              )}
              {eveningSlots.map((hour, hIndex) => {
                const slotStartMin = calcSlotStartMin(hour);
                const cellData =
                  props.chairSlotCellMap.get(`${chair.id}_${slotStartMin}`) ??
                  props.EMPTY_SLOT_CELL_DATA ??
                  DEFAULT_EMPTY_SLOT_CELL_DATA;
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
                    renderedApptIds={renderedApptIds}
                    onSlotDrop={handleSlotDrop}
                    effectiveDensityMode={effectiveDensityMode}
                    props={props}
                  />
                );
              })}
              <ScheduleCurrentTimeIndicator
                timeSlots={eveningSlots}
                gridStep={props.gridStep}
                dateKey={props.dateKey}
                timezone={props.timezone}
                baseSlotHeightPx={baseSlotHeightPx}
                leftOffset="clamp(72px, 5vw, 84px)"
              />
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
      <div
        className="schedule-grid-container grid min-w-full relative"
        style={{
          minWidth:
            props.effectiveChairs.length > 1
              ? `${Math.max(296, 120 + props.effectiveChairs.length * 180)}px`
              : undefined,
          gridTemplateColumns: `clamp(112px, 8vw, 120px) repeat(${props.effectiveChairs.length}, minmax(180px, 1fr))`,
          gridTemplateRows: `repeat(${props.timeSlots.length}, ${baseSlotHeightPx}px)`,
        }}
      >
        {/* 0. Continuous Background Gridlines (solid hour lines, dashed half-hour lines, vertical chair borders) */}
        {renderContinuousTrackGridlines(props.timeSlots, props.effectiveChairs.length)}

        {/* 1. Time Column Labels (Column 1 — crisp whole-hour & half-hour markers aligned to slot line) */}
        {props.timeSlots.map((hour, hIndex) =>
          renderTimeAxisCell(hour, hIndex, props.gridStep, baseSlotHeightPx, activeMinutes),
        )}

        {/* 2. Chair Grid Cells (Columns 2 .. effectiveChairs.length + 1) */}
        {props.timeSlots.map((hour, hIndex) => {
          const slotStartMin = calcSlotStartMin(hour);
          return props.effectiveChairs.map((chair, chairIndex) => {
            const colIndex = chairIndex + 2;
            const isLastCol = chairIndex === props.effectiveChairs.length - 1;
            const cellData =
              props.chairSlotCellMap.get(`${chair.id}_${slotStartMin}`) ??
              props.EMPTY_SLOT_CELL_DATA ??
              DEFAULT_EMPTY_SLOT_CELL_DATA;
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
                renderedApptIds={renderedApptIds}
                onSlotDrop={handleSlotDrop}
                effectiveDensityMode={effectiveDensityMode}
                props={props}
              />
            );
          });
        })}

        {/* 3. DENTE Realtime Schedule Timeline Indicator */}
        <ScheduleCurrentTimeIndicator
          timeSlots={props.timeSlots}
          gridStep={props.gridStep}
          dateKey={props.dateKey}
          timezone={props.timezone}
          baseSlotHeightPx={baseSlotHeightPx}
          leftOffset="clamp(112px, 8vw, 120px)"
        />
      </div>
    </>
  );
}
