import React from "react";
import { Plus } from "lucide-react";
import { DenteButton } from "../../ui";

export interface ScheduleMobileBottomBarProps {
  isVisible: boolean;
  onAction: () => void;
  label?: string;
}

export const ScheduleMobileBottomBar: React.FC<ScheduleMobileBottomBarProps> = ({
  isVisible,
  onAction,
  label = "+ Записать визит",
}) => {
  if (!isVisible) return null;

  return (
    <div
      className="schedule-mobile-bottom-bar fixed bottom-[calc(56px+env(safe-area-inset-bottom,0px))] left-0 right-0 w-full max-w-[100vw] overflow-x-clip z-50 px-3 py-2 bg-transparent border-0 shadow-none pointer-events-none box-border"
    >
      <DenteButton
        variant="primary"
        size="lg"
        fullWidth
        clinicalAutonomy
        className="schedule-mobile-primary-action-btn h-[52px] min-h-[44px] pointer-events-auto shadow-md"
        onClick={onAction}
        data-testid="schedule-mobile-add-btn"
        leftIcon={<Plus />}
      >
        {label}
      </DenteButton>
    </div>
  );
};
