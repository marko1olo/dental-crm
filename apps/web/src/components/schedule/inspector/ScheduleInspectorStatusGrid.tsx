import React from "react";
import { Check, Clock, Armchair } from "lucide-react";
import type { Appointment } from "@dental/shared";
import { DenteButton } from "../../ui";
import { isAppointmentInChair } from "../appointmentCardHelpers";

export interface ScheduleInspectorStatusGridProps {
  appointmentId: string;
  status: Appointment["status"];
  onQuickStatusChange: (id: string, status: Appointment["status"]) => Promise<void> | void;
}

export const ScheduleInspectorStatusGrid: React.FC<ScheduleInspectorStatusGridProps> = ({
  appointmentId,
  status,
  onQuickStatusChange,
}) => {
  const activeChipClass =
    "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)]/60 font-semibold shadow-2xs";
  const btnLayoutClass = "!px-1.5 !gap-1";

  return (
    <div className="grid grid-cols-2 gap-1.5 pt-1">
      <DenteButton
        variant="secondary"
        size="sm"
        onClick={() => onQuickStatusChange(appointmentId, "confirmed")}
        title="Отметить как подтверждённый"
        data-testid="schedule-inspector-status-confirmed"
        aria-pressed={status === "confirmed"}
        className={`${btnLayoutClass} ${status === "confirmed" ? activeChipClass : ""}`}
        leftIcon={<Check />}
      >
        Подтверждён
      </DenteButton>

      <DenteButton
        variant="secondary"
        size="sm"
        onClick={() => onQuickStatusChange(appointmentId, "arrived")}
        title="Пациент пришёл в клинику и ожидает в холле"
        data-testid="schedule-inspector-status-arrived"
        aria-pressed={status === "arrived"}
        className={`${btnLayoutClass} ${status === "arrived" ? activeChipClass : ""}`}
        leftIcon={<Clock />}
      >
        В холле
      </DenteButton>

      <DenteButton
        variant="secondary"
        size="sm"
        onClick={() => onQuickStatusChange(appointmentId, "in_treatment")}
        title="Пациент сидит в кресле врача"
        data-testid="schedule-inspector-status-in-chair"
        aria-pressed={isAppointmentInChair(status)}
        className={`${btnLayoutClass} ${isAppointmentInChair(status) ? activeChipClass : ""}`}
        leftIcon={<Armchair />}
      >
        В кресле
      </DenteButton>

      <DenteButton
        variant="secondary"
        size="sm"
        onClick={() => onQuickStatusChange(appointmentId, "completed")}
        title="Приём завершён"
        data-testid="schedule-inspector-status-completed"
        aria-pressed={status === "completed"}
        className={`${btnLayoutClass} ${status === "completed" ? activeChipClass : ""}`}
        leftIcon={<Check />}
      >
        Завершён
      </DenteButton>
    </div>
  );
};
