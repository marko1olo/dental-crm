import React from "react";
import { Clock, Lock, X } from "lucide-react";
import type { Appointment, Dashboard } from "@dental/shared";
import { GridAppointmentCard } from "../../AppointmentGridCard";
import type { ChairMaintenanceBlock } from "../../../../utils/scheduleCollisionUtils";
import type { ScheduleDensityMode } from "../../useScheduleState";
import type { ScheduleAppointmentTrackProps } from "./types";
import type { ScheduleChairSlotItem } from "./AppointmentTimeSlotCell";
import {
  calcBaseSlotHeightPx,
  calcMaintenanceDuration,
  getMaintenanceReasonLabel,
} from "./appointmentTrackUtils";

export function ChairMaintenanceCard({
  mBlock,
  chairId,
  onRemove,
}: {
  mBlock: ChairMaintenanceBlock;
  chairId: string;
  onRemove: (id: string) => void;
}) {
  const mReasonLabel = mBlock.note?.trim() || getMaintenanceReasonLabel(mBlock);
  const mDuration = calcMaintenanceDuration(mBlock);

  if (mBlock.isReservation) {
    const hatchVariant =
      mBlock.hatchingStyle === "diagonal_red"
        ? "schedule-reservation-hatched--red"
        : mBlock.hatchingStyle === "diagonal_amber"
          ? "schedule-reservation-hatched--amber"
          : "";

    return (
      <div
        key={mBlock.id}
        className={`w-full p-2 rounded-xl text-xs text-[var(--ink)] flex items-center justify-between gap-1.5 select-none z-10 schedule-reservation-hatched ${hatchVariant}`}
        data-testid={`chair-reservation-block-${chairId}`}
      >
        <div className="flex items-center gap-1.5 truncate min-w-0">
          <Lock className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
          <span className="truncate font-medium">
            {mReasonLabel} ({mDuration} мин)
          </span>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(mBlock.id);
          }}
          className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer shrink-0 transition-colors"
          title="Удалить резерв времени"
          aria-label="Удалить резерв времени"
          data-testid={`btn-remove-reservation-${chairId}`}
        >
          <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div
      key={mBlock.id}
      className="w-full p-2 rounded-xl text-xs text-[var(--ink)] flex items-center justify-between pointer-events-none select-none z-10 schedule-reservation-hatched schedule-reservation-hatched--amber"
      data-testid={`chair-maintenance-block-${chairId}`}
    >
      <div className="flex items-center gap-1.5 truncate min-w-0">
        <Clock
          size={12}
          className="text-amber-600 dark:text-amber-400 shrink-0"
        />
        <span className="truncate">
          {mReasonLabel} ({mDuration} мин)
        </span>
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onRemove(mBlock.id);
        }}
        className="p-1 rounded-lg hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 cursor-pointer shrink-0 pointer-events-auto"
        title="Удалить технический перерыв"
        aria-label="Удалить технический перерыв"
        data-testid={`btn-remove-maintenance-${chairId}`}
      >
        <X size={13} />
      </button>
    </div>
  );
}

export function TrackAppointmentCard({
  appointment,
  chair,
  isNearBottom,
  isNearRightEdge,
  effectiveDensityMode,
  topOffsetPx = 0,
  props,
}: {
  appointment: Appointment;
  chair: ScheduleChairSlotItem;
  isNearBottom: boolean;
  isNearRightEdge: boolean;
  effectiveDensityMode: ScheduleDensityMode;
  topOffsetPx?: number | undefined;
  props: ScheduleAppointmentTrackProps;
}) {
  const baseSlotHeightPx = calcBaseSlotHeightPx(props.gridStep);
  const rawDuration = appointment.startsAt && appointment.endsAt
    ? Math.round((Date.parse(appointment.endsAt) - Date.parse(appointment.startsAt)) / 60000)
    : 30;
  const durationMin = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 30;
  const exactCardHeightPx = Math.max(46, Math.round((durationMin / (props.gridStep || 30)) * baseSlotHeightPx) - 4);

  return (
    <div
      className="relative z-[12] w-full shrink-0 rounded-lg bg-[var(--paper)]"
      style={{
        marginTop: topOffsetPx > 0 ? `${topOffsetPx}px` : undefined,
        height: `${exactCardHeightPx}px`,
      }}
    >
      <GridAppointmentCard
      key={appointment.id}
      densityMode={effectiveDensityMode}
      gridStep={props.gridStep}
      baseSlotHeightPx={baseSlotHeightPx}
      exactCardHeightPx={exactCardHeightPx}
      appointment={appointment}
      chair={chair}
      effectiveChairs={props.effectiveChairs}
      doctors={props.doctors}
      patientLookupMap={props.patientLookupMap}
      staffLookupMap={props.staffLookupMap}
      labOrderLookupMap={props.labOrderLookupMap}
      collisionMap={props.collisionMap}
      patientNameFn={props.patientName}
      getPatientName={props.patientName}
      dashboard={props.dashboard}
      timezone={props.timezone}
      toDateTimeLocalValue={props.toDateTimeLocalValue}
      appointmentLabels={props.appointmentLabels}
      isHovered={props.hoveredApptId === appointment.id}
      isStatusPickerOpen={props.activeStatusPickerApptId === appointment.id}
      isMenuOpen={props.activeMenuApptId === appointment.id}
      isNearBottom={isNearBottom}
      isNearRightEdge={isNearRightEdge}
      onAppointmentClick={props.onAppointmentClick}
      onAppointmentDoubleClick={props.onAppointmentDoubleClick}
      onSelectMobileAppt={props.handleSelectMobileAppt}
      onQuickStatusChange={props.onQuickStatusChange}
      onAdjustDuration={props.handleAdjustAppointmentDuration}
      onShiftLateness={props.handleShiftAppointmentLateness}
      onReassignChair={props.handleReassignAppointmentChair}
      onReassignDoctor={props.handleReassignAppointmentDoctor}
      onFreeSlotToWaitlist={props.handleFreeSlotToWaitlist}
      onMouseEnter={props.handleAppointmentMouseEnter}
      onMouseLeave={props.handleAppointmentMouseLeave}
      onKeepHovered={props.handleKeepHovered}
      onToggleStatusPicker={props.handleToggleStatusPicker}
      onToggleMenu={props.handleToggleMenu}
      onCloseStatusPicker={props.handleCloseStatusPicker}
      onCloseMenu={props.handleCloseMenu}
    />
    </div>
  );
}
