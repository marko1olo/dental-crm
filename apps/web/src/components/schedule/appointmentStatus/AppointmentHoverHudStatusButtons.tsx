import React from "react";
import {
  CalendarCheck,
  CheckCircle2,
  Clock,
  PhoneCall,
  UserCheck,
} from "lucide-react";
import type { Appointment } from "@dental/shared";
import { DenteButton } from "../../ui";

export interface AppointmentHoverHudStatusButtonsProps {
  appointmentId: string;
  displayStatus: Appointment["status"];
  handleQuickStatusChange: (status: Appointment["status"]) => void;
  onCloseHover: () => void;
}

export function AppointmentHoverHudStatusButtons({
  appointmentId,
  displayStatus,
  handleQuickStatusChange,
  onCloseHover,
}: AppointmentHoverHudStatusButtonsProps) {
  return (
    <div className="grid grid-cols-2 gap-1.5">
      <DenteButton
        variant={displayStatus === "planned" ? "primary" : "secondary"}
        size="sm"
        data-testid={`timeline-hover-status-planned-${appointmentId}`}
        onClick={(e) => {
          e.stopPropagation();
          void handleQuickStatusChange("planned");
          onCloseHover();
        }}
        title="Перевести в статус «Запланирован»"
        leftIcon={<Clock />}
      >
        Запланирован
      </DenteButton>
      <DenteButton
        variant={displayStatus === "confirmed" ? "primary" : "secondary"}
        size="sm"
        data-testid={`timeline-hover-status-confirmed-${appointmentId}`}
        onClick={(e) => {
          e.stopPropagation();
          void handleQuickStatusChange("confirmed");
          onCloseHover();
        }}
        title="Перевести в статус «Подтвержден пациентом»"
        leftIcon={<PhoneCall />}
      >
        Подтвержден
      </DenteButton>
      <DenteButton
        variant={displayStatus === "arrived" ? "primary" : "secondary"}
        size="sm"
        data-testid={`timeline-hover-status-arrived-${appointmentId}`}
        onClick={(e) => {
          e.stopPropagation();
          void handleQuickStatusChange("arrived");
          onCloseHover();
        }}
        title="Перевести в статус «Пациент в клинике / Ожидает»"
        leftIcon={<UserCheck />}
      >
        В клинике
      </DenteButton>
      <DenteButton
        variant={displayStatus === "in_treatment" ? "primary" : "secondary"}
        size="sm"
        data-testid={`timeline-hover-status-in-treatment-${appointmentId}`}
        onClick={(e) => {
          e.stopPropagation();
          void handleQuickStatusChange("in_treatment");
          onCloseHover();
        }}
        title="Перевести в статус «В кресле / На приёме»"
        leftIcon={<CalendarCheck />}
      >
        В кресле
      </DenteButton>
      <DenteButton
        variant={displayStatus === "completed" ? "primary" : "secondary"}
        size="sm"
        data-testid={`timeline-hover-status-completed-${appointmentId}`}
        onClick={(e) => {
          e.stopPropagation();
          void handleQuickStatusChange("completed");
          onCloseHover();
        }}
        className="col-span-2"
        title="Перевести в статус «Завершен / На оплату»"
        leftIcon={<CheckCircle2 />}
      >
        Завершен
      </DenteButton>
    </div>
  );
}
