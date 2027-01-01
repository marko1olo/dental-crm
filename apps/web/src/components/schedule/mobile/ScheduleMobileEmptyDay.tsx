import React from "react";
import { Plus } from "lucide-react";
import { DenteEmptyState } from "../../ui/DenteEmptyState";

export interface ScheduleMobileEmptyDayProps {
  onAddAppointment: () => void;
}

export const ScheduleMobileEmptyDay: React.FC<ScheduleMobileEmptyDayProps> = ({
  onAddAppointment,
}) => {
  return (
    <DenteEmptyState
      illustration="schedule"
      title="На этот день записей нет"
      description="Выберите другой день выше или нажмите «Новая запись»."
      actionLabel="Новая запись"
      actionIcon={<Plus className="w-4 h-4 shrink-0" />}
      onAction={onAddAppointment}
      className="schedule-mobile-empty-day mt-3"
    />
  );
};
