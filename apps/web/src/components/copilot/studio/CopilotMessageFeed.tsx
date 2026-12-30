/**
 * CopilotMessageFeed.tsx — Clinical message stream, fallback banner, diffs,
 * tool proposals, and real-time thinking milestones for CopilotStudioModal.
 */

import React from "react";
import { AlertTriangle, BookOpen, CheckCheck, KeyRound, Square, Volume2 } from "lucide-react";
import type { ActiveDiff, AiSpeedMode } from "../../../store/copilotStore";
import { DenteButton } from "../../ui/index.js";
import { ActiveDiffCard } from "../cards/ActiveDiffCard";
import { ConfigDiffPreviewCard } from "../ConfigDiffPreviewCard";
import { CopilotResultCard } from "../CopilotResultCard";
import { CopilotExecutedStepsSummary } from "../CopilotExecutedStepsSummary";
import { CopilotMarkdown } from "../CopilotMarkdown";
import { CopilotStudioToolProposalCard } from "../CopilotStudioToolProposalCard";
import { CopilotThinkingIndicator } from "../CopilotThinkingIndicator";
import { CopilotTurnSummaryCard } from "../CopilotTurnSummaryCard";
import { CopilotVisitClinicalDigest } from "../CopilotVisitClinicalDigest";
import { executeCopilotDeepLink } from "../copilotUiActionExecutor";
import type { CopilotLiveStep } from "../copilotToolHumanLabels";
import type { SecretInputPromptPayload } from "../SecretInputSheet";
import { isPlainRecord } from "../../../utils/typeGuards";
import type { CopilotActionProposalItem, CopilotChatMessage } from "./copilotStudioHelpers";

function isConfirmationStubResult(raw: unknown): boolean {
  if (!isPlainRecord(raw)) return false;
  return (
    raw.status === "confirmation_required" ||
    raw.confirmationRequired === true ||
    raw.requiresConfirmation === true
  );
}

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
  onApplyAllActions?: ((actions: readonly CopilotActionProposalItem[]) => void) | undefined;
  batchConfirmProgress?: { readonly current: number; readonly total: number } | null | undefined;
  /** When doctor types a follow-up in the composer, Send takes Primary CTA so strictly 1 Primary exists */
  suppressProposalPrimaryCta?: boolean | undefined;
  onRejectMessageAction: (messageId: string, actionId?: string) => void;
  onSendMessage: (prompt: string) => void;
  onDeepLinkClick?: ((target: string) => void) | undefined;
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
  speakingMessageId?: string | null | undefined;
  onToggleSpeakMessage?: ((messageId: string, text: string) => void) | undefined;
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
  onApplyAllActions,
  batchConfirmProgress,
  suppressProposalPrimaryCta = false,
  onRejectMessageAction,
  onSendMessage,
  onDeepLinkClick,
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
  speakingMessageId = null,
  onToggleSpeakMessage,
  messagesEndRef,
}) => {
  const lastMsgId = messages[messages.length - 1]?.id;
  const handleDeepLink = (target: string) => {
    if (onDeepLinkClick) {
      onDeepLinkClick(target);
    } else {
      executeCopilotDeepLink(target, { patientId });
    }
  };

  return (
    <div className="copilot-chat-messages-container flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 pt-4 pb-5 space-y-2.5">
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
                  onDeepLinkClick={handleDeepLink}
                />
              )}
            {m.role === "assistant" ? (
              <div className="copilot-message-markdown">
                {formatVisibleAssistantText(m.text) ? (
                  <CopilotMarkdown text={formatVisibleAssistantText(m.text)} />
                ) : isStreaming ? (
                  <p className="m-0 text-xs text-[var(--ink)]">Формирование ответа...</p>
                ) : null}
                {isStreaming && showTypingAnimation !== false && m.id === lastMsgId && (
                  <span className="copilot-typing-cursor inline-block w-1.5 h-3 bg-[var(--primary)] animate-pulse ml-1 align-middle" />
                )}
              </div>
            ) : (
              <p className="whitespace-pre-wrap m-0">{m.text}</p>
            )}
            {m.role === "assistant" &&
              m.turnSummary &&
              !(isStreaming && m.id === lastMsgId) && (
                <CopilotTurnSummaryCard
                  summary={m.turnSummary}
                  onSelectNextStep={onSendMessage}
                />
              )}

            {(() => {
              if (m.configDiffProposal) return null;
              const rawProposals: CopilotActionProposalItem[] =
                m.actionProposals && m.actionProposals.length > 0
                  ? m.actionProposals
                  : m.actionProposal
                    ? [m.actionProposal]
                    : [];
              const visibleProposals = rawProposals.filter(
                (p) => p.toolName !== "apply_clinic_settings_batch",
              );
              if (visibleProposals.length === 0) return null;
              const unappliedProposals = visibleProposals.filter(
                (p) => !(m.applied || appliedActionIds.has(p.id)),
              );
              const hasBatchConfirmBar = unappliedProposals.length >= 2 && Boolean(onApplyAllActions);
              const isBatchPrimary = hasBatchConfirmBar && !suppressProposalPrimaryCta;
              const isSingleCardPrimary = !hasBatchConfirmBar && !suppressProposalPrimaryCta;
              const isConfirmingBatch = Boolean(batchConfirmProgress);
              return (
                <div className="space-y-2 mt-2" data-testid="copilot-proposals-group">
                  {hasBatchConfirmBar && onApplyAllActions && (
                    <div
                      className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--primary)]/30 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                      data-testid="copilot-batch-confirm-bar"
                    >
                      <span className="font-semibold text-[var(--ink)]">
                        {isConfirmingBatch && batchConfirmProgress
                          ? `Подтверждаем шаг ${batchConfirmProgress.current} из ${batchConfirmProgress.total}`
                          : `Ожидают подтверждения: ${unappliedProposals.length}`}
                      </span>
                      <DenteButton
                        type="button"
                        variant={isBatchPrimary ? "primary" : "secondary"}
                        size="md"
                        onClick={() => {
                          if (!isConfirmingBatch) onApplyAllActions(unappliedProposals);
                        }}
                        aria-busy={isConfirmingBatch || undefined}
                        className={
                          isBatchPrimary
                            ? "dente-btn-primary h-9 px-3.5 max-md:w-full max-md:min-h-[44px] max-md:h-11 max-md:px-4 rounded-lg max-md:rounded-xl bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)] border border-transparent font-semibold shrink-0"
                            : "h-9 px-3.5 max-md:w-full max-md:min-h-[44px] max-md:h-11 max-md:px-4 rounded-lg max-md:rounded-xl font-semibold shrink-0"
                        }
                        leftIcon={<CheckCheck size={15} className={isBatchPrimary ? "shrink-0 text-[var(--primary-fg)]" : "shrink-0"} aria-hidden="true" />}
                        data-testid="copilot-confirm-all-btn"
                      >
                        {isConfirmingBatch && batchConfirmProgress
                          ? `Выполняю ${batchConfirmProgress.current} из ${batchConfirmProgress.total}`
                          : `Подтвердить все (${unappliedProposals.length})`}
                      </DenteButton>
                    </div>
                  )}
                  {visibleProposals.map((proposal) => (
                    <CopilotStudioToolProposalCard
                      key={proposal.id}
                      message={m}
                      proposalOverride={proposal}
                      applyButtonVariant={isSingleCardPrimary ? "primary" : "secondary"}
                      isActionApplied={Boolean(m.applied || appliedActionIds.has(proposal.id))}
                      activeTooth={activeTooth}
                      actionError={actionError}
                      onApply={onApplyAction}
                      onReject={() => onRejectMessageAction(m.id, proposal.id)}
                    />
                  ))}
                </div>
              );
            })()}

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
                  className="mt-2.5 rounded-xl border border-[var(--primary)]/30 bg-[var(--teal-surface)] p-3 space-y-2"
                  data-testid="copilot-secret-prompt-card"
                >
                  <div className="flex items-start gap-2 text-xs text-[var(--ink)]">
                    <KeyRound className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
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

            {Boolean(m.toolResult) &&
              !isConfirmationStubResult(m.toolResult) &&
              !m.turnSummary &&
              !m.configDiffProposal &&
              !m.secretPrompt && (
              <div className="mt-2.5">
                <CopilotResultCard name={m.toolName || m.actionProposal?.toolName} result={m.toolResult} />
              </div>
            )}

            {m.citation && !m.configDiffProposal && !m.secretPrompt && (
              <div className="mt-2 pt-2 border-t border-[var(--line)] flex items-center gap-1.5 text-xs text-[var(--primary-text)] font-medium">
                <BookOpen size={11} />
                <span>{m.citation}</span>
              </div>
            )}
          </div>
          <div className="mt-1 px-1 flex items-center gap-2">
            <span className="text-xs text-[var(--muted)]">{m.timestamp}</span>
            {m.role === "assistant" &&
              onToggleSpeakMessage &&
              !(isStreaming && m.id === lastMsgId) &&
              formatVisibleAssistantText(m.text).trim().length > 0 && (
                <DenteButton
                  type="button"
                  variant={speakingMessageId === m.id ? "secondary" : "ghost"}
                  size="sm"
                  aria-pressed={speakingMessageId === m.id}
                  data-testid="copilot-message-tts-btn"
                  className={[
                    "max-md:min-h-[44px]",
                    speakingMessageId === m.id
                      ? "border-[var(--primary)]/40 text-[var(--primary-text)]"
                      : "text-[var(--muted)] hover:text-[var(--ink)]",
                  ].join(" ")}
                  aria-label={
                    speakingMessageId === m.id
                      ? "Остановить озвучку ответа"
                      : "Озвучить ответ ассистента"
                  }
                  leftIcon={
                    speakingMessageId === m.id ? (
                      <Square size={12} className="shrink-0" aria-hidden="true" />
                    ) : (
                      <Volume2 size={13} className="shrink-0" aria-hidden="true" />
                    )
                  }
                  onClick={() => onToggleSpeakMessage(m.id, formatVisibleAssistantText(m.text))}
                >
                  {speakingMessageId === m.id ? "Остановить" : "Озвучить"}
                </DenteButton>
              )}
          </div>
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
        onDeepLinkClick={handleDeepLink}
        showTechnicalKeys={showTechnicalKeys}
      />
      <div ref={messagesEndRef} />
    </div>
  );
};
