import React from 'react';
import { ArrowRight, Zap } from 'lucide-react';
import type { ClinicalDiff } from './actionConfirmTypes';

interface ActionConfirmDiffBoxProps {
  clinicalDiff: ClinicalDiff;
}

export const ActionConfirmDiffBox: React.FC<ActionConfirmDiffBoxProps> = ({
  clinicalDiff,
}) => {
  return (
    <div className="copilot-action-confirm-diff-card" role="region" aria-label="Клинический диф изменений">
      <div className="copilot-action-confirm-diff-header">
        <span className="copilot-action-confirm-diff-target">
          <Zap size={13} className="copilot-action-confirm-diff-icon" />
          {clinicalDiff.target}
        </span>
        {clinicalDiff.badge && (
          <span className="copilot-action-confirm-diff-badge">{clinicalDiff.badge}</span>
        )}
      </div>

      {/* Классическая 2-колоночная сетка (Было -> Будет изменено) */}
      <div className="copilot-action-confirm-diff-grid">
        <div className="copilot-action-confirm-diff-box from">
          <span className="copilot-action-confirm-diff-tag">Было</span>
          <span className="copilot-action-confirm-diff-text break-words">{clinicalDiff.from}</span>
        </div>
        <div className="copilot-action-confirm-diff-arrow" aria-hidden="true">
          <ArrowRight size={14} />
        </div>
        <div className="copilot-action-confirm-diff-box to">
          <span className="copilot-action-confirm-diff-tag highlight">Будет изменено</span>
          <span className="copilot-action-confirm-diff-text highlight break-words line-clamp-4">{clinicalDiff.to}</span>
        </div>
      </div>

      {/* Contiguous Two-Phase Diff Inspector: зеленые строки + и красные строки - */}
      <div className="copilot-contiguous-diff mt-2 p-2 rounded-lg bg-[var(--paper-soft,#f4f7f6)] border border-[var(--line,rgba(15,118,110,0.15))] font-mono text-[11px] space-y-1">
        <div className="diff-line diff-del flex items-center gap-1.5 text-[var(--danger,#ef4444)] bg-[var(--danger-soft)] px-2 py-0.5 rounded">
          <span className="font-bold select-none">-</span>
          <span className="line-through opacity-85 break-words min-w-0">{clinicalDiff.from}</span>
        </div>
        <div className="diff-line diff-add flex items-center gap-1.5 text-[var(--teal-text)] bg-[var(--teal-soft)] px-2 py-0.5 rounded font-medium">
          <span className="font-bold select-none">+</span>
          <span className="break-words min-w-0 line-clamp-4">{clinicalDiff.to}</span>
        </div>
      </div>
    </div>
  );
};
