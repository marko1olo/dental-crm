import React from "react";
import { ChevronDown } from "lucide-react";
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

export function applyTechnicalBreakPresetDraft(
  preset: { readonly reason: string; readonly comment?: string | undefined },
  currentComment: string,
): { readonly reason: string; readonly comment: string } {
  return {
    reason: preset.reason,
    comment: preset.comment && !currentComment ? preset.comment : currentComment,
  };
}

export function QuickPresetChipsBar({
  reason,
  setReason,
  teethInput,
  setTeethInput,
  comment,
  setComment,
  collapsibleChips = false,
}: Pick<
  QuickPresetChipsBarProps,
  "reason" | "setReason" | "teethInput" | "setTeethInput" | "comment" | "setComment"
> & { collapsibleChips?: boolean | undefined }) {
  const [chipsExpanded, setChipsExpanded] = React.useState(!collapsibleChips);
  const [showAllReasons, setShowAllReasons] = React.useState(false);
  const [localTeethInput, setLocalTeethInput] = React.useState(teethInput ?? "");
  const effectiveTeeth = teethInput !== undefined ? teethInput : localTeethInput;
  const handleTeethChange = (next: string) => {
    if (setTeethInput) {
      setTeethInput(next);
    } else {
      setLocalTeethInput(next);
    }
  };
  const isTechBreak = isTechnicalBreakAppointment({ reason, comment });
  const visibleReasons = showAllReasons ? COMMON_REASONS : COMMON_REASONS.slice(0, 4);
  const visibleBreakPresets = showAllReasons ? TECHNICAL_BREAK_PRESETS : TECHNICAL_BREAK_PRESETS.slice(0, 1);
  const hiddenTemplatesCount = Math.max(0, COMMON_REASONS.length - 4) + Math.max(0, TECHNICAL_BREAK_PRESETS.length - 1);

  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-12 gap-2.5 items-end">
        <div className="col-span-8 sm:col-span-6">
          <div className="flex items-center justify-between gap-2 mb-1">
            <label className="text-xs font-medium text-[var(--ink-muted)] leading-4">
              Повод / Услуга
            </label>
          </div>
          <DenteInput
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Гигиена, КЛКТ, кариес"
            data-testid="quick-booking-reason-input"
          />
        </div>
        <div className="col-span-4 sm:col-span-3">
          <div className="flex items-center justify-between gap-2 mb-1">
            <label className="text-xs font-medium text-[var(--ink-muted)] whitespace-nowrap leading-4">
              Зубы (FDI)
            </label>
          </div>
          <DenteInput
            type="text"
            value={effectiveTeeth}
            onChange={(e) => handleTeethChange(e.target.value)}
            placeholder="16, 17, 26"
            title="Можно указать один зуб (16), несколько (16, 17, 26) или диапазон (11–21)"
            data-testid="quick-booking-teeth-input"
          />
        </div>
        <div className="col-span-12 sm:col-span-3">
          <div className="flex items-center justify-between gap-2 mb-1">
            <label className="text-xs font-medium text-[var(--ink-muted)] whitespace-nowrap leading-4">
              Комментарий
            </label>
          </div>
          <DenteInput
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Заметка к приёму"
            data-testid="quick-booking-comment-input"
          />
        </div>
      </div>
      {collapsibleChips && (
        <div className="flex items-center justify-start pt-0.5">
          <DenteButton
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setChipsExpanded((v) => !v)}
            data-testid="toggle-quick-reason-chips-btn"
            rightIcon={
              <ChevronDown
                size={14}
                className={`transition-transform ${chipsExpanded ? "rotate-180" : ""}`}
              />
            }
            className="text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] max-md:min-h-[44px] max-md:h-11 max-md:px-3.5 max-md:rounded-xl"
          >
            {chipsExpanded
              ? "Скрыть шаблоны"
              : `Шаблоны поводов (${COMMON_REASONS.length + TECHNICAL_BREAK_PRESETS.length})`}
          </DenteButton>
        </div>
      )}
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
                    const next = applyTechnicalBreakPresetDraft(preset, comment);
                    setReason(next.reason);
                    if (next.comment !== comment) {
                      setComment(next.comment);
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
