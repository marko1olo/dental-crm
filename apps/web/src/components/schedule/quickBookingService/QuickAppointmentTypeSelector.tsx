import { Check, Flame, Sparkles } from "lucide-react";
import React from "react";
import { APPOINTMENT_TYPE_PRESETS } from "./quickServicePresets";
import type { QuickBookingAppointmentType } from "./types";
import { DenteButton } from "../../ui";

export function QuickAppointmentTypeSelector({
  appointmentType,
  handleSelectAppointmentType,
}: {
  appointmentType: QuickBookingAppointmentType;
  handleSelectAppointmentType: (type: QuickBookingAppointmentType) => void;
}) {
  return (
    <div className="space-y-1" data-testid="quick-booking-type-selector">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-[var(--muted)] flex items-center gap-1.5">
          <Sparkles size={14} className="text-[var(--teal-text)]" />
          <span>Тип приёма</span>
        </span>
        {appointmentType === "emergency" && (
          <span
            className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-xs font-bold tracking-normal"
            data-testid="cito-slot-priority-badge-secondary"
          >
            Приоритетный слот
          </span>
        )}
      </div>
      <div
        className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]"
        role="group"
        aria-label="Тип приёма"
      >
        {APPOINTMENT_TYPE_PRESETS.map((preset) => {
          const isSelected = appointmentType === preset.type;
          const isEm = preset.isEmergency;
          return (
            <DenteButton
              key={preset.type}
              type="button"
              variant={isSelected ? (isEm ? "destructive" : "secondary") : "ghost"}
              size="sm"
              fullWidth
              onClick={() => handleSelectAppointmentType(preset.type)}
              className={`select-none active:scale-[0.99] ${
                isSelected
                  ? isEm
                    ? "font-semibold text-rose-700 dark:text-rose-200"
                    : "border-transparent font-semibold text-[var(--ink)] shadow-xs"
                  : isEm
                    ? "text-rose-700 hover:bg-rose-500/10 dark:text-rose-200"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
              data-testid={`quick-booking-type-${preset.type}`}
              aria-pressed={isSelected}
              title={preset.description}
              leftIcon={
                isEm ? (
                  <Flame size={14} className="shrink-0 text-rose-600 dark:text-rose-300" />
                ) : isSelected ? (
                  <Check size={14} className="shrink-0 stroke-[2.5] text-[var(--primary-text)]" />
                ) : undefined
              }
            >
              {preset.label}
            </DenteButton>
          );
        })}
      </div>
    </div>
  );
}
