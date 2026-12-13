import React from "react";
import { DenteButton, DenteInput } from "../../ui";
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
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label className="text-xs font-medium text-[var(--ink-muted)]">
              Повод обращения / Услуга
            </label>
            {collapsibleChips && (
              <DenteButton
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setChipsExpanded((v) => !v)}
                data-testid="toggle-quick-reason-chips-btn"
                className="text-[var(--ink-muted)] hover:text-[var(--ink)] !h-6 !min-h-[24px] px-1.5"
              >
                {chipsExpanded
                  ? "Скрыть шаблоны"
                  : `Шаблоны (${COMMON_REASONS.length + TECHNICAL_BREAK_PRESETS.length})`}
              </DenteButton>
            )}
          </div>
          <DenteInput
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Например: Осмотр, Кариес, Консультация"
          />
        </div>
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label className="text-xs font-medium text-[var(--ink-muted)]">
              Комментарий для врача / регистратуры
            </label>
          </div>
          <DenteInput
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Примечание к приёму"
          />
        </div>
      </div>
      {chipsExpanded && (
        <div className="w-full pt-1">
          <div data-testid="appointment-quick-reasons" className="flex flex-wrap gap-1.5">
            {visibleReasons.map((r) => (
              <DenteButton
                key={r}
                type="button"
                variant="secondary"
                size="sm"
                data-testid={`chip-reason-${r}`}
                onClick={() => setReason(appendReasonPreset(reason, r))}
              >
                + {r}
              </DenteButton>
            ))}
            {hiddenTemplatesCount > 0 && (
              <DenteButton
                type="button"
                variant="ghost"
                size="sm"
                data-testid="toggle-more-reasons-btn"
                onClick={() => setShowAllReasons((prev) => !prev)}
                className="border border-dashed border-[var(--line)]"
              >
                {showAllReasons ? "Свернуть шаблоны" : `Ещё шаблоны (${hiddenTemplatesCount})`}
              </DenteButton>
            )}
            <div data-testid="appointment-doctor-blocks" className="contents">
              {visibleBreakPresets.map((preset) => (
                <DenteButton
                  key={preset.label}
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid={`chip-block-${preset.label}`}
                  onClick={() => {
                    setReason(preset.reason);
                    if (preset.comment && !comment) {
                      setComment(preset.comment);
                    }
                  }}
                >
                  + {preset.label}
                </DenteButton>
              ))}
            </div>
          </div>
        </div>
      )}
      {isTechBreak && (
        <div data-testid="technical-break-patient-free-banner" className="text-xs text-[var(--primary)] bg-[var(--primary-soft)] p-2 rounded-xl font-medium">
          Служебный перерыв врача: выбор пациента не требуется
        </div>
      )}
    </div>
  );
}
