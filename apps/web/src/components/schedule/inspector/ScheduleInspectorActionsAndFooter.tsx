import React from "react";
import { Check, Edit3 } from "lucide-react";
import type { Appointment } from "@dental/shared";
import { DenteButton } from "../../ui";
import { getAppointmentStatusBadgeClasses } from "../appointmentCardHelpers";
import { ScheduleInspectorStatusGrid } from "./ScheduleInspectorStatusGrid";

export interface ScheduleInspectorActionsAndFooterProps {
  appointmentId: string;
  status: Appointment["status"];
  createdAt?: string | undefined;
  normalizedStatus: string;
  onQuickStatusChange?: ((id: string, status: Appointment["status"]) => Promise<void> | void) | undefined;
  onOpenVisitClick: () => void;
  onEditAppointment?: (() => void) | undefined;
}

export const ScheduleInspectorActionsAndFooter: React.FC<ScheduleInspectorActionsAndFooterProps> = ({
  appointmentId,
  status,
  createdAt,
  normalizedStatus,
  onQuickStatusChange,
  onOpenVisitClick,
  onEditAppointment,
}) => (
  <>
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[var(--muted)] font-medium">Статус приёма:</span>
        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${getAppointmentStatusBadgeClasses(status)}`}>
          {normalizedStatus}
        </span>
      </div>

      {onQuickStatusChange && (
        <ScheduleInspectorStatusGrid
          appointmentId={appointmentId}
          status={status}
          onQuickStatusChange={onQuickStatusChange}
        />
      )}
    </div>

    <div className="flex flex-col gap-1.5 pt-1">
      <DenteButton
        variant="primary"
        size="md"
        fullWidth
        clinicalAutonomy
        onClick={onOpenVisitClick}
        className="schedule-inspector-start-visit-btn"
        data-testid="schedule-inspector-open-visit-btn"
        data-action-testid="schedule-inspector-start-visit-btn"
        title="Открыть карту приёма и начать приём"
        aria-label="Начать приём"
        leftIcon={<Check />}
      >
        Начать приём
      </DenteButton>

      {onEditAppointment && (
        <DenteButton
          variant="secondary"
          size="sm"
          fullWidth
          onClick={onEditAppointment}
          data-testid="schedule-inspector-edit-btn"
          leftIcon={<Edit3 />}
        >
          Редактировать запись
        </DenteButton>
      )}
    </div>

    <div className="text-[10px] text-[var(--muted)] text-center pt-2 border-t border-[var(--line)]">
      Запись #{appointmentId.slice(0, 8)}
      {createdAt && <span> · Создана {new Date(createdAt).toLocaleDateString("ru-RU")}</span>}
    </div>
  </>
);
