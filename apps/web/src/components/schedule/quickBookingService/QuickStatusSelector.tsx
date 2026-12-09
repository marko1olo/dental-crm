import {
  CalendarCheck,
  CheckCircle2,
  Clock,
  UserCheck,
  UserX,
} from "lucide-react";
import React from "react";
import { appointmentStatusSchema } from "@dental/shared";
import type { QuickPresetChipsBarProps } from "./types";

export function QuickStatusSelector({
  status,
  setStatus,
}: Pick<QuickPresetChipsBarProps, "status" | "setStatus">) {
  const isAdvancedSelected =
    status === "in_treatment" ||
    status === "completed" ||
    status === "no_show";

  return (
    <div className="space-y-1" data-testid="quick-booking-status-selector">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-bold text-[var(--muted)] flex items-center gap-1.5 shrink-0">
          <CalendarCheck size={14} className="text-[var(--primary)]" />
          <span>Статус записи</span>
        </label>
        <select
          value={status}
          onChange={(e) => {
            const parsed = appointmentStatusSchema.safeParse(e.target.value);
            if (parsed.success) {
              setStatus(parsed.data);
            }
          }}
          data-testid="select-appointment-status"
          className="sr-only"
          aria-label="Выбрать статус записи"
        >
          <option value="planned">Запланирован</option>
          <option value="confirmed">Подтверждён</option>
          <option value="arrived">Прибыл</option>
          <option value="in_treatment">В кресле</option>
          <option value="completed">Завершён</option>
          <option value="cancelled">Отменён</option>
          <option value="no_show">Не явился</option>
        </select>
      </div>
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          onClick={() => setStatus("planned")}
          className={`min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2 py-2 sm:py-0.5 rounded-lg text-xs transition-all inline-flex items-center gap-1.5 cursor-pointer select-none active:scale-95 border ${
            status === "planned"
              ? "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line-strong,var(--line))] font-semibold shadow-xs"
              : "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] font-medium"
          }`}
          data-testid="quick-status-btn-planned"
        >
          <Clock size={14} className="shrink-0" />
          <span className="whitespace-nowrap leading-none">Ожидает</span>
        </button>
        <button
          type="button"
          onClick={() => setStatus("confirmed")}
          className={`min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2 py-2 sm:py-0.5 rounded-lg text-xs transition-all inline-flex items-center gap-1.5 cursor-pointer select-none active:scale-95 border ${
            status === "confirmed"
              ? "bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary)] font-semibold shadow-xs"
              : "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] font-medium"
          }`}
          data-testid="quick-status-btn-confirmed"
        >
          <UserCheck size={14} className="shrink-0" />
          <span className="whitespace-nowrap leading-none">Подтверждён</span>
        </button>
        <button
          type="button"
          onClick={() => setStatus("arrived")}
          className={`min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2 py-2 sm:py-0.5 rounded-lg text-xs transition-all inline-flex items-center gap-1.5 cursor-pointer select-none active:scale-95 border ${
            status === "arrived"
              ? "bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-500/50 font-semibold shadow-xs"
              : "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] font-medium"
          }`}
          data-testid="quick-status-btn-arrived"
        >
          <UserCheck size={14} className="shrink-0" />
          <span className="whitespace-nowrap leading-none">Пациент пришёл</span>
        </button>
        <details
          open={isAdvancedSelected || undefined}
          className="w-full pt-0.5"
        >
          <summary className="inline-flex items-center gap-1.5 min-h-[36px] sm:min-h-[28px] px-2 py-1 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer select-none">
            Ещё статусы
          </summary>
          <div className="flex flex-wrap gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setStatus("in_treatment")}
              className={`min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2 py-2 sm:py-0.5 rounded-lg text-xs transition-all inline-flex items-center gap-1.5 cursor-pointer select-none active:scale-95 border ${
                status === "in_treatment"
                  ? "bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary)] font-semibold shadow-xs"
                  : "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] font-medium"
              }`}
              data-testid="quick-status-btn-in_treatment"
            >
              <CalendarCheck size={14} className="shrink-0" />
              <span className="whitespace-nowrap leading-none">В кресле</span>
            </button>
            <button
              type="button"
              onClick={() => setStatus("completed")}
              className={`min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2 py-2 sm:py-0.5 rounded-lg text-xs transition-all inline-flex items-center gap-1.5 cursor-pointer select-none active:scale-95 border ${
                status === "completed"
                  ? "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line-strong,var(--line))] font-semibold shadow-xs"
                  : "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] font-medium"
              }`}
              data-testid="quick-status-btn-completed"
            >
              <CheckCircle2 size={14} className="shrink-0" />
              <span className="whitespace-nowrap leading-none">Приём завершён</span>
            </button>
            <button
              type="button"
              onClick={() => setStatus("no_show")}
              className={`min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2 py-2 sm:py-0.5 rounded-lg text-xs transition-all inline-flex items-center gap-1.5 cursor-pointer select-none active:scale-95 border ${
                status === "no_show"
                  ? "bg-rose-500/15 text-rose-700 dark:text-rose-200 border-rose-500/50 font-semibold shadow-xs"
                  : "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] font-medium"
              }`}
              data-testid="quick-status-btn-no_show"
            >
              <UserX size={14} className="shrink-0" />
              <span className="whitespace-nowrap leading-none">Неявка</span>
            </button>
          </div>
        </details>
      </div>
    </div>
  );
}
