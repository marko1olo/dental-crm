import { appointmentStatusSchema, type Appointment, type Dashboard } from "@dental/shared";
import React, { useMemo } from "react";
import { DenteButton } from "../../ui";
import { formatDayTitle, type ScheduleDayGroup } from "../scheduleDayGrouping";
import type { ScheduleShiftWarning } from "../ScheduleShiftAnalytics";

export type ScheduleFilterSummaryProps = {
  scheduleDateFilter: string;
  clinicToday: string;
  scheduleStatusFilter: Appointment["status"] | "all";
  scheduleDoctorFilterId: string | null;
  scheduleAssistantFilterId: string | null;
  scheduleChairFilterId: string | null;
  appointmentLabels?: Record<Appointment["status"], string> | Record<string, string> | undefined;
  dashboard?: Dashboard | null | undefined;
  visibleDayGroups?: ScheduleDayGroup<Appointment>[] | ScheduleDayGroup[] | undefined;
  scheduleOverlapCount: number;
  shiftWarnings?: Dashboard["shiftIntelligence"]["scheduleWarnings"] | null | undefined;
  resetScheduleFilters: () => void;
  setScheduleDateFilter: (date: string) => void;
  openScheduleWarning?: ((warning: ScheduleShiftWarning) => void) | undefined;
};

export function useScheduleFilterSummary(props: ScheduleFilterSummaryProps) {
  const {
    scheduleDateFilter,
    clinicToday,
    scheduleStatusFilter,
    scheduleDoctorFilterId,
    scheduleAssistantFilterId,
    scheduleChairFilterId,
    appointmentLabels,
    dashboard,
    visibleDayGroups,
    scheduleOverlapCount,
    shiftWarnings,
    resetScheduleFilters,
    setScheduleDateFilter,
    openScheduleWarning,
  } = props;

  const trimmedDateFilter = scheduleDateFilter?.trim() ?? "";
  const isWholeWeekPreset = trimmedDateFilter === "week" || trimmedDateFilter === "all";
  const isNonTodayDateFilter = Boolean(
    trimmedDateFilter && !isWholeWeekPreset && trimmedDateFilter !== clinicToday,
  );

  const activeScheduleFilterCount = [
    isNonTodayDateFilter ? scheduleDateFilter.trim() : null,
    scheduleStatusFilter !== "all" ? scheduleStatusFilter : null,
    scheduleDoctorFilterId,
    scheduleAssistantFilterId,
    scheduleChairFilterId,
  ].filter((value): value is string => Boolean(value)).length;

  const staffFullNameById = (staffId: string | null) =>
    (dashboard?.clinicSettings?.staff ?? []).find(
      (member: { id: string }) => member?.id === staffId,
    )?.fullName ?? "неизвестный сотрудник";

  const parsedStatusFilter = appointmentStatusSchema.safeParse(scheduleStatusFilter);
  const statusFilterLabel = parsedStatusFilter.success
    ? appointmentLabels?.[parsedStatusFilter.data] ?? scheduleStatusFilter
    : scheduleStatusFilter;

  const activeScheduleFilterLabels = [
    isNonTodayDateFilter
      ? `день: ${formatDayTitle(scheduleDateFilter.trim())}`
      : null,
    scheduleDoctorFilterId
      ? `врач: ${staffFullNameById(scheduleDoctorFilterId)}`
      : null,
    scheduleAssistantFilterId
      ? `ассистент: ${staffFullNameById(scheduleAssistantFilterId)}`
      : null,
    scheduleChairFilterId
      ? `кресло: ${(dashboard?.clinicSettings?.chairs ?? []).find((chair: { id: string }) => chair?.id === scheduleChairFilterId)?.name ?? "неизвестное"}`
      : null,
    scheduleStatusFilter !== "all"
      ? `только «${statusFilterLabel}»`
      : null,
  ].filter((value): value is string => Boolean(value));

  const hasSummaryContent =
    activeScheduleFilterLabels.length > 0 ||
    (activeScheduleFilterLabels.length === 0 &&
      (visibleDayGroups?.length ?? 0) > 1) ||
    scheduleOverlapCount > 0 ||
    (shiftWarnings?.length ?? 0) > 0;

  const scheduleFilterSummaryNode = useMemo(() => {
    if (!hasSummaryContent) return null;

    return (
      <div
        className="schedule-shift-summary-inline inline-flex items-center gap-1.5 flex-nowrap shrink-0"
        data-testid="schedule-shift-summary"
        aria-label="Короткая сводка смены"
        aria-live="polite"
      >
        {activeScheduleFilterLabels.length > 0 ? (
          <>
            <span
              className="status-pill status-arrived max-w-[200px] truncate shrink-0"
              title={`Что сейчас отобрано на экране: ${activeScheduleFilterLabels.join(", ")}`}
            >
              Отбор: {activeScheduleFilterLabels.join(", ")}
            </span>
            <DenteButton
              variant="secondary"
              size="sm"
              className="shrink-0 h-7 min-h-[28px] px-2.5"
              onClick={resetScheduleFilters}
            >
              Снять отбор
            </DenteButton>
          </>
        ) : null}
        {activeScheduleFilterLabels.length === 0 &&
        (visibleDayGroups?.length ?? 0) > 1 ? (
          <>
            <span className="status-pill status-planned shrink-0">
              Показаны все дни: {visibleDayGroups?.length}
            </span>
            <DenteButton
              variant="secondary"
              size="sm"
              className="shrink-0 h-7 min-h-[28px] px-2.5"
              onClick={() => setScheduleDateFilter("")}
            >
              Только сегодня
            </DenteButton>
          </>
        ) : null}
        {scheduleOverlapCount > 0 ? (
          <span className="status-pill status-cancelled shrink-0" role="alert">
            Наложений: {scheduleOverlapCount}
          </span>
        ) : null}
        {(shiftWarnings || []).map((warning) => (
          <DenteButton
            key={warning.id}
            variant={warning.severity === "critical" ? "destructive" : "secondary"}
            size="sm"
            className="max-w-[220px] h-7 min-h-[28px] px-2 shrink-0"
            onClick={() => openScheduleWarning?.(warning)}
            title={`${warning.title}: ${warning.detail}`}
          >
            <span className="truncate">
              {warning.title} — {warning.actionLabel.toLowerCase()}
            </span>
          </DenteButton>
        ))}
      </div>
    );
  }, [
    hasSummaryContent,
    activeScheduleFilterLabels,
    visibleDayGroups?.length,
    scheduleOverlapCount,
    shiftWarnings,
    resetScheduleFilters,
    setScheduleDateFilter,
    openScheduleWarning,
  ]);

  return {
    isNonTodayDateFilter,
    activeScheduleFilterCount,
    activeScheduleFilterLabels,
    hasSummaryContent,
    scheduleFilterSummaryNode,
  };
}
