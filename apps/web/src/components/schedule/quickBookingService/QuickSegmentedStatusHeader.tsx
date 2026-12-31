import { CheckCircle2, Clock, Flame, Zap } from "lucide-react";
import React from "react";
import { DenteSegmented } from "../../ui";
import type { QuickPresetChipsBarProps } from "./types";

export function QuickSegmentedStatusHeader({
  appointmentType,
  handleSelectAppointmentType,
  status,
  setStatus,
  reason,
  setReason,
}: Pick<
  QuickPresetChipsBarProps,
  | "appointmentType"
  | "handleSelectAppointmentType"
  | "status"
  | "setStatus"
  | "reason"
  | "setReason"
>) {
  const activeMode: "planned" | "emergency" | "confirmed" =
    appointmentType === "emergency"
      ? "emergency"
      : status === "confirmed"
        ? "confirmed"
        : "planned";

  return (
    <div className="space-y-1" data-testid="expo26-segmented-status-container">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-[var(--ink-muted)] flex items-center gap-1.5">
          <CheckCircle2 size={13} className="text-[var(--primary-text)] shrink-0" aria-hidden="true" />
          <span>Приоритет записи</span>
        </span>
        {appointmentType === "emergency" && (
          <span className="inline-flex rounded-md bg-[var(--paper)] shrink-0">
            <span
              className="px-2 py-0.5 rounded-md bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] text-xs font-bold inline-flex items-center gap-1"
              data-testid="cito-slot-priority-badge"
            >
              <Zap size={11} className="text-current shrink-0" aria-hidden="true" />
              <span>Срочно</span>
            </span>
          </span>
        )}
      </div>
      <div data-testid="expo26-segmented-status">
        <DenteSegmented<"planned" | "emergency" | "confirmed">
          size="sm"
          fullWidth
          value={activeMode}
          ariaLabel="Приоритет записи"
          onChange={(mode) => {
            if (mode === "planned") {
              setStatus("planned");
              if (appointmentType === "emergency") {
                handleSelectAppointmentType("secondary");
              }
            } else if (mode === "emergency") {
              handleSelectAppointmentType("emergency");
              if (!reason.includes("Срочно")) {
                setReason(
                  reason
                    ? `Срочно! Острая боль, ${reason}`
                    : "Срочно! Острая боль",
                );
              }
            } else {
              if (appointmentType === "emergency") {
                handleSelectAppointmentType("secondary");
              }
              setStatus("confirmed");
            }
          }}
          options={[
            {
              value: "planned",
              label: "Плановый",
              icon: <Clock className="w-3.5 h-3.5" />,
              testId: "expo26-status-planned",
            },
            {
              value: "emergency",
              label: "Срочно",
              icon: <Flame className="w-3.5 h-3.5" />,
              testId: "expo26-status-emergency",
            },
            {
              value: "confirmed",
              label: "Подтверждён",
              icon: <CheckCircle2 className="w-3.5 h-3.5" />,
              testId: "expo26-status-confirmed",
            },
          ]}
        />
      </div>
    </div>
  );
}
