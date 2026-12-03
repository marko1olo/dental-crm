/**
 * CopilotStudioToolProposalCard.tsx — Structured Tool Execution Card with Two-Phase Contiguous Diff for proposals.
 * Mandate 8b (< 100 lines), Mandate 8e (Autonomous 1-click confirmation), Mandate 8am (design tokens).
 */

import React from "react";
import { Check, Activity } from "lucide-react";
import type { CopilotChatMessage } from "./CopilotStudioModal";
import { DenteButton } from "../ui/index.js";

export interface CopilotStudioToolProposalCardProps {
  message: CopilotChatMessage;
  isActionApplied: boolean;
  activeTooth?: number | null | undefined;
  actionError: string | null;
  onApply: (action: CopilotChatMessage["actionProposal"]) => void;
  onReject: () => void;
}

export const CopilotStudioToolProposalCard: React.FC<CopilotStudioToolProposalCardProps> = ({
  message,
  isActionApplied,
  activeTooth,
  actionError,
  onApply,
  onReject,
}) => {
  if (!message.actionProposal) return null;

  if (isActionApplied) {
    return (
      <div className="copilot-tool-execution-card mt-2.5 p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-1.5 text-[11px] opacity-80">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-bold text-[var(--ink)]">
            <Check size={13} className="text-[var(--primary)]" />
            <span>{message.actionProposal.description}</span>
          </div>
          <span className="px-2 py-0.5 rounded text-xs font-bold bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/25">
            Применено
          </span>
        </div>
      </div>
    );
  }

  const rawTooth = message.actionProposal.payload?.tooth ?? message.actionProposal.payload?.toothNumber ?? (activeTooth ?? null);
  const proposalTooth = rawTooth !== null && rawTooth !== undefined ? Number(rawTooth) : null;
  const toolShort = message.actionProposal.toolName.split('.').pop() || message.actionProposal.toolName;
  const toothSuffix = proposalTooth ? ` (Зуб ${proposalTooth})` : "";
  const actionTitle = toolShort.includes("Soap") || toolShort.includes("Diary") || toolShort.includes("Visit")
    ? `Дневник приёма${toothSuffix}`
    : toolShort.includes("Tooth")
      ? `Обновление одонтограммы${toothSuffix}`
      : `Клинический протокол${toothSuffix}`;

  return (
    <div className="copilot-tool-execution-card mt-2 p-2.5 sm:p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--primary)]/30 space-y-1.5 sm:space-y-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-[var(--ink)]">
          <Activity size={13} className="text-[var(--primary)]" />
          <span>{actionTitle}</span>
        </div>
        <span className="px-2 py-0.5 rounded text-xs font-bold bg-[var(--warn-soft)] text-[var(--warn)] border border-[var(--warn)]/25">
          Требуется подтверждение
        </span>
      </div>
      <div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-xs space-y-1.5">
        <div className="flex items-center gap-2 text-[var(--muted)]">
          <span className="text-xs font-medium text-[var(--muted)] w-14 shrink-0">Было:</span>
          <span className="line-through opacity-75">{proposalTooth ? `Зуб ${proposalTooth}: Без патологии / Интактный` : "Без патологии / Интактный"}</span>
        </div>
        <div className="flex items-center gap-2 text-[var(--ink)] font-medium">
          <span className="text-xs font-semibold text-[var(--primary)] w-14 shrink-0">Станет:</span>
          <span className="text-[var(--primary)] font-semibold">{proposalTooth ? `Зуб ${proposalTooth}: ${message.actionProposal.description}` : message.actionProposal.description}</span>
        </div>
      </div>
      {actionError && (
        <div className="p-2 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/30 flex items-center justify-between text-xs text-[var(--danger)]">
          <span>{actionError}</span>
          <DenteButton
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => onApply(message.actionProposal)}
          >
            Повторить попытку
          </DenteButton>
        </div>
      )}
      <div className="flex items-center gap-2 pt-1">
        <DenteButton
          type="button"
          variant="secondary"
          size="md"
          onClick={onReject}
          className="shrink-0 px-3 text-[var(--muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)]"
        >
          Отклонить
        </DenteButton>
        <DenteButton
          type="button"
          variant="primary"
          size="md"
          data-testid="copilot-primary-apply-cta"
          onClick={() => onApply(message.actionProposal)}
          className="copilot-primary-cta flex-1 min-w-0 px-3"
          leftIcon={<Check size={14} />}
        >
          Применить в карту
        </DenteButton>
      </div>
    </div>
  );
};
