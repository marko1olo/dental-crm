import React from "react";
import { CalendarCheck } from "lucide-react";
import { DenteButton, DenteSegmented } from "../../ui";

export interface ScheduleDayZeroBannerProps {
  dayAppointmentsCount: number;
}

export function ScheduleDayZeroBanner({
  dayAppointmentsCount,
}: ScheduleDayZeroBannerProps) {
  if (dayAppointmentsCount > 0) return null;
  return (
    <div className="h-6 sm:h-7 min-h-[24px] max-h-7 px-2.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)] flex items-center gap-2 text-xs text-[var(--ink)]">
      <CalendarCheck
        size={12}
        className="text-[var(--teal,var(--brand-primary))] shrink-0"
        aria-hidden="true"
      />
      <span className="font-semibold text-[var(--ink)] truncate">
        На выбранный день записей пока нет.
      </span>
      <span className="text-[var(--muted)] hidden md:inline truncate">
        Нажмите на любой свободный интервал в сетке ниже для записи
        пациента.
      </span>
    </div>
  );
}

export interface ScheduleGridCompatibilityTriggersProps {
  handleOpenAddChair: () => void;
  setIsQuickAddDoctorOpen: (open: boolean) => void;
}

export function ScheduleGridCompatibilityTriggers({
  handleOpenAddChair,
  setIsQuickAddDoctorOpen,
}: ScheduleGridCompatibilityTriggersProps) {
  return (
    <div className="hidden" aria-hidden="true">
      <DenteButton
        variant="ghost"
        size="sm"
        onClick={handleOpenAddChair}
        data-testid="btn-grid-inline-add-chair"
      >
        + Кресло
      </DenteButton>
      <DenteButton
        variant="ghost"
        size="sm"
        onClick={() => setIsQuickAddDoctorOpen(true)}
        data-testid="btn-grid-quick-add-doctor"
      >
        + Врач
      </DenteButton>
    </div>
  );
}

export interface ScheduleGridTimeCornerProps {
  gridStep: 15 | 30 | 60;
  handleSetGridStep: (step: 15 | 30 | 60) => void;
}

export function ScheduleGridTimeCorner({
  gridStep,
  handleSetGridStep,
}: ScheduleGridTimeCornerProps) {
  return (
    <div className="px-1.5 h-full min-h-[64px] text-xs font-medium text-[var(--ink-muted)] border-r border-[var(--line)] flex flex-col justify-center items-center py-1 gap-1 sticky left-0 z-20 bg-[var(--paper-soft)] select-none">
      <span className="text-xs leading-snug font-bold text-[var(--ink-muted)] tracking-tight shrink-0 select-none">
        Сетка
      </span>
      <div data-testid="schedule-grid-step-selector" className="w-full max-w-[104px]">
        <DenteSegmented<"15" | "30" | "60">
          size="sm"
          fullWidth
          value={gridStep === 15 ? "15" : gridStep === 60 ? "60" : "30"}
          onChange={(val) => handleSetGridStep(val === "15" ? 15 : val === "60" ? 60 : 30)}
          ariaLabel="Шаг сетки расписания"
          className="[&_[role=tab]]:px-1 [&_[role=tab]]:h-7 [&_[role=tab]]:min-h-[28px] [&_[role=tab]]:text-[11px]"
          options={[
            { value: "15", label: "15м", testId: "btn-grid-step-15" },
            { value: "30", label: "30м", testId: "btn-grid-step-30" },
            { value: "60", label: "60м", testId: "btn-grid-step-60" },
          ]}
        />
      </div>
    </div>
  );
}
