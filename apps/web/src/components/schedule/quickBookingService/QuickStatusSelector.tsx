import {
  CalendarCheck,
  ChevronDown,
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
    <div className="space-y-1.5" data-testid="quick-booking-status-selector">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-bold text-[var(--muted)] flex items-center gap-1.5 shrink-0">
          <CalendarCheck size={14} className="text-[var(--primary-text)] shrink-0" aria-hidden="true" />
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
              className={`text-current shrink-0 transition-transform ${showAdvanced || isAdvancedSelected ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          }
          className="text-[var(--ink-muted)] hover:text-[var(--ink)] md:h-7 md:min-h-[28px]"
          data-testid="quick-status-more-toggle-btn"
        >
          Ещё статусы
        </DenteButton>
      </div>
      <div className="flex flex-wrap sm:grid sm:grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
        <DenteButton
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setStatus("planned")}
          className={`flex-auto sm:w-full border-0 px-2 max-md:!px-2 max-md:!text-xs ${
            status === "planned"
              ? "bg-[var(--paper)] text-[var(--ink)] font-semibold shadow-xs"
              : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
          }`}
          data-testid="quick-status-btn-planned"
        >
          Ожидает
        </DenteButton>
        <DenteButton
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setStatus("confirmed")}
          className={`flex-auto sm:w-full border-0 px-2 max-md:!px-2 max-md:!text-xs ${
            status === "confirmed"
              ? "bg-[var(--paper)] text-[var(--primary-text)] font-semibold shadow-xs"
              : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
          }`}
          data-testid="quick-status-btn-confirmed"
        >
          Подтверждён
        </DenteButton>
        <span className={`flex flex-auto sm:w-full rounded-lg max-md:rounded-xl ${status === "arrived" ? "bg-[var(--paper)]" : ""}`}>
          <DenteButton
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setStatus("arrived")}
            className={`w-full px-2 max-md:!px-2 max-md:!text-xs ${
              status === "arrived"
                ? "bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)] font-semibold shadow-xs"
                : "border-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
            }`}
            data-testid="quick-status-btn-arrived"
          >
            Прибыл
          </DenteButton>
        </span>
      </div>
      {(showAdvanced || isAdvancedSelected) && (
        <div className="flex flex-wrap sm:grid sm:grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
          <DenteButton
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setStatus("in_treatment")}
            className={`flex-auto sm:w-full border-0 px-2 max-md:!px-2 max-md:!text-xs ${
              status === "in_treatment"
                ? "bg-[var(--paper)] text-[var(--primary-text)] font-semibold shadow-xs"
                : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
            }`}
            data-testid="quick-status-btn-in_treatment"
          >
            В кресле
          </DenteButton>
          <DenteButton
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setStatus("completed")}
            className={`flex-auto sm:w-full border-0 px-2 max-md:!px-2 max-md:!text-xs ${
              status === "completed"
                ? "bg-[var(--paper)] text-[var(--ink)] font-semibold shadow-xs"
                : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
            }`}
            data-testid="quick-status-btn-completed"
          >
            Завершён
          </DenteButton>
          <span className={`flex flex-auto sm:w-full rounded-lg max-md:rounded-xl ${status === "no_show" ? "bg-[var(--paper)]" : ""}`}>
            <DenteButton
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setStatus("no_show")}
              className={`w-full px-2 max-md:!px-2 max-md:!text-xs ${
                status === "no_show"
                  ? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] font-semibold shadow-xs"
                  : "border-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
              data-testid="quick-status-btn-no_show"
            >
              Неявка
            </DenteButton>
          </span>
        </div>
      )}
    </div>
  );
}
