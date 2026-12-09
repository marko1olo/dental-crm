import { Check, Flame, Sparkles } from "lucide-react";
import React from "react";
import { APPOINTMENT_TYPE_PRESETS } from "./quickServicePresets";
import type { QuickBookingAppointmentType } from "./types";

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
          <Sparkles size={14} className="text-[var(--teal)]" />
          <span>Тип приема *</span>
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
      <div className="grid grid-cols-3 gap-2">
        {APPOINTMENT_TYPE_PRESETS.map((preset) => {
          const isSelected = appointmentType === preset.type;
          const isEm = preset.isEmergency;
          return (
            <button
              key={preset.type}
              type="button"
              onClick={() => handleSelectAppointmentType(preset.type)}
              className={`!h-auto !min-h-[44px] sm:!min-h-[34px] py-1 sm:py-0.5 px-2 sm:px-2.5 rounded-xl text-left flex flex-col justify-center transition-all cursor-pointer select-none active:scale-[0.99] border ${
                isSelected
                  ? isEm
                    ? "bg-rose-500/15 border-rose-500 text-rose-700 dark:text-rose-200 ring-1 ring-rose-500/40 shadow-xs font-semibold"
                    : "bg-[var(--primary-soft)] border-[var(--primary)] text-[var(--ink)] ring-1 ring-[var(--primary)]/30 shadow-xs font-semibold"
                  : isEm
                    ? "bg-[var(--paper)] border-[var(--line)] text-rose-700 dark:text-rose-300 hover:bg-rose-500/10"
                    : "bg-[var(--paper)] border-[var(--line)] text-[var(--ink)] hover:bg-[var(--paper-soft)]"
              }`}
              data-testid={`quick-booking-type-${preset.type}`}
              title={preset.description}
            >
              <div className="flex items-center gap-1.5 font-bold text-xs sm:text-sm">
                {isEm ? (
                  <Flame
                    size={15}
                    className="text-rose-600 dark:text-rose-400 shrink-0"
                  />
                ) : isSelected ? (
                  <Check size={14} className="stroke-[2.5] text-[var(--primary)] shrink-0" />
                ) : null}
                <span>{preset.label}</span>
              </div>
              <span
                className={`text-xs block mt-0.5 leading-tight ${
                  isSelected
                    ? isEm
                      ? "text-rose-700 dark:text-rose-300 font-medium"
                      : "text-[var(--primary)] font-medium"
                    : "text-[var(--muted)]"
                }`}
              >
                {preset.type === "emergency"
                  ? "CITO / Срочно"
                  : preset.type === "primary"
                    ? "Консультация"
                    : "По плану"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
