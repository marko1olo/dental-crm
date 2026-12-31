import React, { memo } from "react";
import { Clock, Plus, Zap } from "lucide-react";
import { type Appointment, getWorkplaceChairPalette } from "@dental/shared";
import type { ScheduleDensityMode } from "../../useScheduleState";
import type { ScheduleAppointmentTrackProps, SlotCellData } from "./types";
import { calcAppointmentsSpan, calcBaseSlotHeightPx, calcSlotStartMin } from "./appointmentTrackUtils";
import {
  ChairMaintenanceCard,
  TrackAppointmentCard,
} from "./AppointmentTrackCardOverlay";
import { DenteButton } from "../../../ui";

export interface ScheduleChairSlotItem {
  id: string;
  name: string;
  color?: string | null | undefined;
  colorId?: string | number | undefined;
  isActive?: boolean | undefined;
  active?: boolean | undefined;
  [key: string]: unknown;
}

interface SlotCustomCssVars extends React.CSSProperties {
  "--slot-position"?: number;
  "--slot-size"?: number;
  "--slot-step"?: number;
}

export interface AppointmentTimeSlotCellProps {
  hour: string;
  hIndex: number;
  chair: ScheduleChairSlotItem;
  chairIndex: number;
  slotsList: string[];
  isLastCol: boolean;
  colIndex: number;
  cellData: SlotCellData;
  renderedApptIds?: Set<string> | undefined;
  unrenderedContinuing?: Appointment[] | undefined;
  scopedHoveredApptId?: string | null | undefined;
  scopedActiveMenuApptId?: string | null | undefined;
  scopedActiveStatusPickerApptId?: string | null | undefined;
  onSlotDrop: (e: React.DragEvent, chair: ScheduleChairSlotItem, hour: string) => void;
  effectiveDensityMode: ScheduleDensityMode;
  props: ScheduleAppointmentTrackProps;
}

export const AppointmentTimeSlotCell = memo(function AppointmentTimeSlotCell({
  hour,
  hIndex,
  chair,
  chairIndex,
  slotsList,
  isLastCol,
  colIndex,
  cellData,
  renderedApptIds,
  unrenderedContinuing: precomputedUnrenderedContinuing,
  scopedHoveredApptId,
  scopedActiveMenuApptId,
  scopedActiveStatusPickerApptId,
  onSlotDrop,
  effectiveDensityMode,
  props,
}: AppointmentTimeSlotCellProps) {
  const effectiveHoveredApptId =
    scopedHoveredApptId !== undefined ? scopedHoveredApptId : props.hoveredApptId;
  const effectiveActiveMenuApptId =
    scopedActiveMenuApptId !== undefined ? scopedActiveMenuApptId : props.activeMenuApptId;
  const effectiveActiveStatusPickerApptId =
    scopedActiveStatusPickerApptId !== undefined
      ? scopedActiveStatusPickerApptId
      : props.activeStatusPickerApptId;
  const rowIndex = hIndex + 1;
  const slotStartMin = calcSlotStartMin(hour);
  const baseSlotHeightPx = calcBaseSlotHeightPx(props.gridStep);
  const chairPalette = getWorkplaceChairPalette(
    chair.colorId ?? chair.id ?? chairIndex,
  );
  const { cellAppointments, continuingAppointments, cellMaintenance } = cellData;

  const computeCardOffsetPx = (appt: { startsAt?: string | null }) => {
    if (!appt.startsAt) return 0;
    const localStr = props.toDateTimeLocalValue(appt.startsAt, props.timezone);
    const hh = Number.parseInt(localStr.slice(11, 13), 10);
    const mm = Number.parseInt(localStr.slice(14, 16), 10);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return 0;
    const offsetMin = Math.max(0, Math.min(props.gridStep - 1, hh * 60 + mm - slotStartMin));
    return Math.round((offsetMin / props.gridStep) * baseSlotHeightPx);
  };

  // Case A: Appointments starting in this slot (Mandate 8e: maintenance never blocks empty slots)
  if (cellAppointments.length > 0) {
    if (renderedApptIds) {
      for (const a of cellAppointments) {
        renderedApptIds.add(a.id);
      }
    }

    const clampedSpan = calcAppointmentsSpan(
      cellAppointments,
      props.gridStep,
      slotsList.length,
      hIndex,
      slotStartMin,
      props.toDateTimeLocalValue,
      props.timezone,
    );

    const isCellHovered = cellAppointments.some(
      (a) =>
        effectiveHoveredApptId === a.id ||
        effectiveActiveMenuApptId === a.id ||
        effectiveActiveStatusPickerApptId === a.id,
    );

    const occupiedStyle: SlotCustomCssVars = {
      gridColumn: colIndex,
      gridRow: `${rowIndex} / span ${clampedSpan}`,
      zIndex: isCellHovered ? 60 : 12,
      "--slot-position": hIndex,
      "--slot-size": clampedSpan,
      "--slot-step": props.gridStep,
    };

    return (
      <div
        key={`occupied-${chair.id}-${hour}`}
        className="px-1 py-[2px] space-y-1 relative h-full flex flex-col overflow-visible"
        style={occupiedStyle}
        data-chair-id={chair.id}
        data-chair-palette={chairPalette.nameRu}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
        }}
        onDrop={(e) => onSlotDrop(e, chair, hour)}
      >
        {cellMaintenance.map((mBlock) => (
          <ChairMaintenanceCard
            key={mBlock.id}
            mBlock={mBlock}
            chairId={chair.id}
            onRemove={props.handleRemoveMaintenance}
          />
        ))}
        {cellAppointments.map((a, aIdx) => {
          const isNearBottom = hIndex >= slotsList.length - 4;
          const isNearRightEdge =
            chairIndex >= props.effectiveChairs.length - 1 &&
            props.effectiveChairs.length > 1;
          return (
            <TrackAppointmentCard
              key={a.id}
              appointment={a}
              chair={chair}
              isNearBottom={isNearBottom}
              isNearRightEdge={isNearRightEdge}
              effectiveDensityMode={effectiveDensityMode}
              topOffsetPx={aIdx === 0 && cellMaintenance.length === 0 ? computeCardOffsetPx(a) : 0}
              isHovered={effectiveHoveredApptId === a.id}
              isStatusPickerOpen={effectiveActiveStatusPickerApptId === a.id}
              isMenuOpen={effectiveActiveMenuApptId === a.id}
              props={props}
            />
          );
        })}
      </div>
    );
  }

  // Case B: Continuing appointment check
  const unrenderedContinuing =
    precomputedUnrenderedContinuing ??
    (renderedApptIds
      ? continuingAppointments.filter((cA) => !renderedApptIds.has(cA.id))
      : continuingAppointments);
  if (continuingAppointments.length > 0 && unrenderedContinuing.length === 0) {
    return null;
  }

  if (unrenderedContinuing.length > 0) {
    if (renderedApptIds) {
      for (const a of unrenderedContinuing) {
        renderedApptIds.add(a.id);
      }
    }

    const clampedSpan = calcAppointmentsSpan(
      unrenderedContinuing,
      props.gridStep,
      slotsList.length,
      hIndex,
      slotStartMin,
      props.toDateTimeLocalValue,
      props.timezone,
    );

    const isContinuingHovered = unrenderedContinuing.some(
      (a) =>
        effectiveHoveredApptId === a.id ||
        effectiveActiveMenuApptId === a.id ||
        effectiveActiveStatusPickerApptId === a.id,
    );

    const continuingStyle: SlotCustomCssVars = {
      gridColumn: colIndex,
      gridRow: `${rowIndex} / span ${clampedSpan}`,
      zIndex: isContinuingHovered ? 60 : 12,
      "--slot-position": hIndex,
      "--slot-size": clampedSpan,
      "--slot-step": props.gridStep,
    };

    return (
      <div
        key={`continuing-start-${chair.id}-${hour}`}
        className="px-1 py-[2px] space-y-1 relative h-full flex flex-col overflow-visible"
        style={continuingStyle}
        data-chair-id={chair.id}
        data-chair-palette={chairPalette.nameRu}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
        }}
        onDrop={(e) => onSlotDrop(e, chair, hour)}
      >
        {unrenderedContinuing.map((a) => {
          const isNearBottom = hIndex >= slotsList.length - 4;
          const isNearRightEdge =
            chairIndex >= props.effectiveChairs.length - 1 &&
            props.effectiveChairs.length > 1;
          return (
            <TrackAppointmentCard
              key={a.id}
              appointment={a}
              chair={chair}
              isNearBottom={isNearBottom}
              isNearRightEdge={isNearRightEdge}
              effectiveDensityMode={effectiveDensityMode}
              isHovered={effectiveHoveredApptId === a.id}
              isStatusPickerOpen={effectiveActiveStatusPickerApptId === a.id}
              isMenuOpen={effectiveActiveMenuApptId === a.id}
              props={props}
            />
          );
        })}
      </div>
    );
  }

  // Case C: Empty cell with 1-click booking & Drop handler
  const assignedDocId = props.getDoctorForChairAndHour(chair.id, hour);
  const slotDocId = assignedDocId || props.selectedDoctorId || null;
  const slotDocName =
    (slotDocId ? props.staffLookupMap?.get(slotDocId)?.fullName : undefined) ||
    props.dashboard?.clinicSettings?.staff?.find((m) => m.id === slotDocId)
      ?.fullName ||
    props.effectiveChairAssignments[chair.id]?.doctorName ||
    undefined;

  const isEmergencyBuffer = props.emergencyReserveHourSet
    ? props.emergencyReserveHourSet.has(hour.slice(0, 2))
    : props.emergencyReserveSlots.some((r) => {
        const startTime = typeof r.startTime === "string" ? r.startTime : "";
        if (!startTime) return false;
        const rHour = props.toDateTimeLocalValue(startTime, props.timezone).slice(11, 13);
        return rHour === hour.slice(0, 2);
      });

  const hasDoctorForDay = Boolean(
    props.effectiveChairAssignments[chair.id]?.doctorId,
  );
  const isOffDuty = hasDoctorForDay && !assignedDocId;

  const emptyStyle: SlotCustomCssVars = {
    gridColumn: colIndex,
    gridRow: rowIndex,
    "--slot-position": hIndex,
    "--slot-size": 1,
    "--slot-step": props.gridStep,
  };

  if (isOffDuty && cellMaintenance.length === 0) {
    // Check if previous slot was also off-duty and empty for contiguous block rendering
    const prevSlot = hIndex > 0 ? slotsList[hIndex - 1] : null;
    const prevStartMin = prevSlot
      ? Number.parseInt(prevSlot.slice(0, 2), 10) * 60 + Number.parseInt(prevSlot.slice(3, 5), 10)
      : -1;
    const prevCell = prevSlot
      ? props.chairSlotCellMap.get(`${chair.id}_${prevStartMin}`)
      : undefined;
    const prevWasEmptyOffDuty =
      prevSlot !== undefined &&
      prevSlot !== null &&
      !props.getDoctorForChairAndHour(chair.id, prevSlot) &&
      (!prevCell ||
        (prevCell.cellAppointments.length === 0 &&
          prevCell.continuingAppointments.length === 0 &&
          prevCell.cellMaintenance.length === 0));

    if (prevWasEmptyOffDuty) {
      return null;
    }

    // Count contiguous off-duty empty slots starting at hIndex
    let offDutySpan = 1;
    for (let k = hIndex + 1; k < slotsList.length; k++) {
      const nextHour = slotsList[k];
      if (!nextHour) break;
      const nextStartMin =
        Number.parseInt(nextHour.slice(0, 2), 10) * 60 +
        Number.parseInt(nextHour.slice(3, 5), 10);
      const nextCell = props.chairSlotCellMap.get(`${chair.id}_${nextStartMin}`);
      const nextIsEmpty =
        !nextCell ||
        (nextCell.cellAppointments.length === 0 &&
          nextCell.continuingAppointments.length === 0 &&
          nextCell.cellMaintenance.length === 0);
      const nextAssigned = props.getDoctorForChairAndHour(chair.id, nextHour);
      if (!nextIsEmpty || nextAssigned) break;
      offDutySpan += 1;
    }

    const endIdx = Math.min(slotsList.length - 1, hIndex + offDutySpan - 1);
    const endHourBase = slotsList[endIdx] || hour;
    const endTotalMin =
      Number.parseInt(endHourBase.slice(0, 2), 10) * 60 +
      Number.parseInt(endHourBase.slice(3, 5), 10) +
      props.gridStep;
    const endRangeStr = `${String(Math.floor(endTotalMin / 60)).padStart(2, "0")}:${String(endTotalMin % 60).padStart(2, "0")}`;

    const offDutyRangeStyle: SlotCustomCssVars = {
      ...emptyStyle,
      gridRow: `${rowIndex} / span ${offDutySpan}`,
      "--slot-size": offDutySpan,
    };

    return (
      <div
        key={`off-duty-range-${chair.id}-${hour}`}
        className="p-1 relative flex z-[3]"
        style={offDutyRangeStyle}
        data-chair-id={chair.id}
        data-chair-palette={chairPalette.nameRu}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
        }}
        onDrop={(e) => onSlotDrop(e, chair, hour)}
      >
        <DenteButton
          type="button"
          variant="ghost"
          size="sm"
          onClick={() =>
            props.onSlotClick({
              dateKey: props.dateKey,
              startTime: hour,
              chairId: chair.id,
              doctorUserId: props.selectedDoctorId || null,
              doctorName: props.selectedDoctorId
                ? props.dashboard?.clinicSettings?.staff?.find(
                    (m) => m.id === props.selectedDoctorId,
                  )?.fullName
                : undefined,
              durationMinutes: 30,
            })
          }
          className="schedule-slot-hatched schedule-slot--off-duty h-full min-h-[36px] w-full rounded-xl border border-dashed px-3"
          style={{ borderColor: "var(--line)", height: "100%", width: "100%" }}
          title={`Вне смены врача (${hour}–${endRangeStr}, ${chair.name}). Нажмите для ручной записи`}
          aria-label={`Вне графика врача ${hour}–${endRangeStr}, кресло ${chair.name}`}
          data-testid={`btn-slot-${chair.id}-${hour.replace(":", "")}`}
          leftIcon={<Clock size={12} className="shrink-0 text-[var(--muted)] opacity-60" />}
        >
          <span className="font-medium text-[var(--muted)]">
            {offDutySpan >= slotsList.length - 1
              ? "Нет смены"
              : `Вне смены · ${hour}–${endRangeStr}`}
          </span>
        </DenteButton>
      </div>
    );
  }

  void isLastCol;

  return (
    <div
      key={`empty-${chair.id}-${hour}`}
      className="p-0 min-h-0 h-full flex flex-col items-center justify-center hover:bg-[var(--primary-soft)]/30 transition-colors relative z-[2]"
      style={emptyStyle}
      data-chair-id={chair.id}
      data-chair-palette={chairPalette.nameRu}
      data-tour="schedule-slot"
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
      }}
      onDrop={(e) => onSlotDrop(e, chair, hour)}
    >
      {cellMaintenance.length > 0 && (
        <div className="w-full mb-1">
          {cellMaintenance.map((mBlock) => (
            <ChairMaintenanceCard
              key={mBlock.id}
              mBlock={mBlock}
              chairId={chair.id}
              onRemove={props.handleRemoveMaintenance}
            />
          ))}
        </div>
      )}
      {isEmergencyBuffer ? (
        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          onClick={() =>
            props.onSlotClick({
              dateKey: props.dateKey,
              startTime: hour,
              chairId: chair.id,
              doctorUserId: slotDocId,
              doctorName: slotDocName,
              durationMinutes: 30,
              reason: "Острая боль (Срочный резерв)",
            })
          }
          className="h-full min-h-[30px] w-full border-dashed border-[var(--warn-fg)]/70 bg-[var(--warn-bg)] px-2 text-[var(--warn-fg)] shadow-2xs max-md:min-h-[44px] md:min-h-[32px] hover:bg-[var(--warn-bg)]/85"
          style={{ height: "100%", width: "100%" }}
          title={`Экстренный резерв (срочно): ${hour} (${chair.name}). Буфер 30 мин для пациентов с острой болью`}
          aria-label={`Экстренный резерв на ${hour}, кресло ${chair.name}. Буфер 30 минут для пациентов с острой болью`}
          data-testid="schedule-emergency-buffer-slot"
          leftIcon={
            <Zap size={13} className="shrink-0 text-current" />
          }
        >
          <span className="shrink-0 font-bold whitespace-nowrap">
            Острая боль • Резерв ({hour})
          </span>
        </DenteButton>
      ) : isOffDuty ? (
        <DenteButton
          type="button"
          variant="ghost"
          size="sm"
          onClick={() =>
            props.onSlotClick({
              dateKey: props.dateKey,
              startTime: hour,
              chairId: chair.id,
              doctorUserId: props.selectedDoctorId || null,
              doctorName: props.selectedDoctorId
                ? props.dashboard?.clinicSettings?.staff?.find(
                    (m) => m.id === props.selectedDoctorId,
                  )?.fullName
                : undefined,
              durationMinutes: 30,
            })
          }
          className="schedule-slot-hatched schedule-slot--off-duty h-full min-h-[30px] w-full border-dashed bg-[var(--paper-soft)]/40 px-2 hover:bg-[var(--paper-soft)] max-md:min-h-[44px] md:min-h-[32px]"
          style={{ borderColor: "var(--line)", height: "100%", width: "100%" }}
          title={`Вне графика смены врача на ${hour} (${chair.name}). Нажмите для записи`}
          aria-label={`Вне графика врача на ${hour}, кресло ${chair.name}`}
          data-testid={`btn-slot-${chair.id}-${hour.replace(":", "")}`}
          leftIcon={<Clock size={11} className="shrink-0 opacity-50" />}
        >
          <span className="text-[var(--muted)]">Вне смены ({hour})</span>
        </DenteButton>
      ) : (
        <DenteButton
          type="button"
          variant="ghost"
          size="sm"
          onClick={() =>
            props.onSlotClick({
              dateKey: props.dateKey,
              startTime: hour,
              chairId: chair.id,
              doctorUserId: slotDocId,
              doctorName: slotDocName,
              durationMinutes: 30,
            })
          }
          className="schedule-empty-slot-btn group h-full min-h-0 w-full rounded-md bg-transparent px-2 hover:bg-transparent"
          style={{ height: "100%", minHeight: 0, width: "100%" }}
          title={`Записать на ${hour} (${chair.name})`}
          aria-label={`Свободно на ${hour}, кресло ${chair.name}. Нажмите для быстрой записи`}
          data-testid={`btn-slot-${chair.id}-${hour.replace(":", "")}`}
          data-tour="schedule-slot"
        >
          <span className="schedule-empty-slot-pill inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--paper)]/95 border border-[var(--primary)]/35 shadow-2xs opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
            <Plus
              size={13}
              className="shrink-0 text-[var(--primary-text)]"
              aria-hidden="true"
            />
            <span className="shrink-0 text-xs font-semibold whitespace-nowrap text-[var(--primary-text)]">
              Записать на {hour}
            </span>
          </span>
        </DenteButton>
      )}
    </div>
  );
});
