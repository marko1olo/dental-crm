/**
 * CopilotMessageFeed.tsx — Clinical message stream, fallback banner, diffs,
 * tool proposals, and real-time thinking milestones for CopilotStudioModal.
 */

import React from "react";
import { AlertTriangle, BookOpen, KeyRound } from "lucide-react";
import type { ActiveDiff, AiSpeedMode } from "../../../store/copilotStore";
import { DenteButton } from "../../ui/index.js";
import { ActiveDiffCard } from "../cards/ActiveDiffCard";
import { ConfigDiffPreviewCard } from "../ConfigDiffPreviewCard";
import { CopilotResultCard } from "../CopilotResultCard";
import { CopilotExecutedStepsSummary } from "../CopilotExecutedStepsSummary";
import { CopilotStudioToolProposalCard } from "../CopilotStudioToolProposalCard";
import { CopilotThinkingIndicator } from "../CopilotThinkingIndicator";
import { CopilotVisitClinicalDigest } from "../CopilotVisitClinicalDigest";
import type { CopilotLiveStep } from "../copilotToolHumanLabels";
import type { SecretInputPromptPayload } from "../SecretInputSheet";
import type { CopilotChatMessage } from "./copilotStudioHelpers";

export interface CopilotMessageFeedProps {
  messages: CopilotChatMessage[];
  activeTooth?: number | null | undefined;
  patientId?: string | null | undefined;
  activeDiff: ActiveDiff | null;
  applyActiveDiff: () => void;
  rejectActiveDiff: () => void;
  appliedActionIds: Set<string>;
  actionError: string | null;
  onApplyAction: (action?: CopilotChatMessage["actionProposal"]) => void;
  onRejectMessageAction: (messageId: string) => void;
  onSendMessage: (prompt: string) => void;
  onOpenSecretPrompt?: ((prompt: SecretInputPromptPayload) => void) | undefined;
  onRejectConfigDiff?: ((messageId: string) => void) | undefined;
  showTechnicalKeys?: boolean | undefined;
  isStreaming: boolean;
  showTypingAnimation?: boolean | undefined;
  isThinking?: boolean | undefined;
  speedMode: AiSpeedMode;
  showThinkingProcess: boolean;
  thoughtProcess?: string | undefined;
  currentThought: string;
  activeToolName: string | null;
  liveSteps?: readonly CopilotLiveStep[] | undefined;
  onStopStreaming?: (() => void) | undefined;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
}

function formatVisibleAssistantText(text: string): string {
  if (!text) return "";
  if (text.includes("[СУВЕРЕННЫЙ EBM КЛИНИЧЕСКИЙ ДВИЖОК")) {
    return "Локальный ассистент приёма: изменения зубной формулы и протокола готовы к сохранению в карту пациента.";
  }
  return text.replace(/в локальной БД PostgreSQL 18/gi, "в электронной карте пациента");
}

export const CopilotMessageFeed: React.FC<CopilotMessageFeedProps> = ({
  messages,
  activeTooth,
  patientId,
  activeDiff,
  applyActiveDiff,
  rejectActiveDiff,
  appliedActionIds,
  actionError,
  onApplyAction,
  onRejectMessageAction,
  onSendMessage,
  onOpenSecretPrompt,
  onRejectConfigDiff,
  showTechnicalKeys = false,
  isStreaming,
  showTypingAnimation = true,
  isThinking,
  speedMode,
  showThinkingProcess,
  thoughtProcess,
  currentThought,
  activeToolName,
  liveSteps,
  onStopStreaming,
  messagesEndRef,
}) => {
  const lastMsgId = messages[messages.length - 1]?.id;

  return (
    <div className="copilot-chat-messages-container flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 py-2 sm:py-3.5 space-y-2 sm:space-y-2.5">
      <CopilotVisitClinicalDigest
        activeTooth={activeTooth}
        patientId={patientId}
        onSendMessage={onSendMessage}
        showEmptyStateIfNoFindings={messages.length === 0}
      />

      {activeDiff && (
        <div className="my-2">
          <ActiveDiffCard diff={activeDiff} onApply={applyActiveDiff} onReject={rejectActiveDiff} />
        </div>
      )}

      {messages.map((m) => (
        <div key={m.id} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}>
          <div
            className={[
              "copilot-message-bubble max-w-full sm:max-w-[92%] p-2.5 sm:p-3.5 rounded-2xl text-xs leading-relaxed",
              m.role === "user"
                ? "copilot-message-user bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)]"
                : "copilot-message-assistant bg-[var(--paper)] border border-[var(--line)] shadow-sm text-[var(--ink)]",
            ].join(" ")}
          >
            {m.isOfflineFallback && (
              <div
                className={[
                  "copilot-offline-badge mb-2 px-2.5 py-1.5 rounded-xl bg-[var(--warn-soft)]",
                  "border border-[var(--warn)]/25 text-[var(--warn)] text-[11px] font-semibold",
                  "flex items-center gap-2 shrink-0",
                ].join(" ")}
              >
                <AlertTriangle size={14} className="shrink-0 text-[var(--warn)]" />
                <span>Автономный режим: используется локальный клинический словарь (без ИИ)</span>
              </div>
            )}
            {m.role === "assistant" &&
              m.executedSteps &&
              m.executedSteps.length > 0 &&
              !(isStreaming && m.id === lastMsgId) && (
                <CopilotExecutedStepsSummary
                  steps={m.executedSteps}
                  showTechnicalKeys={showTechnicalKeys}
                />
              )}
            <p className="whitespace-pre-wrap m-0">
              {formatVisibleAssistantText(m.text) || (isStreaming ? "Формирование ответа..." : "")}
              {isStreaming && showTypingAnimation !== false && m.id === lastMsgId && m.role === "assistant" && (
                <span className="copilot-typing-cursor inline-block w-1.5 h-3 bg-[var(--primary)] animate-pulse ml-1 align-middle" />
              )}
            </p>

            {m.actionProposal && !m.configDiffProposal && m.actionProposal.toolName !== "apply_clinic_settings_batch" && (
              <CopilotStudioToolProposalCard
                message={m}
                isActionApplied={Boolean(
                  m.applied || appliedActionIds.has(m.actionProposal.id),
                )}
                activeTooth={activeTooth}
                actionError={actionError}
                onApply={onApplyAction}
                onReject={() => onRejectMessageAction(m.id)}
              />
            )}

            {m.configDiffProposal ? (
              <div className="mt-2.5">
                <ConfigDiffPreviewCard
                  patches={m.configDiffProposal.patches}
                  reason={m.configDiffProposal.reason}
                  initialDiffs={m.configDiffProposal.initialDiffs}
                  affectedSummaryRu={m.configDiffProposal.affectedSummaryRu}
                  riskNoteRu={m.configDiffProposal.riskNoteRu}
                  confirmToken={m.configDiffProposal.confirmToken}
                  showTechnicalKeys={showTechnicalKeys}
                  onRejected={() => onRejectConfigDiff?.(m.id)}
                />
              </div>
            ) : null}

            {(() => {
              const secretPrompt = m.secretPrompt;
              if (!secretPrompt) return null;
              return (
                <div
                  className="mt-2.5 rounded-xl border border-[var(--primary)]/30 bg-[var(--primary)]/8 p-3 space-y-2"
                  data-testid="copilot-secret-prompt-card"
                >
                  <div className="flex items-start gap-2 text-xs text-[var(--ink)]">
                    <KeyRound className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <div className="font-semibold">{secretPrompt.labelRu}</div>
                      <div className="text-[var(--ink-muted)] mt-0.5">
                        {secretPrompt.messageRu || "Значение сохраняется напрямую в защищённый сейф клиники."}
                      </div>
                    </div>
                  </div>
                  <DenteButton
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onOpenSecretPrompt?.(secretPrompt)}
                    className="max-md:min-h-[44px]"
                    leftIcon={<KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                  >
                    <span>Ввести секретный ключ</span>
                  </DenteButton>
                </div>
              );
            })()}

            {Boolean(m.toolResult) && !m.configDiffProposal && !m.secretPrompt && (
              <div className="mt-2.5">
                <CopilotResultCard name={m.toolName || m.actionProposal?.toolName} result={m.toolResult} />
              </div>
            )}

            {m.citation && !m.configDiffProposal && !m.secretPrompt && (
              <div className="mt-2 pt-2 border-t border-[var(--line)] flex items-center gap-1.5 text-xs text-[var(--primary)] font-medium">
                <BookOpen size={11} />
                <span>{m.citation}</span>
              </div>
            )}
          </div>
          <span className="text-xs text-[var(--muted)] mt-1 px-1">{m.timestamp}</span>
        </div>
      ))}

      <CopilotThinkingIndicator
        isThinking={isStreaming || Boolean(isThinking)}
        activeTooth={activeTooth}
        speedMode={speedMode}
        showThinkingProcess={showThinkingProcess}
        thoughtProcess={thoughtProcess || currentThought || undefined}
        currentToolName={activeToolName}
        liveSteps={liveSteps}
        onStop={isStreaming ? onStopStreaming : undefined}
        showTechnicalKeys={showTechnicalKeys}
      />
      <div ref={messagesEndRef} />
    </div>
  );
};
