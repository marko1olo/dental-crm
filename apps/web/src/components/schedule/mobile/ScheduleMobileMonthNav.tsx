import React from "react";
import { ChevronLeft, ChevronRight, LayoutGrid, ListFilter, SlidersHorizontal } from "lucide-react";
import { DenteButton, DenteSegmented } from "../../ui";

const COMPACT_MONTH_NAMES: Record<string, string> = {
  Январь: "Янв",
  Февраль: "Фев",
  Март: "Мар",
  Апрель: "Апр",
  Май: "Май",
  Июнь: "Июн",
  Июль: "Июл",
  Август: "Авг",
  Сентябрь: "Сен",
  Октябрь: "Окт",
  Ноябрь: "Ноя",
  Декабрь: "Дек",
};

function formatCompactMonthTitle(title: string): string {
  const parts = title.trim().split(/\s+/);
  const monthWord = parts[0] ?? "";
  const compactMonth = COMPACT_MONTH_NAMES[monthWord] ?? monthWord;
  return parts.length > 1 ? `${compactMonth} ${parts.slice(1).join(" ")}` : compactMonth;
}

export interface ScheduleMobileMonthNavProps {
  monthHeaderTitle: string;
  isDifferentFromToday: boolean;
  viewMode?: "agenda" | "grid" | undefined;
  onViewModeChange?: ((mode: "agenda" | "grid") => void) | undefined;
  onTodayClick: () => void;
  onShiftWeek: (deltaDays: number) => void;
  onOpenFilters?: (() => void) | undefined;
  activeFilterCount?: number | undefined;
}

export const ScheduleMobileMonthNav: React.FC<ScheduleMobileMonthNavProps> = ({
  monthHeaderTitle,
  isDifferentFromToday,
  viewMode = "agenda",
  onViewModeChange,
  onTodayClick,
  onShiftWeek,
  onOpenFilters,
  activeFilterCount = 0,
}) => {
  const compactTitle = formatCompactMonthTitle(monthHeaderTitle);

  return (
    <div className="schedule-mobile-month-nav">
      <div className="schedule-mobile-month-cluster">
        <DenteButton
          variant="ghost"
          size="sm"
          className="schedule-mobile-nav-btn w-11 min-w-[44px] max-w-[44px] h-11 min-h-[44px] p-0 gap-0"
          onClick={() => onShiftWeek(-7)}
          aria-label="Предыдущая неделя"
          title="Неделя назад"
          leftIcon={<ChevronLeft />}
        />
        {isDifferentFromToday ? (
          <DenteButton
            variant="ghost"
            size="sm"
            className="schedule-mobile-month-title min-w-[44px] min-h-[44px] h-11 px-0.5 gap-0 text-[13px] font-semibold"
            onClick={onTodayClick}
            title={`${monthHeaderTitle} — перейти на сегодня`}
            aria-label={`${monthHeaderTitle} — перейти на сегодня`}
            data-testid="schedule-mobile-month-today-btn"
          >
            {compactTitle}
          </DenteButton>
        ) : (
          <div className="schedule-mobile-month-title px-0.5" title={monthHeaderTitle}>
            {compactTitle}
          </div>
        )}
        <DenteButton
          variant="ghost"
          size="sm"
          className="schedule-mobile-nav-btn w-11 min-w-[44px] max-w-[44px] h-11 min-h-[44px] p-0 gap-0"
          onClick={() => onShiftWeek(7)}
          aria-label="Следующая неделя"
          title="Неделя вперёд"
          leftIcon={<ChevronRight />}
        />
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {onOpenFilters && (
          <DenteButton
            type="button"
            variant="secondary"
            size="sm"
            onClick={onOpenFilters}
            aria-label={activeFilterCount > 0 ? `Фильтры расписания (активно: ${activeFilterCount})` : "Фильтры расписания"}
            title="Врачи и кабинеты"
            data-testid="schedule-mobile-filters-btn"
            className={`min-h-[44px] min-w-[44px] w-11 h-11 p-0 gap-0 rounded-xl relative shrink-0 ${
              activeFilterCount > 0
                ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)]"
                : ""
            }`}
            leftIcon={<SlidersHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />}
          >
            {activeFilterCount > 0 ? (
              <span
                className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[var(--primary)] pointer-events-none"
                aria-hidden="true"
              />
            ) : null}
          </DenteButton>
        )}
        {onViewModeChange && (
          <DenteSegmented<"agenda" | "grid">
            size="sm"
            ariaLabel="Режим отображения расписания"
            value={viewMode}
            onChange={onViewModeChange}
            className="schedule-mobile-mode-switch shrink-0 p-0.5 gap-0.5 rounded-[10px] [&_[role=tab]]:max-md:px-2 [&_[role=tab]]:max-md:text-[13px]"
            options={[
              {
                value: "agenda",
                label: "Лента",
                icon: <ListFilter className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
                testId: "schedule-mobile-view-mode-agenda",
              },
              {
                value: "grid",
                label: "Сетка",
                icon: <LayoutGrid className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
                testId: "schedule-mobile-view-mode-grid",
              },
            ]}
          />
        )}
      </div>
    </div>
  );
};
