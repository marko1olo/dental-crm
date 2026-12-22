import React, { memo } from "react";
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
import { DenteButton } from "../../../ui";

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
        <DenteButton
          type="button"
          variant="ghost"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(mBlock.id);
          }}
          className="rounded-md hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
          title="Удалить резерв времени"
          aria-label="Удалить резерв времени"
          data-testid={`btn-remove-reservation-${chairId}`}
          leftIcon={<X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
        />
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
      <DenteButton
        type="button"
        variant="ghost"
        size="sm"
        onClick={(e) => {
          e.stopPropagation();
          onRemove(mBlock.id);
        }}
        className="pointer-events-auto rounded-lg text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
        title="Удалить технический перерыв"
        aria-label="Удалить технический перерыв"
        data-testid={`btn-remove-maintenance-${chairId}`}
        leftIcon={<X size={13} />}
      />
    </div>
  );
}

export const TrackAppointmentCard = memo(function TrackAppointmentCard({
  appointment,
  chair,
  isNearBottom,
  isNearRightEdge,
  effectiveDensityMode,
  topOffsetPx = 0,
  isHovered,
  isStatusPickerOpen,
  isMenuOpen,
  props,
}: {
  appointment: Appointment;
  chair: ScheduleChairSlotItem;
  isNearBottom: boolean;
  isNearRightEdge: boolean;
  effectiveDensityMode: ScheduleDensityMode;
  topOffsetPx?: number | undefined;
  isHovered?: boolean | undefined;
  isStatusPickerOpen?: boolean | undefined;
  isMenuOpen?: boolean | undefined;
  props: ScheduleAppointmentTrackProps;
}) {
  const baseSlotHeightPx = calcBaseSlotHeightPx(props.gridStep);
  const rawDuration = appointment.startsAt && appointment.endsAt
    ? Math.round((Date.parse(appointment.endsAt) - Date.parse(appointment.startsAt)) / 60000)
    : 30;
  const durationMin = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 30;
  const exactCardHeightPx = Math.max(46, Math.round((durationMin / (props.gridStep || 30)) * baseSlotHeightPx) - 4);
  const effectiveIsHovered = isHovered ?? props.hoveredApptId === appointment.id;
  const effectiveIsStatusPickerOpen =
    isStatusPickerOpen ?? props.activeStatusPickerApptId === appointment.id;
  const effectiveIsMenuOpen = isMenuOpen ?? props.activeMenuApptId === appointment.id;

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
      isHovered={effectiveIsHovered}
      isStatusPickerOpen={effectiveIsStatusPickerOpen}
      isMenuOpen={effectiveIsMenuOpen}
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
});
