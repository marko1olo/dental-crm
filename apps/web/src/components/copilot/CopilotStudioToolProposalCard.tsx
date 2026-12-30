/**
 * CopilotStudioToolProposalCard.tsx — Structured Tool Execution Card with Two-Phase Contiguous Diff for proposals.
 * Mandate 8b (< 100 lines), Mandate 8e (Autonomous 1-click confirmation), Mandate 8am (design tokens).
 */

import React from "react";
import { Check, Activity } from "lucide-react";
import type { CopilotChatMessage } from "./CopilotStudioModal";
import type { CopilotActionProposalItem } from "./studio/copilotStudioHelpers";
import { DenteButton } from "../ui/index.js";

export interface CopilotStudioToolProposalCardProps {
  message: CopilotChatMessage;
  proposalOverride?: CopilotActionProposalItem | undefined;
  applyButtonVariant?: "primary" | "secondary" | undefined;
  isActionApplied: boolean;
  activeTooth?: number | null | undefined;
  actionError: string | null;
  onApply: (action: CopilotChatMessage["actionProposal"]) => void;
  onReject: () => void;
}

export const CopilotStudioToolProposalCard: React.FC<CopilotStudioToolProposalCardProps> = ({
  message,
  proposalOverride,
  applyButtonVariant = "primary",
  isActionApplied,
  activeTooth,
  actionError,
  onApply,
  onReject,
}) => {
  const proposal = proposalOverride ?? message.actionProposal;
  if (!proposal) return null;

  if (isActionApplied) {
    return (
      <div
        className="copilot-tool-execution-card mt-2.5 p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-1.5 text-[11px] opacity-80"
        data-testid="copilot-tool-proposal-applied"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-bold text-[var(--ink)]">
            <Check size={13} className="text-[var(--primary-text)]" />
            <span>{proposal.description}</span>
          </div>
          <span className="px-2 py-0.5 rounded text-xs font-bold bg-[var(--primary-soft)] text-[var(--primary-text)] border border-[var(--primary)]/25">
            Применено
          </span>
        </div>
      </div>
    );
  }

  const rawTooth = proposal.payload?.tooth ?? proposal.payload?.toothNumber ?? (activeTooth ?? null);
  const proposalTooth = rawTooth !== null && rawTooth !== undefined ? Number(rawTooth) : null;
  const toolShort = proposal.toolName.split('.').pop() || proposal.toolName;
  const toothSuffix = proposalTooth ? ` (Зуб ${proposalTooth})` : "";
  const descriptionMentionsTooth =
    proposalTooth !== null && new RegExp(`\\b${proposalTooth}\\b`).test(proposal.description);
  const nextStateText =
    proposalTooth && !descriptionMentionsTooth
      ? `Зуб ${proposalTooth}: ${proposal.description}`
      : proposal.description;
  const actionTitle = toolShort.includes("Soap") || toolShort.includes("Diary") || toolShort.includes("Visit")
    ? `Дневник приёма${toothSuffix}`
    : toolShort.includes("Tooth")
      ? `Обновление одонтограммы${toothSuffix}`
      : `Клинический протокол${toothSuffix}`;

  return (
    <div
      className="copilot-tool-execution-card mt-2 p-2.5 sm:p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--primary)]/30 space-y-1.5 sm:space-y-2 text-xs"
      data-testid="copilot-tool-proposal-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-[var(--ink)]">
          <Activity size={13} className="text-[var(--primary-text)]" />
          <span>{actionTitle}</span>
        </div>
        <span className="px-2 py-0.5 rounded text-xs font-bold bg-[var(--warn-soft)] text-[var(--warn)] border border-[var(--warn)]/25">
          Требуется подтверждение
        </span>
      </div>
      <div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-xs space-y-1.5">
        <div className="flex items-center gap-2 text-[var(--ink-2,var(--muted))]">
          <span className="text-xs font-medium text-[var(--ink-2,var(--muted))] w-14 shrink-0">Было:</span>
          <span className="line-through text-[var(--ink-2,var(--muted))]">{proposalTooth ? `Зуб ${proposalTooth}: Без патологии / Интактный` : "Без патологии / Интактный"}</span>
        </div>
        <div className="flex items-center gap-2 text-[var(--ink)] font-medium">
          <span className="text-xs font-semibold text-[var(--ink)] w-14 shrink-0">Станет:</span>
          <span className="text-[var(--ink)] font-semibold">{nextStateText}</span>
        </div>
      </div>
      {actionError && (
        <div className="p-2 rounded-lg bg-[var(--danger-soft)] border border-[var(--danger)]/30 flex items-center justify-between gap-2 text-xs text-[var(--danger)]">
          <span>{actionError}</span>
          <DenteButton
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => onApply(proposal)}
          >
            Повторить
          </DenteButton>
        </div>
      )}
      <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2 pt-1">
        <DenteButton
          type="button"
          variant="secondary"
          size="md"
          onClick={onReject}
          className="shrink-0 px-3 max-md:min-h-[44px] text-[var(--ink-2,var(--muted))] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)]"
        >
          Отклонить
        </DenteButton>
        <DenteButton
          type="button"
          variant={applyButtonVariant}
          size="md"
          data-testid="copilot-primary-apply-cta"
          onClick={() => onApply(proposal)}
          className={
            applyButtonVariant === "primary"
              ? "dente-btn-primary copilot-primary-cta sm:flex-1 min-w-0 px-3"
              : "sm:flex-1 min-w-0 px-3 max-md:min-h-[44px] font-semibold"
          }
          leftIcon={<Check size={14} />}
        >
          Применить в карту
        </DenteButton>
      </div>
    </div>
  );
};
