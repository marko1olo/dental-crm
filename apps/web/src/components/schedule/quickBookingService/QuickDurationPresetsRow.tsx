import React from "react";
import { DURATION_PRESETS } from "./quickServicePresets";

export function QuickDurationPresetsRow({
  durationMinutes,
  handleSelectDuration,
}: {
  durationMinutes: number;
  handleSelectDuration: (mins: number) => void;
}) {
  const currentPreset = DURATION_PRESETS.find((p) => p.minutes === durationMinutes);
  const currentHint = currentPreset
    ? ("serviceHint" in currentPreset && typeof currentPreset.serviceHint === "string"
        ? currentPreset.serviceHint
        : "hint" in currentPreset && typeof currentPreset.hint === "string"
          ? currentPreset.hint
          : "")
    : "";

  return (
    <div className="sm:col-span-7 min-w-0">
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs font-semibold text-[var(--muted)] truncate">
          Длительность: <strong className="text-[var(--ink)]">{durationMinutes} мин</strong>
          {currentHint ? (
            <span className="text-[var(--muted)] font-normal ml-1.5">({currentHint})</span>
          ) : null}
        </span>
      </div>
      <div data-testid="quick-booking-duration-presets">
        <div
          className="w-full grid grid-cols-3 sm:grid-cols-6 p-1.5 sm:p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] gap-2 sm:gap-1"
          role="group"
          aria-label="Быстрый выбор длительности"
        >
          {DURATION_PRESETS.map((preset) => {
            const isSelected = durationMinutes === preset.minutes;
            const displayHint =
              "serviceHint" in preset && typeof preset.serviceHint === "string"
                ? preset.serviceHint
                : "hint" in preset && typeof preset.hint === "string"
                  ? preset.hint
                  : "";
            return (
              <button
                key={preset.minutes}
                type="button"
                onClick={() => handleSelectDuration(preset.minutes)}
                className={`w-full min-w-0 min-h-[44px] h-11 sm:min-h-[28px] sm:h-7 px-1 rounded-lg text-xs font-medium transition-all inline-flex items-center justify-center cursor-pointer select-none active:scale-95 border ${
                  isSelected
                    ? "bg-[var(--paper)] text-[var(--ink)] border-[var(--line-strong,var(--line))] shadow-2xs font-bold"
                    : "bg-transparent border-transparent text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]/50"
                }`}
                data-testid={`duration-preset-${preset.minutes}`}
                data-active={isSelected}
                aria-pressed={isSelected}
                title={`${preset.minutes} мин${displayHint ? ` (${displayHint})` : ""}`}
              >
                <span className="font-semibold whitespace-nowrap">{preset.minutes} мин</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
