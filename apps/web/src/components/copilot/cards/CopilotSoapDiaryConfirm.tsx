/**
 * CopilotSoapDiaryConfirm.tsx — Семантический компонент действий подтверждения дневника приёма.
 * Мандат 8ap: замена CopilotProtocol043Actions.tsx на чистый семантический клинический компонент.
 * Мандат 8e: свобода врача, отсутствие блокирующих disabled на сохранение.
 * Мандат 8am: ровно ОДНА Primary CTA кнопка var(--teal).
 */

import React from "react";
import { Check, CheckCircle2, RotateCcw } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

export interface CopilotSoapDiaryConfirmProps {
  savedStatus: boolean;
  onSave: () => void;
  onReject?: (() => void) | undefined;
  disabled?: boolean | undefined;
}

export type CopilotProtocol043ActionsProps = CopilotSoapDiaryConfirmProps;
export type CopilotSoapDiaryActionsProps = CopilotSoapDiaryConfirmProps;

export const CopilotSoapDiaryConfirm: React.FC<CopilotSoapDiaryConfirmProps> = ({
  savedStatus,
  onSave,
  onReject,
  disabled = false,
}) => {
  return (
    <div className="copilot-043-actions copilot-soap-diary-confirm">
      {savedStatus ? (
        <div className="copilot-043-success-box">
          <CheckCircle2 size={16} className="text-[var(--green,#10b981)]" />
          <span>Дневник приёма сохранён в медицинскую карту пациента</span>
        </div>
      ) : (
        <div style={{ display: "flex", gap: "8px", width: "100%", flexWrap: "wrap" }}>
          {onReject && (
            <DenteButton
              type="button"
              variant="secondary"
              size="md"
              className="copilot-btn-secondary"
              onClick={onReject}
              disabled={disabled}
              title="Отклонить предложенную запись"
              leftIcon={<RotateCcw size={14} />}
            >
              Отклонить
            </DenteButton>
          )}

          <DenteButton
            type="button"
            variant="primary"
            size="md"
            className="copilot-043-save-btn flex-1 min-w-[180px]"
            onClick={onSave}
            title="Внести дневник приёма в медицинскую карту"
            leftIcon={<Check size={16} />}
          >
            Внести в дневник
          </DenteButton>
        </div>
      )}
    </div>
  );
};

export const CopilotSoapDiaryActions = CopilotSoapDiaryConfirm;
export const CopilotProtocol043Actions = CopilotSoapDiaryConfirm;
