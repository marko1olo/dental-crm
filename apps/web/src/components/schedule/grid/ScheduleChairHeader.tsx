import React from "react";
import { getWorkplaceChairPalette } from "@dental/shared";
import { ScheduleChairDoctorPopover } from "./ScheduleChairDoctorPopover";
import { ScheduleChairDutySection } from "./ScheduleChairDutySection";
import { ScheduleChairHeaderTopBar } from "./ScheduleChairHeaderTopBar";
import { ScheduleChairHeaderSelects } from "./ScheduleChairHeaderSelects";
import type { ScheduleChairHeaderProps } from "./scheduleChairHeaderTypes";

export { type ScheduleChairHeaderProps };

export function ScheduleChairHeader(props: ScheduleChairHeaderProps) {
  const {
    chair, chairIndex, effectiveChairAssignments, doctors, suggestedDoctor, isSoloDoctor,
    dateKey, dashboard, isToday, currentHour, activeHeaderDoctorPopoverChairId,
    setActiveHeaderDoctorPopoverChairId, onEditChair, openAssignModal,
    handleConfirmAssignDoctor, handleUnassignDoctor, handleAssignDoctorWeek,
    handleAssignDoctorMonth, handleQuickSubstituteDoctor, handleBindDoctorToChair,
  } = props;

  const assignment = effectiveChairAssignments[chair.id];
  const hasDoctor = Boolean(assignment && assignment.doctorId);
  const chairPalette = getWorkplaceChairPalette(chair.colorId ?? chair.id ?? chairIndex);
  const chairAccentColor = chair.color || chairPalette.bright_code;

  return (
    <div
      key={chair.id}
      className="px-3 pb-2 pt-1.5 text-xs border-r border-[var(--line)] last:border-r-0 flex flex-col justify-between gap-1 relative overflow-visible bg-[var(--paper-soft)] select-none"
      style={{ borderTop: `3px solid ${chairAccentColor}` }}
      data-testid={`chair-header-${chair.id}`}
      data-chair-palette={chairPalette.nameRu}
    >
      <ScheduleChairHeaderTopBar
        chair={chair} chairAccentColor={chairAccentColor} chairPalette={chairPalette}
        doctors={doctors} hasDoctor={hasDoctor} assignment={assignment}
        activeHeaderDoctorPopoverChairId={activeHeaderDoctorPopoverChairId}
        setActiveHeaderDoctorPopoverChairId={setActiveHeaderDoctorPopoverChairId}
        onEditChair={onEditChair} handleConfirmAssignDoctor={handleConfirmAssignDoctor}
      />

      <div className="flex items-center justify-between gap-1 w-full min-w-0">
        <ScheduleChairHeaderSelects
          chair={chair} doctors={doctors} assignment={assignment}
          openAssignModal={openAssignModal} handleBindDoctorToChair={handleBindDoctorToChair}
          handleConfirmAssignDoctor={handleConfirmAssignDoctor} handleUnassignDoctor={handleUnassignDoctor}
        />
        <div className="flex items-center gap-1 shrink-0 w-full">
          <ScheduleChairDutySection
            chair={chair} assignment={assignment} hasDoctor={hasDoctor}
            isToday={isToday} currentHour={currentHour} doctors={doctors}
            suggestedDoctor={suggestedDoctor} isSoloDoctor={isSoloDoctor} dateKey={dateKey}
            openAssignModal={openAssignModal} handleConfirmAssignDoctor={handleConfirmAssignDoctor}
          />
        </div>
      </div>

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
