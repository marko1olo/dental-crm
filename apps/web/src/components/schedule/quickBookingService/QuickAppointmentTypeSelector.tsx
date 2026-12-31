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
          <Sparkles size={14} className="text-[var(--teal-text)] shrink-0" aria-hidden="true" />
          <span>Тип приёма</span>
        </span>
        {appointmentType === "emergency" && (
          <span className="inline-flex rounded-md bg-[var(--paper)] shrink-0">
            <span
              className="px-2 py-0.5 rounded-md bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] text-xs font-bold tracking-normal"
              data-testid="cito-slot-priority-badge-secondary"
            >
              Приоритетный слот
            </span>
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
            <span
              key={preset.type}
              className={`flex min-w-0 rounded-lg max-md:rounded-xl ${isSelected && isEm ? "bg-[var(--paper)]" : ""}`}
            >
              <DenteButton
                type="button"
                variant={isSelected ? (isEm ? "destructive" : "secondary") : "ghost"}
                size="sm"
                fullWidth
                onClick={() => handleSelectAppointmentType(preset.type)}
                className={`select-none active:scale-[0.99] ${
                  isSelected
                    ? isEm
                      ? "font-semibold border-[var(--bad-line)]"
                      : "border-transparent font-semibold text-[var(--ink)] shadow-xs"
                    : isEm
                      ? "text-[var(--bad-fg)] hover:bg-[var(--bad-bg)] hover:border-[var(--bad-line)]"
                      : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
                data-testid={`quick-booking-type-${preset.type}`}
                aria-pressed={isSelected}
                title={preset.description}
                leftIcon={
                  isEm ? (
                    <Flame size={14} className="shrink-0 text-current" aria-hidden="true" />
                  ) : isSelected ? (
                    <Check size={14} className="shrink-0 stroke-[2.5] text-[var(--primary-text)]" aria-hidden="true" />
                  ) : undefined
                }
              >
                {preset.label}
              </DenteButton>
            </span>
          );
        })}
      </div>
    </div>
  );
}
