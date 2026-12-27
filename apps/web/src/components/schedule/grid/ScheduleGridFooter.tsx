import React from "react";
import { CalendarCheck, Clock, Copy, Eye, EyeOff, PanelRight } from "lucide-react";
import type { Chair } from "@dental/shared";
import { DenteButton } from "../../ui";
import { countLabel } from "../../../lib/russianPlural";
import type { DailyScheduleTallySummary } from "../freeSlotsModules/freeSlotsTypes";

export interface ScheduleDailyTally {
  totalAppointmentsCount: number;
  clinicOccupancyPercent: number;
  totalDurationMinutes: number;
  clinicWorkdayLabel?: string | null | undefined;
  totalRevenueRub: number;
}

export interface ScheduleGridFooterProps {
  dailyTally: DailyScheduleTallySummary | ScheduleDailyTally;
  effectiveChairs: Array<Chair | { id: string; name: string; [key: string]: unknown }>;
  handleCopyWeekShiftsToNextWeek: () => void;
  showRevenue: boolean;
  handleToggleShowRevenue: () => void;
  isInspectorOpen?: boolean;
  onToggleInspector?: () => void;
}

export function ScheduleGridFooter({
  dailyTally,
  effectiveChairs,
  handleCopyWeekShiftsToNextWeek,
  showRevenue,
  handleToggleShowRevenue,
  isInspectorOpen,
  onToggleInspector,
}: ScheduleGridFooterProps) {
  return (
    <div className="px-3 py-1 rounded-b-[15px] bg-[var(--paper-soft)] border-t border-[var(--line)] flex flex-nowrap items-center justify-between gap-2 text-xs text-[var(--muted)] overflow-hidden">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink-0">
        {dailyTally.totalAppointmentsCount > 0 ? (
          <>
            <span className="font-semibold text-[var(--ink)] flex items-center gap-1.5 whitespace-nowrap">
              <CalendarCheck
                size={14}
                className="text-[var(--teal,var(--brand-primary))] shrink-0"
              />
              {`Загрузка клиники: ${countLabel(
                dailyTally.totalAppointmentsCount,
                "визит",
                "визита",
                "визитов",
              )} (${dailyTally.clinicOccupancyPercent}%)`}
            </span>
            <span className="text-[var(--muted)] hidden 2xl:inline">·</span>
            <span className="text-[var(--muted)] whitespace-nowrap hidden 2xl:inline">
              {`Общее время приема: ${Math.floor(dailyTally.totalDurationMinutes / 60)} ч ${dailyTally.totalDurationMinutes % 60} мин`}
            </span>
          </>
        ) : (
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <Clock size={13} className="text-[var(--teal)] shrink-0" />
            <span>
              {`${effectiveChairs.length} ${countLabel(
                effectiveChairs.length,
                "кресло",
                "кресла",
                "кресел",
              )} · ${dailyTally.clinicWorkdayLabel ?? "08:00–20:00"}`}
            </span>
          </span>
        )}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <DenteButton
          variant="secondary"
          size="sm"
          onClick={handleCopyWeekShiftsToNextWeek}
          className="h-7 min-h-[28px] px-2 text-[11px]"
          title="Скопировать график смен кресел на следующую неделю (+7 дней)"
          aria-label="Скопировать график на следующую неделю"
          data-testid="btn-grid-copy-next-week"
          leftIcon={<Copy />}
        >
          <span className="hidden sm:inline">На след. неделю</span>
          <span className="sm:hidden">+7 дн.</span>
        </DenteButton>
        {dailyTally.totalRevenueRub > 0 && (
          <DenteButton
            variant="secondary"
            size="sm"
            onClick={handleToggleShowRevenue}
            className="dente-money h-7 min-h-[28px] px-2 text-[11px] font-sans tabular-nums text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/20"
            title={
              showRevenue
                ? "Скрыть сумму выручки дня от пациентов (Режим приватности)"
                : "Показать выручку дня"
            }
            data-testid="btn-grid-toggle-revenue-privacy"
            aria-label="Переключить приватность выручки дня"
            leftIcon={showRevenue ? <EyeOff /> : <Eye />}
          >
            {showRevenue
              ? `${dailyTally.totalRevenueRub.toLocaleString("ru-RU")} ₽`
              : "•••••• ₽"}
          </DenteButton>
        )}
        {onToggleInspector && (
          <DenteButton
            variant="secondary"
            size="sm"
            onClick={onToggleInspector}
            className={`h-7 min-h-[28px] px-2 text-[11px] ${
              isInspectorOpen ? "text-[var(--primary)] border-[var(--primary)]/40 bg-[var(--primary-soft)]" : ""
            }`}
            title={
              isInspectorOpen
                ? "Скрыть боковую панель инспектора"
                : "Показать боковую панель инспектора"
            }
            aria-label={
              isInspectorOpen
                ? "Скрыть панель инспектора"
                : "Показать панель инспектора"
            }
            data-testid="btn-grid-toggle-inspector"
            leftIcon={<PanelRight />}
          >
            <span className="hidden sm:inline">Инспектор</span>
          </DenteButton>
        )}
      </div>
    </div>
  );
}
