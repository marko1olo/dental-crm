import React from "react";
import { ArrowDown } from "lucide-react";
import { getWorkplaceChairPalette } from "@dental/shared";
import { DenteButton } from "../../ui";
import { ScheduleChairDoctorPopover } from "./ScheduleChairDoctorPopover";
import { ScheduleChairDutySection } from "./ScheduleChairDutySection";
import { ScheduleChairHeaderTopBar } from "./ScheduleChairHeaderTopBar";
import { ScheduleChairHeaderSelects } from "./ScheduleChairHeaderSelects";
import type { ScheduleChairHeaderProps } from "./scheduleChairHeaderTypes";
import { isPlainRecord } from "../../../utils/typeGuards";

export { type ScheduleChairHeaderProps };

interface ChairHeaderLoadStats {
  readonly appointmentsCount: number;
  readonly occupancyPercent: number;
}

function readChairLoadStats(dailyTally: unknown, chairId: string): ChairHeaderLoadStats | null {
  if (!isPlainRecord(dailyTally) || !Array.isArray(dailyTally["chairs"])) return null;
  for (const entry of dailyTally["chairs"]) {
    if (!isPlainRecord(entry) || entry["chairId"] !== chairId) continue;
    const appointmentsCount = typeof entry["appointmentsCount"] === "number" ? entry["appointmentsCount"] : 0;
    const occupancyPercent = typeof entry["occupancyPercent"] === "number" ? entry["occupancyPercent"] : 0;
    return {
      appointmentsCount: Math.max(0, Math.round(appointmentsCount)),
      occupancyPercent: Math.max(0, Math.min(100, Math.round(occupancyPercent))),
    };
  }
  return null;
}

export function ScheduleChairHeader(props: ScheduleChairHeaderProps) {
  const {
    chair, chairIndex, dailyTally, offscreenBelowHint, onJumpToOffscreenBelow,
    effectiveChairAssignments, doctors, suggestedDoctor, isSoloDoctor,
    dateKey, dashboard, isToday, currentHour, activeHeaderDoctorPopoverChairId,
    setActiveHeaderDoctorPopoverChairId, onEditChair, openAssignModal,
    handleConfirmAssignDoctor, handleUnassignDoctor, handleAssignDoctorWeek,
    handleAssignDoctorMonth, handleQuickSubstituteDoctor, handleBindDoctorToChair,
  } = props;

  const assignment = effectiveChairAssignments[chair.id];
  const hasDoctor = Boolean(assignment && assignment.doctorId);
  const isMultiShift = Boolean(
    assignment &&
    ((assignment.subShifts && assignment.subShifts.length > 1) ||
      assignment.shiftPreset === "two_shifts"),
  );
  const canInlineSingleShift = hasDoctor && !isMultiShift;
  const chairPalette = getWorkplaceChairPalette(chair.colorId ?? chair.id ?? chairIndex);
  const chairAccentColor = chair.color || chairPalette.bright_code;
  const chairLoad = readChairLoadStats(dailyTally, chair.id);

  const dutyNode = (
    <ScheduleChairDutySection
      chair={chair} assignment={assignment} hasDoctor={hasDoctor}
      isToday={isToday} currentHour={currentHour} doctors={doctors}
      suggestedDoctor={suggestedDoctor} isSoloDoctor={isSoloDoctor} dateKey={dateKey}
      openAssignModal={openAssignModal} handleConfirmAssignDoctor={handleConfirmAssignDoctor}
    />
  );

  return (
    <div
      key={chair.id}
      className={`px-2.5 pt-1 pb-2 text-xs border-r border-[var(--line)] last:border-r-0 flex flex-col justify-start gap-0.5 relative overflow-visible bg-[var(--paper-soft)] select-none @container ${
        canInlineSingleShift ? "@[560px]:flex-row @[560px]:flex-wrap @[560px]:items-center @[560px]:gap-x-2 @[560px]:gap-y-0" : ""
      }`}
      style={{ borderTop: `2px solid color-mix(in srgb, ${chairAccentColor} 45%, var(--line))` }}
      data-testid={`chair-header-${chair.id}`}
      data-chair-palette={chairPalette.nameRu}
    >
      <ScheduleChairHeaderTopBar
        chair={chair} chairAccentColor={chairAccentColor} chairPalette={chairPalette}
        doctors={doctors} hasDoctor={hasDoctor} assignment={assignment}
        chairLoad={chairLoad}
        activeHeaderDoctorPopoverChairId={activeHeaderDoctorPopoverChairId}
        setActiveHeaderDoctorPopoverChairId={setActiveHeaderDoctorPopoverChairId}
        onEditChair={onEditChair} handleConfirmAssignDoctor={handleConfirmAssignDoctor}
        inlineLayout={canInlineSingleShift}
      />

      <div className={`flex items-center gap-1 w-full min-w-0 ${canInlineSingleShift ? "@[560px]:order-2 @[560px]:w-auto @[560px]:flex-1 @[560px]:max-w-[420px]" : ""}`}>
        <ScheduleChairHeaderSelects
          chair={chair} doctors={doctors} assignment={assignment}
          openAssignModal={openAssignModal} handleBindDoctorToChair={handleBindDoctorToChair}
          handleConfirmAssignDoctor={handleConfirmAssignDoctor} handleUnassignDoctor={handleUnassignDoctor}
        />
        <div className="flex items-center gap-1 w-full min-w-0">
          {dutyNode}
        </div>
      </div>

      {chairLoad && chairLoad.occupancyPercent > 0 && (
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-[var(--line)]/40 overflow-hidden"
          aria-hidden="true"
        >
          <div
            className="h-full transition-all duration-300"
            style={{
              width: `${Math.max(4, chairLoad.occupancyPercent)}%`,
              backgroundColor: chairAccentColor,
            }}
          />
        </div>
      )}

      {offscreenBelowHint && offscreenBelowHint.count > 0 && (
        <div className="pointer-events-none absolute left-1/2 top-full mt-1.5 -translate-x-1/2 z-20">
          <DenteButton
            type="button"
            variant="secondary"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              onJumpToOffscreenBelow?.();
            }}
            leftIcon={<ArrowDown className="w-3 h-3 shrink-0" />}
            className="pointer-events-auto h-7 min-h-[28px] px-2 rounded-full text-[11px] font-medium whitespace-nowrap bg-[var(--paper)]/95 border-[var(--line)] shadow-xs text-[var(--ink-muted)] hover:text-[var(--ink)] hover:border-[var(--primary)]/50"
            data-testid={`chair-offscreen-below-hint-${chair.id}`}
            title={`Показать записи ниже в расписании (${offscreenBelowHint.firstTime})`}
          >
            {`Ниже в расписании · ${offscreenBelowHint.firstTime}`}
          </DenteButton>
        </div>
      )}

      {activeHeaderDoctorPopoverChairId === chair.id && (
        <ScheduleChairDoctorPopover
          chair={chair} doctors={doctors} assignment={assignment}
          suggestedDoctor={suggestedDoctor} hasDoctor={hasDoctor} dateKey={dateKey}
          dashboard={dashboard} onClose={() => setActiveHeaderDoctorPopoverChairId(null)}
          handleConfirmAssignDoctor={handleConfirmAssignDoctor} handleAssignDoctorWeek={handleAssignDoctorWeek}
          handleAssignDoctorMonth={handleAssignDoctorMonth}
          handleQuickSubstituteDoctor={handleQuickSubstituteDoctor}
          handleBindDoctorToChair={handleBindDoctorToChair} handleUnassignDoctor={handleUnassignDoctor}
          openAssignModal={openAssignModal}
        />
      )}
    </div>
  );
}
