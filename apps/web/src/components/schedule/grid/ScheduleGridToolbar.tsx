import React from "react";
import { CalendarCheck } from "lucide-react";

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
    <div style={{ display: "none" }} aria-hidden="true">
      <button
        type="button"
        onClick={handleOpenAddChair}
        style={{ minHeight: "44px", minWidth: "44px" }}
        data-testid="btn-grid-inline-add-chair"
      >
        + Кресло
      </button>
      <button
        type="button"
        onClick={() => setIsQuickAddDoctorOpen(true)}
        data-testid="btn-grid-quick-add-doctor"
      >
        + Врач
      </button>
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
    <div className="px-1.5 h-full min-h-[64px] text-xs font-medium text-[var(--muted)] border-r border-[var(--line)] flex flex-col justify-center items-center py-1 gap-1 sticky left-0 z-20 bg-[var(--paper-soft)] select-none">
      <span className="text-xs leading-snug font-bold text-[var(--muted)] tracking-tight shrink-0 select-none">
        Сетка
      </span>
      <div
        className="schedule-grid-step-segmented w-full max-w-[104px] p-0.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-row flex-nowrap items-center justify-between shrink-0 select-none gap-0.5 shadow-2xs"
        data-testid="schedule-grid-step-selector"
        role="group"
        aria-label="Шаг сетки расписания"
      >
        <button
          type="button"
          onClick={() => handleSetGridStep(15)}
          className={`schedule-grid-step-btn flex-1 min-w-[28px] min-h-[28px] h-7 px-1 rounded-md text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
            gridStep === 15 ? "active" : ""
          }`}
          data-testid="btn-grid-step-15"
          title="Масштаб сетки: 15 минут"
          aria-pressed={gridStep === 15}
        >
          15м
        </button>
        <button
          type="button"
          onClick={() => handleSetGridStep(30)}
          className={`schedule-grid-step-btn flex-1 min-w-[28px] min-h-[28px] h-7 px-1 rounded-md text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
            gridStep === 30 ? "active" : ""
          }`}
          data-testid="btn-grid-step-30"
          title="Масштаб сетки: 30 минут"
          aria-pressed={gridStep === 30}
        >
          30м
        </button>
        <button
          type="button"
          onClick={() => handleSetGridStep(60)}
          className={`schedule-grid-step-btn flex-1 min-w-[28px] min-h-[28px] h-7 px-1 rounded-md text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
            gridStep === 60 ? "active" : ""
          }`}
          data-testid="btn-grid-step-60"
          title="Масштаб сетки: 60 минут"
          aria-pressed={gridStep === 60}
        >
          60м
        </button>
      </div>
    </div>
  );
}
