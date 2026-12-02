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
  <div className="chairside-hud-footer flex items-center justify-between pt-2.5 border-t border-[var(--line)]">
    <div className="chairside-autonomy-note text-xs text-[var(--muted)]" data-testid="chairside-autonomy-note">
      Обратимые действия • Полный контроль врача
    </div>
    <div className="chairside-hud-apply-all-row flex items-center gap-2">
      <DenteButton
        type="button"
        variant="secondary"
        size="md"
        onClick={onDismissAll}
        className="chairside-hud-btn-dismiss btn-chairside-dismiss-all"
      >
        Сброс
      </DenteButton>
      <DenteButton
        type="button"
        variant="primary"
        size="md"
        onClick={onApplyAllActions}
        className="chairside-hud-btn-apply-all btn-chairside-apply-all"
        data-testid="chairside-btn-apply-all"
        leftIcon={<Check size={15} className="shrink-0" />}
      >
        Применить все предложения
      </DenteButton>
    </div>
  </div>
);
