import {
  CalendarCheck,
  CheckCircle2,
  ChevronDown,
  Clock,
  UserCheck,
  UserX,
} from "lucide-react";
import React, { useState } from "react";
import { DenteButton } from "../../ui";
import type { QuickPresetChipsBarProps } from "./types";

export function QuickStatusSelector({
  status,
  setStatus,
}: Pick<QuickPresetChipsBarProps, "status" | "setStatus">) {
  const isAdvancedSelected =
    status === "in_treatment" ||
    status === "completed" ||
    status === "no_show";
  const [showAdvanced, setShowAdvanced] = useState(isAdvancedSelected);

  return (
    <div className="space-y-2" data-testid="quick-booking-status-selector">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-bold text-[var(--muted)] flex items-center gap-1.5 shrink-0">
          <CalendarCheck size={14} className="text-[var(--primary)]" />
          <span>Статус записи</span>
        </label>
        <DenteButton
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setShowAdvanced((v) => !v)}
          rightIcon={
            <ChevronDown
              size={14}
              className={`transition-transform ${showAdvanced || isAdvancedSelected ? "rotate-180" : ""}`}
            />
          }
          className="text-[var(--ink-muted)] hover:text-[var(--ink)]"
          data-testid="quick-status-more-toggle-btn"
        >
          Ещё статусы
        </DenteButton>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          leftIcon={<Clock size={14} className="shrink-0" />}
          onClick={() => setStatus("planned")}
          className={
            status === "planned"
              ? "bg-[var(--paper)] text-[var(--ink)] border-[var(--line-strong,var(--line))] font-semibold shadow-xs"
              : ""
          }
          data-testid="quick-status-btn-planned"
        >
          Ожидает
        </DenteButton>
        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          leftIcon={<UserCheck size={14} className="shrink-0" />}
          onClick={() => setStatus("confirmed")}
          className={
            status === "confirmed"
              ? "bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary)] font-semibold shadow-xs"
              : ""
          }
          data-testid="quick-status-btn-confirmed"
        >
          Подтверждён
        </DenteButton>
        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          leftIcon={<UserCheck size={14} className="shrink-0" />}
          onClick={() => setStatus("arrived")}
          className={
            status === "arrived"
              ? "bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-500/50 font-semibold shadow-xs"
              : ""
          }
          data-testid="quick-status-btn-arrived"
        >
          Пациент пришёл
        </DenteButton>
      </div>
      {(showAdvanced || isAdvancedSelected) && (
        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[var(--line-subtle)]">
          <DenteButton
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<CalendarCheck size={14} className="shrink-0" />}
            onClick={() => setStatus("in_treatment")}
            className={
              status === "in_treatment"
                ? "bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary)] font-semibold shadow-xs"
                : ""
            }
            data-testid="quick-status-btn-in_treatment"
          >
            В кресле
          </DenteButton>
          <DenteButton
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<CheckCircle2 size={14} className="shrink-0" />}
            onClick={() => setStatus("completed")}
            className={
              status === "completed"
                ? "bg-[var(--paper)] text-[var(--ink)] border-[var(--line-strong,var(--line))] font-semibold shadow-xs"
                : ""
            }
            data-testid="quick-status-btn-completed"
          >
            Приём завершён
          </DenteButton>
          <DenteButton
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<UserX size={14} className="shrink-0" />}
            onClick={() => setStatus("no_show")}
            className={
              status === "no_show"
                ? "bg-rose-500/15 text-rose-700 dark:text-rose-200 border-rose-500/50 font-semibold shadow-xs"
                : ""
            }
            data-testid="quick-status-btn-no_show"
          >
            Неявка
          </DenteButton>
        </div>
      )}
    </div>
  );
}
