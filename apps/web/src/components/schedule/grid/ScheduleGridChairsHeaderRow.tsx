import React from "react";
import type { Dashboard } from "@dental/shared";
import { ScheduleGridTimeCorner } from "./ScheduleGridToolbar";
import { ScheduleChairHeader } from "./ScheduleChairHeader";
import type { useScheduleChairDuty } from "./useScheduleChairDuty";
import type { QuickAddChairData } from "../QuickAddChairModal";
import type { ChairOffscreenBelowHint, ScheduleChairItem } from "./scheduleChairHeaderTypes";

export interface ScheduleGridChairsHeaderRowProps {
  duty: ReturnType<typeof useScheduleChairDuty>;
  interactions: {
    gridStep: 15 | 30 | 60;
    handleSetGridStep: (step: 15 | 30 | 60) => void;
    handleAddMaintenance?: ((chairId: string, reason: string, durationMinutes: number, startTimeStr?: string) => void) | undefined;
  };
  gridData: {
    dailyTally?: unknown;
  };
  dateKey: string;
  isToday: boolean;
  currentHour: number;
  dashboard: Dashboard;
  onEditChair?: ((chairData: QuickAddChairData) => void) | undefined;
  chairOffscreenBelowMap?: Readonly<Record<string, ChairOffscreenBelowHint>> | undefined;
  onJumpToChairOffscreen?: ((chairId: string) => void) | undefined;
  hideStepSelector?: boolean | undefined;
}

export function ScheduleGridChairsHeaderRow({
  duty,
  interactions,
  gridData,
  dateKey,
  isToday,
  currentHour,
  dashboard,
  onEditChair,
  chairOffscreenBelowMap,
  onJumpToChairOffscreen,
  hideStepSelector = false,
}: ScheduleGridChairsHeaderRowProps) {
  return (
    <div
      className="schedule-grid-chairs-header grid min-w-full border-b border-[var(--line)] bg-[var(--paper-soft)] sticky top-0 z-30"
      style={{
        minWidth: duty.effectiveChairs.length > 1 ? `${Math.max(308, 132 + duty.effectiveChairs.length * 180)}px` : undefined,
        gridTemplateColumns: `clamp(124px, 8.6vw, 132px) repeat(${duty.effectiveChairs.length}, minmax(180px, 1fr))`,
      }}
    >
      <ScheduleGridTimeCorner
        gridStep={interactions.gridStep}
        handleSetGridStep={interactions.handleSetGridStep}
        hideStepSelector={hideStepSelector}
      />
      {duty.effectiveChairs.map((chair, chairIndex: number) => (
        <ScheduleChairHeader
          key={chair.id}
          chair={chair}
          chairIndex={chairIndex}
          dailyTally={gridData.dailyTally}
          offscreenBelowHint={chairOffscreenBelowMap?.[chair.id] ?? null}
          onJumpToOffscreenBelow={
            onJumpToChairOffscreen ? () => onJumpToChairOffscreen(chair.id) : undefined
          }
          effectiveChairAssignments={duty.effectiveChairAssignments}
          doctors={duty.doctors}
          suggestedDoctor={duty.getSuggestedDoctorForChair(chair.id)}
          isSoloDoctor={duty.isSoloDoctor}
          dateKey={dateKey}
          dashboard={dashboard}
          isToday={isToday}
          currentHour={currentHour}
          activeHeaderDoctorPopoverChairId={duty.activeHeaderDoctorPopoverChairId}
          setActiveHeaderDoctorPopoverChairId={duty.setActiveHeaderDoctorPopoverChairId}
          onEditChair={onEditChair}
          openAssignModal={duty.openAssignModal}
          handleConfirmAssignDoctor={duty.handleConfirmAssignDoctor}
          handleUnassignDoctor={duty.handleUnassignDoctor}
          handleAssignDoctorWeek={duty.handleAssignDoctorWeek}
          handleAssignDoctorMonth={duty.handleAssignDoctorMonth}
          handleQuickSubstituteDoctor={duty.handleQuickSubstituteDoctor}
          handleBindDoctorToChair={duty.handleBindDoctorToChair}
          handleAddMaintenance={interactions.handleAddMaintenance}
        />
      ))}
    </div>
  );
}
