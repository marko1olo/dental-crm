import React from "react";
import { Clock, Plus, Zap } from "lucide-react";
import { getWorkplaceChairPalette } from "@dental/shared";
import type { ScheduleDensityMode } from "../../useScheduleState";
import type { ScheduleAppointmentTrackProps, SlotCellData } from "./types";
import { calcAppointmentsSpan, calcBaseSlotHeightPx, calcSlotStartMin } from "./appointmentTrackUtils";
import {
  ChairMaintenanceCard,
  TrackAppointmentCard,
} from "./AppointmentTrackCardOverlay";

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
  renderedApptIds: Set<string>;
  onSlotDrop: (e: React.DragEvent, chair: ScheduleChairSlotItem, hour: string) => void;
  effectiveDensityMode: ScheduleDensityMode;
  props: ScheduleAppointmentTrackProps;
}

export function AppointmentTimeSlotCell({
  hour,
  hIndex,
  chair,
  chairIndex,
  slotsList,
  isLastCol,
  colIndex,
  cellData,
  renderedApptIds,
  onSlotDrop,
  effectiveDensityMode,
  props,
}: AppointmentTimeSlotCellProps) {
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
    for (const a of cellAppointments) {
      renderedApptIds.add(a.id);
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
        props.hoveredApptId === a.id ||
        props.activeMenuApptId === a.id ||
        props.activeStatusPickerApptId === a.id,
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
              props={props}
            />
          );
        })}
      </div>
    );
  }

  // Case B: Continuing appointment check
  const unrenderedContinuing = continuingAppointments.filter(
    (cA) => !renderedApptIds.has(cA.id),
  );
  if (continuingAppointments.length > 0 && unrenderedContinuing.length === 0) {
    return null;
  }

  if (unrenderedContinuing.length > 0) {
    for (const a of unrenderedContinuing) {
      renderedApptIds.add(a.id);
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
        props.hoveredApptId === a.id ||
        props.activeMenuApptId === a.id ||
        props.activeStatusPickerApptId === a.id,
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
    props.dashboard?.clinicSettings?.staff?.find((m) => m.id === slotDocId)
      ?.fullName ||
    props.effectiveChairAssignments[chair.id]?.doctorName ||
    undefined;

  const isEmergencyBuffer = props.emergencyReserveSlots.some((r) => {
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
        <button
          type="button"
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
          className="schedule-slot-hatched schedule-slot--off-duty w-full h-full min-h-[36px] rounded-xl border border-dashed border-[var(--line)] flex items-center justify-center gap-1.5 px-3 cursor-pointer transition-colors"
          title={`Вне смены врача (${hour}–${endRangeStr}, ${chair.name}). Нажмите для ручной записи`}
          aria-label={`Вне графика врача ${hour}–${endRangeStr}, кресло ${chair.name}`}
          data-testid={`btn-slot-${chair.id}-${hour.replace(":", "")}`}
        >
          <Clock size={12} className="opacity-60 shrink-0 text-[var(--muted)]" />
          <span className="text-[11px] font-medium text-[var(--muted)]">
            {offDutySpan >= slotsList.length - 1
              ? "Нет смены"
              : `Вне смены · ${hour}–${endRangeStr}`}
          </span>
        </button>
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
        <button
          type="button"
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
          className="w-full h-full min-h-[30px] sm:min-h-[32px] rounded-lg border border-dashed border-amber-500/70 bg-amber-500/10 hover:bg-amber-500/20 text-amber-900 dark:text-amber-200 flex items-center justify-center gap-1.5 px-2 cursor-pointer transition-all shadow-2xs"
          title={`Экстренный резерв (срочно): ${hour} (${chair.name}). Буфер 30 мин для пациентов с острой болью`}
          aria-label={`Экстренный резерв на ${hour}, кресло ${chair.name}. Буфер 30 минут для пациентов с острой болью`}
          data-testid="schedule-emergency-buffer-slot"
        >
          <Zap
            size={13}
            className="text-amber-600 dark:text-amber-400 shrink-0"
          />
          <span className="text-[11px] font-bold whitespace-nowrap shrink-0">
            Острая боль • Резерв ({hour})
          </span>
        </button>
      ) : isOffDuty ? (
        <button
          type="button"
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
          className="schedule-slot-hatched schedule-slot--off-duty w-full h-full min-h-[30px] sm:min-h-[32px] rounded-lg border border-dashed border-[var(--line)] bg-[var(--paper-soft)]/40 hover:bg-[var(--paper-soft)] flex items-center justify-center gap-1 px-2 cursor-pointer transition-colors"
          title={`Вне графика смены врача на ${hour} (${chair.name}). Нажмите для записи`}
          aria-label={`Вне графика врача на ${hour}, кресло ${chair.name}`}
          data-testid={`btn-slot-${chair.id}-${hour.replace(":", "")}`}
        >
          <Clock size={11} className="opacity-50 shrink-0" />
          <span className="text-[10px] text-[var(--muted)]">
            Вне смены ({hour})
          </span>
        </button>
      ) : (
        <button
          type="button"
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
          className="schedule-empty-slot-btn group w-full h-full min-h-0 rounded-md bg-transparent flex items-center justify-center gap-1 px-2 cursor-pointer transition-colors"
          title={`Записать на ${hour} (${chair.name})`}
          aria-label={`Свободно на ${hour}, кресло ${chair.name}. Нажмите для быстрой записи`}
          data-testid={`btn-slot-${chair.id}-${hour.replace(":", "")}`}
          data-tour="schedule-slot"
        >
          <Plus
            size={12}
            className="text-[var(--primary)] opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity shrink-0"
          />
          <span className="text-[11px] font-semibold whitespace-nowrap shrink-0 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 text-[var(--primary)] transition-opacity">
            + {hour} · Записать
          </span>
        </button>
      )}
    </div>
  );
}
