/**
 * CopilotStudioTabContent.tsx — Tab view switcher, studio settings modal,
 * and history drawer host for CopilotStudioModal (Mandates 8b, 8be).
 */

import React from "react";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import type { AiUndoLedgerItemSummary } from "@dental/shared";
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
import {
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
  onSendMessage: (text?: string) => void;
  executeApiTool: (toolKey: string, payload: Record<string, unknown>) => Promise<void>;
  onOpenSecretPrompt?: ((prompt: SecretInputPromptPayload) => void) | undefined;
  onOpenConfiguratorPrompt?: ((prompt: string) => void) | undefined;
  showTechnicalKeys?: boolean | undefined;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
  isListening: boolean;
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
  thoughtProcess, currentThought, activeToolName, messages, setMessages, isStreaming,
  showTypingAnimation, isThinking, activeDiff, setActiveDiff, applyActiveDiff, rejectActiveDiff,
  toolExecutionLogs, appliedActionIds, actionError, setActionError, onApplyAction,
  onSendMessage, executeApiTool, onOpenSecretPrompt, onOpenConfiguratorPrompt, showTechnicalKeys = false,
  messagesEndRef, isListening, audioLevel, audioMode,
  speechHealth, streamManager, inputText, onInputChange, onToggleListening,
  onStopListening, isSettingsOpen, setSettingsOpen, isHistoryOpen, setHistoryOpen,
  threads, threadMessages, selectThread, hydrateSession, undoBatches = [],
  initialUndoItemsByBatch, onUndoBatchOutcome,
}) => (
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
            if (found?.previewText) {
              setMessages([{
                id: `thread-init-${Date.now()}`,
                role: "assistant",
                text: found.previewText,
                timestamp: found.updatedAt,
                citation: "Клинический протокол СтАР",
              }]);
            }
            void hydrateSession(tId).catch((err) => {
              // Честная ошибка вместо молча пустой истории диалога (мандат 8bi).
              clientLogger.warn("[CopilotStudioTabContent] Не удалось загрузить историю диалога", err);
              showToast("Не удалось загрузить историю диалога — попробуйте ещё раз", "error");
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
              onRejectMessageAction={(msgId) => {
                setActionError(null);
                setMessages((prev) =>
                  prev.map((msg) => (msg.id === msgId ? { ...msg, actionProposal: undefined } : msg)),
                );
              }}
              onSendMessage={(prompt) => onSendMessage(prompt)}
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
              audioLevel={audioLevel}
              audioMode={audioMode}
              speechHealth={speechHealth}
              streamManager={streamManager}
              inputText={inputText}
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
