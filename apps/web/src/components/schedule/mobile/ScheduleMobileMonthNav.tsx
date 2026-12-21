import React from "react";
import { ChevronLeft, ChevronRight, LayoutGrid, ListFilter } from "lucide-react";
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
}

export const ScheduleMobileMonthNav: React.FC<ScheduleMobileMonthNavProps> = ({
  monthHeaderTitle,
  isDifferentFromToday,
  viewMode = "agenda",
  onViewModeChange,
  onTodayClick,
  onShiftWeek,
}) => {
  const compactTitle = formatCompactMonthTitle(monthHeaderTitle);

  return (
    <div className="schedule-mobile-month-nav">
      <div className="schedule-mobile-month-cluster">
        <DenteButton
          variant="ghost"
          size="sm"
          className="schedule-mobile-nav-btn"
          onClick={() => onShiftWeek(-7)}
          aria-label="Предыдущая неделя"
          title="Неделя назад"
          leftIcon={<ChevronLeft />}
        />
        <div className="schedule-mobile-month-title px-1.5" title={monthHeaderTitle}>
          {compactTitle}
        </div>
        <DenteButton
          variant="ghost"
          size="sm"
          className="schedule-mobile-nav-btn"
          onClick={() => onShiftWeek(7)}
          aria-label="Следующая неделя"
          title="Неделя вперёд"
          leftIcon={<ChevronRight />}
        />
        {isDifferentFromToday && (
          <DenteButton
            variant="secondary"
            size="sm"
            className="schedule-mobile-today-chip"
            onClick={onTodayClick}
            aria-label="Перейти на сегодня"
          >
            Сегодня
          </DenteButton>
        )}
      </div>

      {onViewModeChange && (
        <DenteSegmented<"agenda" | "grid">
          size="sm"
          ariaLabel="Режим отображения расписания"
          value={viewMode}
          onChange={onViewModeChange}
          className="schedule-mobile-mode-switch shrink-0 p-0.5 rounded-[10px] [&_[role=tab]]:max-md:px-2.5 [&_[role=tab]]:max-md:text-[13px]"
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
  );
};
