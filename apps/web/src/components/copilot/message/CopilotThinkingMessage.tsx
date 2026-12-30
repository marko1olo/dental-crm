/**
 * @file CopilotThinkingMessage.tsx
 * @description In-feed Extended Thinking message with accordion & duration timer (Mandate 8b <= 90 lines).
 */

import React, { useState, useEffect } from 'react';
import { Brain, ChevronDown } from 'lucide-react';
import type { CopilotUiMessage } from '../copilotTypes';
import { DenteButton } from '../../ui/index.js';

export interface CopilotThinkingMessageProps {
  message: Extract<CopilotUiMessage, { kind: 'thinking' }>;
}

export const CopilotThinkingMessage: React.FC<CopilotThinkingMessageProps> = ({ message }) => {
  const [expanded, setExpanded] = useState(false);
  const isStreaming = Boolean(message.streaming);
  const [elapsed, setElapsed] = useState<number>(() => {
    if (message.durationMs) return Number((message.durationMs / 1000).toFixed(1));
    return 0;
  });

  useEffect(() => {
    if (!isStreaming) return;
    const interval = setInterval(() => {
      setElapsed((prev) => Number((prev + 0.1).toFixed(1)));
    }, 100);
    return () => clearInterval(interval);
  }, [isStreaming]);

  const durationText = message.durationMs
    ? (message.durationMs / 1000).toFixed(1)
    : elapsed.toFixed(1);

  return (
    <div className="copilot-thinking-box my-1.5 rounded-xl border border-[var(--line,rgba(15,118,110,0.15))] bg-[var(--paper-soft,rgba(15,118,110,0.04))] text-xs overflow-hidden transition-all duration-200">
      <DenteButton
        type="button"
        variant="ghost"
        size="sm"
        fullWidth
        onClick={() => setExpanded(!expanded)}
        className="h-auto p-2.5 px-3 justify-between text-left hover:bg-[var(--teal-surface)]"
        aria-expanded={expanded}
        rightIcon={<ChevronDown size={14} className={`text-[var(--muted,#64748b)] transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`} />}
      >
        <div className="flex items-center gap-2 text-[var(--primary-text)] font-semibold truncate">
          <Brain size={13} className={isStreaming ? 'animate-pulse text-[var(--primary-text)]' : ''} />
          <span>{`Мышление модели (${durationText}с) • ${expanded ? 'Свернуть' : 'Раскрыть'}`}</span>
        </div>
      </DenteButton>

      {expanded && (
        <div className="p-3 pt-2 border-t border-[var(--line,rgba(15,118,110,0.15))] bg-[var(--paper,#ffffff)]/80 text-xs font-mono leading-relaxed text-[var(--ink)] whitespace-pre-wrap">
          {message.text}
          {isStreaming && <span className="inline-block w-1.5 h-3 ml-1 bg-[var(--primary)] animate-pulse align-middle" />}
        </div>
      )}
    </div>
  );
};
