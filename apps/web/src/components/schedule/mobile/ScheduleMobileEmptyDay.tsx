import React from "react";
import { Plus } from "lucide-react";
import { DenteEmptyState } from "../../ui/DenteEmptyState";

export interface ScheduleMobileEmptyDayProps {
  onAddAppointment: () => void;
}

export const ScheduleMobileEmptyDay: React.FC<ScheduleMobileEmptyDayProps> = () => {
  return (
    <DenteEmptyState
      illustration="schedule"
      title="На этот день записей нет"
      description="Выберите другой день на полосе недели или нажмите «+ Новая запись» внизу экрана"
      className="schedule-mobile-empty-day mt-3"
    />
  );
};
