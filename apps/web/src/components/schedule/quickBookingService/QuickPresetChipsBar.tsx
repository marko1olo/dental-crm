import React from "react";
import {
  appendReasonPreset,
  COMMON_REASONS,
} from "./quickServicePresets";
import { TECHNICAL_BREAK_PRESETS, isTechnicalBreakAppointment } from "../scheduleCatalogData";
import type { QuickPresetChipsBarProps } from "./types";
import { QuickSegmentedStatusHeader } from "./QuickSegmentedStatusHeader";
import { QuickAppointmentTypeSelector } from "./QuickAppointmentTypeSelector";
import { QuickStatusSelector } from "./QuickStatusSelector";

export {
  QuickSegmentedStatusHeader,
  QuickAppointmentTypeSelector,
  QuickStatusSelector,
};

export function QuickPresetChipsBar({
  reason,
  setReason,
  comment,
  setComment,
  collapsibleChips = false,
}: Pick<
  QuickPresetChipsBarProps,
  "reason" | "setReason" | "comment" | "setComment"
> & { collapsibleChips?: boolean | undefined }) {
  const [chipsExpanded, setChipsExpanded] = React.useState(!collapsibleChips);
  const [showAllReasons, setShowAllReasons] = React.useState(false);
  const isTechBreak = isTechnicalBreakAppointment({ reason, comment });
  const visibleReasons = showAllReasons ? COMMON_REASONS : COMMON_REASONS.slice(0, 3);
  const visibleBreakPresets = showAllReasons ? TECHNICAL_BREAK_PRESETS : TECHNICAL_BREAK_PRESETS.slice(0, 1);
  const hiddenTemplatesCount = Math.max(0, COMMON_REASONS.length - 3) + Math.max(0, TECHNICAL_BREAK_PRESETS.length - 1);

  return (
    <div className="space-y-1">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-2">
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label className="text-xs font-medium text-[var(--ink-muted)]">
              Повод обращения / Услуга
            </label>
            {collapsibleChips && (
              <button
                type="button"
                onClick={() => setChipsExpanded((v) => !v)}
                className="px-2 py-0.5 rounded-md border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)] text-xs font-medium text-[var(--ink)] cursor-pointer transition-colors"
                data-testid="toggle-quick-reason-chips-btn"
              >
                {chipsExpanded ? "Скрыть шаблоны" : "Шаблоны поводов"}
              </button>
            )}
          </div>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Например: Осмотр, Кариес, Консультация"
            className="w-full px-3 py-1.5 min-h-[44px] sm:min-h-[36px] sm:h-9 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] text-sm outline-none focus:ring-2 focus:ring-[var(--primary)]"
          />
        </div>
        <div>
          <label className="text-xs font-medium text-[var(--ink-muted)] block mb-1">
            Комментарий для врача / регистратуры
          </label>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Примечание к приёму"
            rows={1}
            className="w-full px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-[36px] sm:h-9 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] text-sm outline-none focus:ring-2 focus:ring-[var(--primary)] resize-none"
          />
        </div>
      </div>
      {chipsExpanded && (
        <details className="w-full pt-0.5">
          <summary className="inline-flex items-center gap-1 list-none text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer select-none py-0.5">
            <span>Шаблоны поводов ▾</span>
          </summary>
          <div data-testid="appointment-quick-reasons" className="flex flex-wrap gap-1.5 pt-1.5">
            {visibleReasons.map((r) => (
              <button
                key={r}
                type="button"
                data-testid={`chip-reason-${r}`}
                onClick={() => setReason(appendReasonPreset(reason, r))}
                className="min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2 py-2 sm:py-0 rounded-lg text-xs font-medium border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] cursor-pointer select-none active:scale-95 transition-all inline-flex items-center"
              >
                + {r}
              </button>
            ))}
            {hiddenTemplatesCount > 0 && (
              <button
                type="button"
                data-testid="toggle-more-reasons-btn"
                onClick={() => setShowAllReasons((prev) => !prev)}
                className="min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2 py-2 sm:py-0 rounded-lg text-xs font-medium border border-dashed border-[var(--line)] bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)] cursor-pointer select-none transition-all inline-flex items-center"
              >
                {showAllReasons ? "Свернуть шаблоны" : `Ещё шаблоны (${hiddenTemplatesCount})`}
              </button>
            )}
            <div data-testid="appointment-doctor-blocks" className="contents">
              {visibleBreakPresets.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  data-testid={`chip-block-${preset.label}`}
                  onClick={() => {
                    setReason(preset.reason);
                    if (preset.comment && !comment) {
                      setComment(preset.comment);
                    }
                  }}
                  className="min-h-[44px] sm:min-h-[28px] sm:h-7 px-3 sm:px-2 py-2 sm:py-0 rounded-lg text-xs font-medium border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] cursor-pointer select-none active:scale-95 transition-all inline-flex items-center"
                >
                  + {preset.label}
                </button>
              ))}
            </div>
          </div>
        </details>
      )}
      {isTechBreak && (
        <div data-testid="technical-break-patient-free-banner" className="text-xs text-[var(--primary)] bg-[var(--primary-soft)] p-2 rounded-xl font-medium">
          Служебный перерыв врача: выбор пациента не требуется
        </div>
      )}
    </div>
  );
}
