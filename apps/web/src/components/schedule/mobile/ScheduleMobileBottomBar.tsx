import React from "react";
import { Plus } from "lucide-react";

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
      <button
        type="button"
        className="primary-button schedule-mobile-primary-action-btn pointer-events-auto w-full h-[52px] min-h-[44px] rounded-xl bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] font-semibold text-base flex items-center justify-center gap-2 shadow-md active:scale-[0.98] transition-all cursor-pointer"
        onClick={onAction}
        data-testid="schedule-mobile-add-btn"
      >
        <Plus size={18} className="shrink-0 stroke-[2.5]" />
        <span>{label}</span>
      </button>
    </div>
  );
};
