import React from "react";
import { DenteEmptyState } from "../../ui/DenteEmptyState";

export interface ScheduleMobileEmptyDayProps {
  onAddAppointment: () => void;
}

export const ScheduleMobileEmptyDay: React.FC<ScheduleMobileEmptyDayProps> = () => {
  return (
    <DenteEmptyState
      illustration="schedule"
      title="На этот день записей нет"
      description="Выберите другой день выше или нажмите «Новая запись»."
      className="schedule-mobile-empty-day mt-3"
    />
  );
};
