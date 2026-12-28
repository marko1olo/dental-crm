import React from "react";
import { DURATION_PRESETS } from "./quickServicePresets";
import { DenteButton } from "../../ui";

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
    <div className="min-w-0">
      <div className="flex items-center justify-between mb-1 min-w-0">
        <span className="text-xs font-semibold text-[var(--muted)] leading-snug break-words">
          Длительность: <strong className="text-[var(--ink)] whitespace-nowrap">{durationMinutes} мин</strong>
          {currentHint ? (
            <span className="text-[var(--muted)] font-normal"> · {currentHint}</span>
          ) : null}
        </span>
      </div>
      <div data-testid="quick-booking-duration-presets">
        <div
          className="w-full grid grid-cols-3 sm:grid-cols-6 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] gap-1"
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
              <DenteButton
                key={preset.minutes}
                type="button"
                variant={isSelected ? "secondary" : "ghost"}
                size="sm"
                fullWidth
                onClick={() => handleSelectDuration(preset.minutes)}
                className={`min-w-0 px-1 font-semibold select-none active:scale-95 ${
                  isSelected
                    ? "border-transparent text-[var(--ink)] shadow-xs"
                    : "hover:bg-[var(--paper)]/60 hover:text-[var(--ink)]"
                }`}
                data-testid={`duration-preset-${preset.minutes}`}
                data-active={isSelected}
                aria-pressed={isSelected}
                title={`${preset.minutes} мин${displayHint ? ` (${displayHint})` : ""}`}
              >
                {preset.minutes} мин
              </DenteButton>
            );
          })}
        </div>
      </div>
    </div>
  );
}
