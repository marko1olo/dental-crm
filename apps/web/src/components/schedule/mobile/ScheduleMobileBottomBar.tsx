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
      className="schedule-mobile-bottom-bar shrink-0 fixed inset-x-0 bottom-[calc(var(--bottom-nav-height,68px)+env(safe-area-inset-bottom,0px))] w-full max-w-[100vw] overflow-x-clip z-30 px-3 py-2 bg-[var(--paper)] border-t border-[var(--line)] rounded-none shadow-[0_-4px_12px_rgba(0,0,0,0.06)] dark:shadow-[0_-4px_12px_rgba(0,0,0,0.3)] box-border"
    >
      <DenteButton
        variant="primary"
        size="lg"
        fullWidth
        clinicalAutonomy
        className="schedule-mobile-primary-action-btn h-[52px] min-h-[44px] pointer-events-auto shadow-sm"
        onClick={onAction}
        data-testid="schedule-mobile-add-btn"
        leftIcon={<Plus />}
      >
        {label}
      </DenteButton>
    </div>
  );
};
