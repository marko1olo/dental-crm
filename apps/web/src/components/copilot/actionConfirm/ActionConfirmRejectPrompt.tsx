import React from 'react';
import { X } from 'lucide-react';
import { DenteButton, DenteInput } from '../../ui/index.js';

interface ActionConfirmRejectPromptProps {
  actualCallId: string;
  rejectReason: string;
  disabled: boolean;
  onReasonChange: (val: string) => void;
  onConfirmReject: () => void;
  onCancelReject: () => void;
}

export const ActionConfirmRejectPrompt: React.FC<ActionConfirmRejectPromptProps> = ({
  actualCallId,
  rejectReason,
  disabled,
  onReasonChange,
  onConfirmReject,
  onCancelReject,
}) => {
  return (
    <div className="copilot-action-confirm-reject-box">
      <label className="copilot-action-confirm-field-label" htmlFor={`reject_reason_${actualCallId}`}>
        <span>Укажите причину отклонения (необязательно):</span>
      </label>
      <div className="copilot-action-confirm-reject-input-row">
        <DenteInput
          id={`reject_reason_${actualCallId}`}
          type="text"
          containerClassName="flex-1 min-w-0"
          className="copilot-action-confirm-input"
          placeholder="Например: Пациент передумал / Ошибка времени"
          value={rejectReason}
          onChange={(e) => onReasonChange(e.target.value)}
          autoFocus
          disabled={disabled}
        />
        <DenteButton
          type="button"
          variant="destructive"
          size="md"
          className="copilot-btn-destructive"
          onClick={onConfirmReject}
          disabled={disabled}
          leftIcon={<X size={15} />}
        >
          Подтвердить отмену
        </DenteButton>
        <DenteButton
          type="button"
          variant="secondary"
          size="md"
          className="copilot-btn-secondary"
          onClick={onCancelReject}
          disabled={disabled}
        >
          Назад
        </DenteButton>
      </div>
    </div>
  );
};
