import React from "react";
import { Check } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

export interface ChairsideHUDFooterProps {
  onDismissAll: () => void;
  onApplyAllActions: () => void;
}

export const ChairsideHUDFooter: React.FC<ChairsideHUDFooterProps> = ({
  onDismissAll,
  onApplyAllActions,
}) => (
  <div className="chairside-hud-footer">
    <div className="chairside-autonomy-note text-xs text-[var(--muted)]" data-testid="chairside-autonomy-note">
      Изменения в карту можно отменить
    </div>
    <div className="chairside-hud-apply-all-row flex items-center gap-2">
      <DenteButton
        type="button"
        variant="secondary"
        size="md"
        onClick={onDismissAll}
        className="chairside-hud-btn-dismiss btn-chairside-dismiss-all shrink-0"
      >
        Сброс
      </DenteButton>
      <DenteButton
        type="button"
        variant="primary"
        size="md"
        onClick={onApplyAllActions}
        className="chairside-hud-btn-apply-all btn-chairside-apply-all flex-1 sm:flex-none"
        data-testid="chairside-btn-apply-all"
        leftIcon={<Check size={15} className="shrink-0" />}
      >
        Применить все предложения
      </DenteButton>
    </div>
  </div>
);
