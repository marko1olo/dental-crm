/**
 * CopilotStudioTabContent.tsx — Tab view switcher, studio settings modal,
 * and history drawer host for CopilotStudioModal (Mandates 8b, 8be).
 */

import React from "react";
import type { AiUndoLedgerItemSummary } from "@dental/shared/ai";
import type {
  ActiveDiff,
  AiSpeedMode,
  CopilotMessage,
  CopilotThread,
  CopilotUndoBatchRecord,
  ToolExecutionLog,
} from "../../../store/copilotStore";
import type { AudioStreamManager } from "../../audio/AudioStreamManager";
import type { SpeechGatewayHealthSummary } from "../../../hooks/useUnifiedDictation";
import type { UnifiedAudioMode } from "../../../services/voice/UnifiedAudioClient";
import { AiActionUndoBar } from "../AiActionUndoBar";
import { CopilotHistoryDrawer } from "../CopilotHistoryDrawer";
import { CopilotMemoryTab } from "../CopilotMemoryTab";
import { CopilotSettingsModal } from "../CopilotSettingsModal";
import { CopilotStudioActionsTab } from "../CopilotStudioActionsTab";
import { CopilotMessageFeed } from "./CopilotMessageFeed";
import { CopilotVoiceDock } from "./CopilotVoiceDock";
import type { SecretInputPromptPayload } from "../SecretInputSheet";
import type { CopilotLiveStep } from "../copilotToolHumanLabels";
import {
  type CopilotActionProposalItem,
  type CopilotChatMessage,
  type CopilotStudioTab,
  type StudioContextSnapshot,
  parseChatMsgs,
} from "./copilotStudioHelpers";

export interface CopilotStudioTabContentProps {
  activeTab: CopilotStudioTab;
  setActiveTab: (tab: CopilotStudioTab) => void;
  ctxSnapshot: StudioContextSnapshot;
  runtimeMode: string;
  speedMode: AiSpeedMode;
  showThinkingProcess: boolean;
  thoughtProcess?: string | undefined;
  currentThought: string;
  activeToolName: string | null;
  liveSteps?: readonly CopilotLiveStep[] | undefined;
  onStopStreaming?: (() => void) | undefined;
  speakingMessageId?: string | null | undefined;
  onToggleSpeakMessage?: ((messageId: string, text: string) => void) | undefined;
  messages: CopilotChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<CopilotChatMessage[]>>;
  isStreaming: boolean;
  showTypingAnimation?: boolean | undefined;
  isThinking?: boolean | undefined;
  activeDiff: ActiveDiff | null;
  setActiveDiff: (diff: ActiveDiff | null) => void;
  applyActiveDiff: () => Promise<boolean>;
  rejectActiveDiff: () => void;
  toolExecutionLogs: ToolExecutionLog[];
  appliedActionIds: Set<string>;
  actionError: string | null;
  setActionError: (err: string | null) => void;
  onApplyAction: (action?: CopilotChatMessage["actionProposal"]) => void;
  onApplyAllActions?: ((actions: readonly CopilotActionProposalItem[]) => void) | undefined;
  batchConfirmProgress?: { readonly current: number; readonly total: number } | null | undefined;
  onSendMessage: (text?: string) => void;
  onDeepLinkClick?: ((target: string) => void) | undefined;
  executeApiTool: (toolKey: string, payload: Record<string, unknown>) => Promise<void>;
  onOpenSecretPrompt?: ((prompt: SecretInputPromptPayload) => void) | undefined;
  onOpenConfiguratorPrompt?: ((prompt: string) => void) | undefined;
  showTechnicalKeys?: boolean | undefined;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
  isListening: boolean;
  isReconnecting?: boolean | undefined;
  voiceStatusLabel?: string | undefined;
  voiceError?: string | null | undefined;
  onRetryVoice?: (() => void) | undefined;
  audioLevel: number;
  audioMode: UnifiedAudioMode;
  speechHealth: SpeechGatewayHealthSummary;
  streamManager: AudioStreamManager | null;
  inputText: string;
  onInputChange: (val: string) => void;
  onToggleListening: () => void;
  onStopListening: () => void;
  isSettingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  isHistoryOpen: boolean;
  setHistoryOpen: (open: boolean) => void;
  threads: CopilotThread[];
  threadMessages: Record<string, CopilotMessage[]>;
  selectThread: (id: string) => void;
  hydrateSession: (id: string) => Promise<boolean>;
  undoBatches?: readonly CopilotUndoBatchRecord[] | undefined;
  initialUndoItemsByBatch?: Readonly<Record<string, readonly AiUndoLedgerItemSummary[]>> | undefined;
  onUndoBatchOutcome?: ((
    undoBatchId: string,
    outcome: { readonly revertedCount: number; readonly skippedCount: number },
  ) => void) | undefined;
}

export const CopilotStudioTabContent: React.FC<CopilotStudioTabContentProps> = ({
  activeTab, setActiveTab, ctxSnapshot, runtimeMode, speedMode, showThinkingProcess,
  thoughtProcess, currentThought, activeToolName, liveSteps, onStopStreaming, speakingMessageId, onToggleSpeakMessage, messages, setMessages, isStreaming,
  showTypingAnimation, isThinking, activeDiff, setActiveDiff, applyActiveDiff, rejectActiveDiff,
  toolExecutionLogs, appliedActionIds, actionError, setActionError, onApplyAction, onApplyAllActions, batchConfirmProgress,
  onSendMessage, onDeepLinkClick, executeApiTool, onOpenSecretPrompt, onOpenConfiguratorPrompt, showTechnicalKeys = false,
  messagesEndRef, isListening, isReconnecting, voiceStatusLabel, voiceError, onRetryVoice, audioLevel, audioMode,
  speechHealth, streamManager, inputText, onInputChange, onToggleListening,
  onStopListening, isSettingsOpen, setSettingsOpen, isHistoryOpen, setHistoryOpen,
  threads, threadMessages, selectThread, hydrateSession, undoBatches = [],
  initialUndoItemsByBatch, onUndoBatchOutcome,
}) => {
  const hasPendingConfirmation = messages.some((msg) => {
    if (msg.applied || msg.configDiffProposal) return false;
    const proposals =
      msg.actionProposals && msg.actionProposals.length > 0
        ? msg.actionProposals
        : msg.actionProposal
          ? [msg.actionProposal]
          : [];
    return proposals.some(
      (p) => p.toolName !== "apply_clinic_settings_batch" && !appliedActionIds.has(p.id),
    );
  });

  const hasDraftInput = inputText.trim().length > 0;

  return (
  <>
    {isSettingsOpen ? (
      <CopilotSettingsModal
        key="studio-settings-embedded"
        isOpen={true}
        embedded={true}
        onClose={() => setSettingsOpen(false)}
        onOpenMemoryTab={() => {
          setSettingsOpen(false);
          setActiveTab("memory");
        }}
      />
    ) : isHistoryOpen ? (
      <CopilotHistoryDrawer
        isOpen={true}
        embedded={true}
        onClose={() => setHistoryOpen(false)}
        onSelectThread={(tId) => {
          selectThread(tId);
          setMessages([]);
          const saved = threadMessages[tId];
          if (saved && saved.length > 0) {
            setMessages(parseChatMsgs(saved));
          } else {
            const found = threads.find((t) => t.id === tId);
            const previewMsgId = found?.previewText ? `thread-preview-${tId}` : null;
            if (found?.previewText && previewMsgId) {
              setMessages([{
                id: previewMsgId,
                role: "assistant",
                text: found.previewText,
                timestamp: found.updatedAt,
              }]);
            }
            void hydrateSession(tId).then((ok) => {
              if (!ok && previewMsgId) {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === previewMsgId
                      ? {
                          ...m,
                          text: "Не удалось загрузить историю диалога. Проверьте связь и откройте диалог снова.",
                          isOfflineFallback: true,
                        }
                      : m,
                  ),
                );
              }
            });
          }
          setHistoryOpen(false);
          setActiveTab("dialog");
        }}
      />
    ) : (
      <>
        {activeTab === "dialog" && (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            <CopilotMessageFeed
              messages={messages}
              activeTooth={ctxSnapshot.activeTooth}
              patientId={ctxSnapshot.patientId}
              activeDiff={activeDiff}
              applyActiveDiff={applyActiveDiff}
              rejectActiveDiff={rejectActiveDiff}
              appliedActionIds={appliedActionIds}
              actionError={actionError}
              onApplyAction={onApplyAction}
              onApplyAllActions={onApplyAllActions}
              batchConfirmProgress={batchConfirmProgress}
              suppressProposalPrimaryCta={hasDraftInput}
              onRejectMessageAction={(msgId, actionId) => {
                setActionError(null);
                setMessages((prev) =>
                  prev.map((msg) => {
                    if (msg.id !== msgId) return msg;
                    if (actionId && msg.actionProposals && msg.actionProposals.length > 0) {
                      const remaining = msg.actionProposals.filter((p) => p.id !== actionId);
                      return {
                        ...msg,
                        actionProposals: remaining.length > 0 ? remaining : undefined,
                        actionProposal: remaining[0],
                      };
                    }
                    return { ...msg, actionProposal: undefined, actionProposals: undefined };
                  }),
                );
              }}
              onSendMessage={(prompt) => onSendMessage(prompt)}
              onDeepLinkClick={onDeepLinkClick}
              onOpenSecretPrompt={onOpenSecretPrompt}
              onRejectConfigDiff={(msgId) => {
                setMessages((prev) =>
                  prev.map((msg) => (msg.id === msgId ? { ...msg, configDiffProposal: undefined } : msg)),
                );
              }}
              showTechnicalKeys={showTechnicalKeys}
              isStreaming={isStreaming}
              showTypingAnimation={showTypingAnimation}
              isThinking={isThinking}
              speedMode={speedMode}
              showThinkingProcess={showThinkingProcess}
              thoughtProcess={thoughtProcess}
              currentThought={currentThought}
              activeToolName={activeToolName}
              liveSteps={liveSteps}
              onStopStreaming={onStopStreaming}
              speakingMessageId={speakingMessageId}
              onToggleSpeakMessage={onToggleSpeakMessage}
              messagesEndRef={messagesEndRef}
            />
            {undoBatches.length > 0 && (
              <AiActionUndoBar
                batches={undoBatches}
                initialItemsByBatch={initialUndoItemsByBatch}
                onBatchOutcome={onUndoBatchOutcome}
              />
            )}
            <CopilotVoiceDock
              messages={messages}
              isStreaming={isStreaming}
              isListening={isListening}
              isReconnecting={isReconnecting}
              voiceStatusLabel={voiceStatusLabel}
              voiceError={voiceError}
              onRetryVoice={onRetryVoice}
              audioLevel={audioLevel}
              audioMode={audioMode}
              speechHealth={speechHealth}
              streamManager={streamManager}
              inputText={inputText}
              hasPendingConfirmation={hasPendingConfirmation}
              onInputChange={onInputChange}
              onToggleListening={onToggleListening}
              onStopListening={onStopListening}
              onSendMessage={onSendMessage}
            />
          </div>
        )}
        {activeTab === "actions" && (
          <CopilotStudioActionsTab
            activeTooth={ctxSnapshot.activeTooth}
            patientId={ctxSnapshot.patientId}
            runtimeMode={runtimeMode}
            toolExecutionLogs={toolExecutionLogs}
            activeDiff={activeDiff}
            setActiveDiff={setActiveDiff}
            applyActiveDiff={applyActiveDiff}
            rejectActiveDiff={rejectActiveDiff}
            executeApiTool={executeApiTool}
            onOpenConfiguratorPrompt={onOpenConfiguratorPrompt}
            onOpenSecretPrompt={onOpenSecretPrompt}
            undoBatches={undoBatches}
            initialUndoItemsByBatch={initialUndoItemsByBatch}
          />
        )}
        {activeTab === "memory" && <CopilotMemoryTab />}
      </>
    )}
  </>
  );
};
