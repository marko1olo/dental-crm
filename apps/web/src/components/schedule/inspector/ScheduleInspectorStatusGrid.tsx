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
}) => (
  <div className="grid grid-cols-2 gap-1.5 pt-1">
    <DenteButton
      variant={status === "confirmed" ? "primary" : "secondary"}
      size="sm"
      onClick={() => onQuickStatusChange(appointmentId, "confirmed")}
      title="Отметить как подтверждённый"
      data-testid="schedule-inspector-status-confirmed"
      leftIcon={<Check />}
    >
      Подтверждён
    </DenteButton>

    <DenteButton
      variant={status === "arrived" ? "primary" : "secondary"}
      size="sm"
      onClick={() => onQuickStatusChange(appointmentId, "arrived")}
      title="Пациент пришёл в клинику и ожидает в холле"
      data-testid="schedule-inspector-status-arrived"
      leftIcon={<Clock />}
    >
      В холле
    </DenteButton>

    <DenteButton
      variant={isAppointmentInChair(status) ? "primary" : "secondary"}
      size="sm"
      onClick={() => onQuickStatusChange(appointmentId, "in_treatment")}
      title="Пациент сидит в кресле врача"
      data-testid="schedule-inspector-status-in-chair"
      leftIcon={<Armchair />}
    >
      В кресле
    </DenteButton>

    <DenteButton
      variant={status === "completed" ? "primary" : "secondary"}
      size="sm"
      onClick={() => onQuickStatusChange(appointmentId, "completed")}
      title="Приём завершён"
      data-testid="schedule-inspector-status-completed"
      leftIcon={<Check />}
    >
      Завершён
    </DenteButton>
  </div>
);
