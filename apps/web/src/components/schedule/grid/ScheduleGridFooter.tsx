import React from "react";
import { CalendarCheck, Clock, Copy, Eye, EyeOff, PanelRight } from "lucide-react";
import type { Chair, WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
  formatMajorDisplayMoney,
  formatMinorDisplayMoney,
  getCurrencyInputMeta,
} from "../../../i18n/formatDisplayMoney";
import { DenteButton } from "../../ui";
import { countLabel } from "../../../lib/russianPlural";
import type { DailyScheduleTallySummary } from "../freeSlotsModules/freeSlotsTypes";

export interface ScheduleDailyTally {
  totalAppointmentsCount: number;
  clinicOccupancyPercent: number;
  totalDurationMinutes: number;
  clinicWorkdayLabel?: string | null | undefined;
  totalRevenueRub: number;
  totalRevenueKopecks?: bigint | number | undefined;
}

export interface ScheduleGridFooterProps {
  dailyTally: DailyScheduleTallySummary | ScheduleDailyTally;
  effectiveChairs: Array<Chair | { id: string; name: string; [key: string]: unknown }>;
  handleCopyWeekShiftsToNextWeek: () => void;
  showRevenue: boolean;
  handleToggleShowRevenue: () => void;
  isInspectorOpen?: boolean;
  onToggleInspector?: () => void;
  currencyCode?: WorldCurrencyCode | undefined;
  locale?: string | undefined;
}

export function ScheduleGridFooter({
  dailyTally,
  effectiveChairs,
  handleCopyWeekShiftsToNextWeek,
  showRevenue,
  handleToggleShowRevenue,
  isInspectorOpen,
  onToggleInspector,
  currencyCode,
  locale,
}: ScheduleGridFooterProps) {
  const clinicLocale = useClinicLocale();
  const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
  const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
  const currencyMeta = getCurrencyInputMeta(effectiveCurrency);
  const moneyOpts = {
    currencyCode: effectiveCurrency,
    locale: effectiveLocale,
    trimWholeFraction: true,
  };
  const explicitKopecks =
    "totalRevenueKopecks" in dailyTally ? dailyTally.totalRevenueKopecks : undefined;
  const hasPositiveRevenue =
    (typeof explicitKopecks === "bigint" && explicitKopecks > 0n) ||
    (typeof explicitKopecks === "number" && Number.isFinite(explicitKopecks) && explicitKopecks > 0) ||
    dailyTally.totalRevenueRub > 0;
  const formattedRevenue =
    typeof explicitKopecks === "bigint" ||
    (typeof explicitKopecks === "number" && Number.isFinite(explicitKopecks))
      ? formatMinorDisplayMoney(explicitKopecks, moneyOpts)
      : formatMajorDisplayMoney(dailyTally.totalRevenueRub, moneyOpts);
  return (
    <div className="px-3 py-1 rounded-b-[15px] bg-[var(--paper-soft)] border-t border-[var(--line)] flex flex-nowrap items-center justify-between gap-2 text-xs text-[var(--muted)] overflow-hidden">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink-0">
        {dailyTally.totalAppointmentsCount > 0 ? (
          <>
            <span className="font-semibold text-[var(--ink)] flex items-center gap-1.5 whitespace-nowrap">
              <CalendarCheck
                size={14}
                className="text-[var(--teal-text)] shrink-0"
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
              {`Общее время приёма: ${Math.floor(dailyTally.totalDurationMinutes / 60)} ч ${dailyTally.totalDurationMinutes % 60} мин`}
            </span>
          </>
        ) : (
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <Clock size={13} className="text-[var(--teal-text)] shrink-0" />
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
          className="md:h-7 md:min-h-[28px] px-2 text-[11px]"
          title="Скопировать график смен кресел на следующую неделю (+7 дней)"
          aria-label="Скопировать график на следующую неделю"
          data-testid="btn-grid-copy-next-week"
          leftIcon={<Copy className="text-current shrink-0" />}
        >
          <span className="hidden sm:inline">На след. неделю</span>
          <span className="sm:hidden">+7 дн.</span>
        </DenteButton>
        {hasPositiveRevenue && (
          <span className="inline-flex rounded-lg max-md:rounded-xl bg-[var(--paper)] shrink-0">
            <DenteButton
              variant="secondary"
              size="sm"
              onClick={handleToggleShowRevenue}
              className="dente-money md:h-7 md:min-h-[28px] px-2 text-[11px] font-sans tabular-nums text-[var(--ok-fg)] bg-[var(--ok-bg)] border border-[var(--ok-fg)]/30 hover:opacity-90"
              title={
                showRevenue
                  ? "Скрыть сумму выручки дня от пациентов (Режим приватности)"
                  : "Показать выручку дня"
              }
              data-testid="btn-grid-toggle-revenue-privacy"
              aria-label="Переключить приватность выручки дня"
              leftIcon={
                showRevenue ? (
                  <EyeOff className="text-current shrink-0" />
                ) : (
                  <Eye className="text-current shrink-0" />
                )
              }
            >
              {showRevenue ? formattedRevenue : `•••••• ${currencyMeta.symbol}`}
            </DenteButton>
          </span>
        )}
        {onToggleInspector && (isInspectorOpen ? (
          <span className="inline-flex rounded-lg max-md:rounded-xl bg-[var(--paper)] shrink-0">
            <DenteButton
              variant="secondary"
              size="sm"
              onClick={onToggleInspector}
              className="md:h-7 md:min-h-[28px] px-2 text-[11px] text-[var(--primary-text)] border-[var(--primary)]/40 bg-[var(--primary-soft)]"
              title="Скрыть боковую панель инспектора"
              aria-label="Скрыть панель инспектора"
              data-testid="btn-grid-toggle-inspector"
              leftIcon={<PanelRight className="text-current shrink-0" />}
            >
              <span className="hidden sm:inline">Инспектор</span>
            </DenteButton>
          </span>
        ) : (
          <DenteButton
            variant="secondary"
            size="sm"
            onClick={onToggleInspector}
            className="md:h-7 md:min-h-[28px] px-2 text-[11px]"
            title="Показать боковую панель инспектора"
            aria-label="Показать панель инспектора"
            data-testid="btn-grid-toggle-inspector"
            leftIcon={<PanelRight className="text-current shrink-0" />}
          >
            <span className="hidden sm:inline">Инспектор</span>
          </DenteButton>
        ))}
      </div>
    </div>
  );
}
