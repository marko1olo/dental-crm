/**
 * DentaAssistantDrawer.tsx — Канонический SSOT выдвижной кабинет ассистента ДЕНТА.
 * Объединяет основной автономный агентный режим («Агент» с ReAct-харнессом и тулами)
 * и второстепенный режим прямой консультации («Чат»), сквозной голос Gemini Live
 * и жёсткое разделение прав по 3 средам (web_browser / desktop_native / android_capacitor).
 */

import React, { useState, useEffect, useMemo, useRef, useCallback, useSyncExternalStore } from "react";
import "./styles/copilotStudio.css";
import type { AiUndoLedgerItemSummary } from "@dental/shared/ai";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useShallow } from "zustand/react/shallow";
import { useUnifiedDictation } from "../../hooks/useUnifiedDictation";
import { scrollElementIntoLocalContainer } from "../../utils/localScroll";
import { assistantTtsPlayer } from "../../services/voice/assistantTtsPlayer";
import { showToast } from "../GlobalToast";
import { clientLogger } from "../../services/logging/clientLogger";
import { hasClinicalAuthToken } from "../../lib/denteRequestHeaders";
import {
  safeLocalStorageGetItem,
  safeLocalStorageRemoveItem,
  safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage";
import { buildOrgScopedStorageKey, resolveActiveOfflineOrgScope } from "../../lib/orgScope";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { CRM_FASTIFY_TOOLS_REGISTRY } from "./copilotCatalogData";
import { SHOWCASE_INITIAL_MESSAGES } from "../../store/copilotShowcaseData";
import {
  useCopilotStore,
  syncCopilotStreamThread,
  type CopilotInteractionMode,
  type CopilotMessage,
  type CopilotRuntimeEnvironment,
  type CopilotUndoBatchRecord,
} from "../../store/copilotStore";
import { isSessionUuid } from "../../store/copilotSessionApi";
import type { CopilotUiMessage } from "./copilotTypes";
import { executeCopilotConfirmationWithResult } from "./useCopilotModules/useCopilotActions";
import { streamCopilotChat, toCleanUuid } from "./client/copilotStreamClient";
import { routeTier0Command } from "./client/c1c4ConfiguratorApi";
import { CopilotStudioHeaderAndTabs } from "./studio/CopilotStudioHeaderAndTabs";
import { CopilotStudioTabContent } from "./studio/CopilotStudioTabContent";
import { SecretInputSheet, type SecretInputPromptPayload } from "./SecretInputSheet";
import { handleClinicalSpeechOrText } from "./copilotDictationHandler";
import { useCopilotStudioLifecycle } from "./studio/useCopilotStudioLifecycle";
import {
  type CopilotActionProposalItem,
  type CopilotStudioTab,
  type CopilotChatMessage,
  parseChatMsgs,
  hydrateCopilotThreadMessages,
  resolveStudioContextSnapshot,
  executeCopilotStudioApiTool,
} from "./studio/copilotStudioHelpers";
import {
  type SseProcessState,
  finalizeLiveSteps,
  formatToolCallsBriefSummary,
  processCopilotSseEvent,
  executePrimaryProposalAction,
  executeBatchProposalActions,
} from "./studio/copilotStudioStreamHelpers";
import { executeCopilotDeepLink } from "./copilotUiActionExecutor";
import type { CopilotLiveStep } from "./copilotToolHumanLabels";

export type { CopilotStudioTab, CopilotChatMessage };

export interface DentaAssistantDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeTooth?: number | null | undefined;
  patientId?: string | null | undefined;
  patientName?: string | null | undefined;
  activeVisitId?: string | null | undefined;
  initialTab?: CopilotStudioTab | undefined;
  initialInteractionMode?: CopilotInteractionMode | undefined;
  showTechnicalKeys?: boolean | undefined;
  initialMessages?: Array<CopilotChatMessage | CopilotUiMessage | CopilotMessage> | undefined;
  initialUndoBatches?: readonly CopilotUndoBatchRecord[] | undefined;
  initialUndoItemsByBatch?: Readonly<Record<string, readonly AiUndoLedgerItemSummary[]>> | undefined;
  isThinking?: boolean | undefined;
  thoughtProcess?: string | undefined;
}

export const DEFAULT_INITIAL_MESSAGES: CopilotChatMessage[] = [];

export function formatAssistantMessageTime(
  instant: Date,
  clinicTimezone?: string | null | undefined,
): string {
  return formatInClinicTz(instant, resolveClinicTimeZone(clinicTimezone), "HH:mm");
}

function resolveApiRuntimeMode(
  mode: CopilotRuntimeEnvironment,
): "desktop_native" | "android_capacitor" | "web_browser" {
  if (mode === "desktop_native") return "desktop_native";
  if (mode === "android_capacitor") return "android_capacitor";
  return "web_browser";
}

function hasPendingPlanSteps(plan: unknown): boolean {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return false;
  const items = Reflect.get(plan, "items");
  if (!Array.isArray(items)) return false;
  return items.some((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const st = Reflect.get(item, "status");
    return st === "pending" || st === "in_progress";
  });
}

export function rotateCopilotDraftForOrgSwitch(params: {
  readonly prevOrgId: string;
  readonly nextOrgId: string;
  readonly currentDraft: string;
}): string {
  const prevKey = buildOrgScopedStorageKey("dente_copilot_draft_text", params.prevOrgId);
  const nextKey = buildOrgScopedStorageKey("dente_copilot_draft_text", params.nextOrgId);
  const trimmedPrev = params.currentDraft.trim();
  if (trimmedPrev) {
    safeLocalStorageSetItem(prevKey, params.currentDraft, true);
  }
  return safeLocalStorageGetItem(nextKey) || "";
}

export const DentaAssistantDrawer: React.FC<DentaAssistantDrawerProps> = ({
  isOpen,
  onClose,
  activeTooth,
  patientId,
  patientName,
  activeVisitId,
  initialTab = "dialog",
  initialInteractionMode,
  showTechnicalKeys = false,
  initialMessages,
  initialUndoBatches,
  initialUndoItemsByBatch,
  isThinking,
  thoughtProcess,
}) => {
  const [activeTab, setActiveTab] = useState<CopilotStudioTab>(
    initialTab || "dialog",
  );
  const {
    settings,
    updateSettings,
    memoryFacts,
    activeThreadId,
    threadMessages,
    saveThreadMessages,
    setRuntimeMode,
    isSettingsOpen,
    setSettingsOpen,
    isHistoryOpen,
    setHistoryOpen,
    threads,
    selectThread,
    addToolLog,
    activeDiff,
    setActiveDiff,
    applyActiveDiff,
    rejectActiveDiff,
    toolExecutionLogs,
    undoBatches,
    registerUndoBatch,
    markUndoBatchOutcome,
  } = useCopilotStore(
    useShallow((s) => ({
      settings: s.settings,
      updateSettings: s.updateSettings,
      memoryFacts: s.memoryFacts,
      activeThreadId: s.activeThreadId,
      threadMessages: s.threadMessages,
      saveThreadMessages: s.saveThreadMessages,
      setRuntimeMode: s.setRuntimeMode,
      isSettingsOpen: s.isSettingsOpen,
      setSettingsOpen: s.setSettingsOpen,
      isHistoryOpen: s.isHistoryOpen,
      setHistoryOpen: s.setHistoryOpen,
      threads: s.threads,
      selectThread: s.selectThread,
      addToolLog: s.addToolLog,
      activeDiff: s.activeDiff,
      setActiveDiff: s.setActiveDiff,
      applyActiveDiff: s.applyActiveDiff,
      rejectActiveDiff: s.rejectActiveDiff,
      toolExecutionLogs: s.toolExecutionLogs,
      undoBatches: s.undoBatches,
      registerUndoBatch: s.registerUndoBatch,
      markUndoBatchOutcome: s.markUndoBatchOutcome,
    })),
  );
  const { runtimeMode, speedMode, showThinkingProcess } = settings;
  const ttsAutoSpeak = settings.ttsAutoSpeak ?? false;
  const ttsSnapshot = useSyncExternalStore(
    assistantTtsPlayer.subscribe,
    assistantTtsPlayer.getSnapshot,
    assistantTtsPlayer.getSnapshot,
  );
  const interactionMode: CopilotInteractionMode =
    initialInteractionMode ?? settings.interactionMode ?? "agent";
  const threadKey = activeThreadId || "default-thread";
  const ctxSnapshot = resolveStudioContextSnapshot({
    patientId,
    patientName,
    activeVisitId,
    activeTooth,
  });

  const [messages, setMessages] = useState<CopilotChatMessage[]>(() => {
    if (initialMessages?.length) return parseChatMsgs(initialMessages);
    if (threadMessages[threadKey]?.length) return parseChatMsgs(threadMessages[threadKey]);
    return isDemoShowcaseMode() ? parseChatMsgs(SHOWCASE_INITIAL_MESSAGES) : [];
  });
  const latestMessagesRef = useRef<CopilotChatMessage[]>(messages);
  const suppressNextHydrateThreadRef = useRef<string | null>(null);
  latestMessagesRef.current = messages;

  const setAndTrackMessages = useCallback(
    (updater: CopilotChatMessage[] | ((prev: CopilotChatMessage[]) => CopilotChatMessage[])) => {
      setMessages((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        latestMessagesRef.current = next;
        return next;
      });
    },
    [],
  );

  useEffect(() => {
    if (initialMessages?.length) setAndTrackMessages(parseChatMsgs(initialMessages));
  }, [initialMessages, setAndTrackMessages]);

  const hydrateSession = useCallback(
    async (sId: string) => {
      const parsed = await hydrateCopilotThreadMessages(sId);
      if (parsed?.length) {
        setAndTrackMessages(parsed);
        saveThreadMessages(sId, parsed);
        return true;
      }
      return false;
    },
    [saveThreadMessages, setAndTrackMessages],
  );

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  const activeOrgIdRef = useRef<string>(resolveActiveOfflineOrgScope());
  const [inputText, setInputText] = useState(
    () => safeLocalStorageGetItem(buildOrgScopedStorageKey("dente_copilot_draft_text", activeOrgIdRef.current)) || "",
  );
  const baseDraftRef = useRef<string>(inputText);
  const inputTextRef = useRef<string>(inputText);
  inputTextRef.current = inputText;
  const voiceStopRef = useRef<(() => Promise<string>) | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isFirstRenderRef = useRef<boolean>(true);

  const resetDraft = useCallback(() => {
    setInputText("");
    baseDraftRef.current = "";
    inputTextRef.current = "";
    safeLocalStorageRemoveItem(buildOrgScopedStorageKey("dente_copilot_draft_text", activeOrgIdRef.current));
    safeLocalStorageRemoveItem("dente_copilot_draft_text");
  }, []);

  useEffect(() => {
    resetDraft();
  }, [patientId, resetDraft]);

  const handleClose = useCallback(() => {
    if (latestMessagesRef.current.length > 0) {
      const storeMsgsRaw = useCopilotStore.getState().threadMessages[threadKey];
      const storeMsgs = Array.isArray(storeMsgsRaw) ? parseChatMsgs(storeMsgsRaw) : [];
      const localIds = new Set(latestMessagesRef.current.map((m) => m.id));
      const missingRemote = storeMsgs.filter((m) => !localIds.has(m.id));
      const merged =
        missingRemote.length > 0
          ? [...latestMessagesRef.current, ...missingRemote]
          : latestMessagesRef.current;
      saveThreadMessages(threadKey, merged);
    }
    setActiveSecretPrompt(null);
    assistantTtsPlayer.stopAll();
    if (voiceStopRef.current) {
      void voiceStopRef.current();
    }
    resetDraft();
    onClose();
  }, [threadKey, saveThreadMessages, resetDraft, onClose]);

  const handlePromptFill = useCallback((prompt: string) => {
    setInputText(prompt);
    baseDraftRef.current = prompt;
  }, []);
  const handleAutoSendRef = useRef<((prompt: string) => void) | null>(null);
  const handleAutoSend = useCallback((prompt: string) => {
    handleAutoSendRef.current?.(prompt);
  }, []);

  useCopilotStudioLifecycle({
    isOpen,
    isSettingsOpen,
    isHistoryOpen,
    runtimeMode,
    setRuntimeMode,
    threadKey,
    patientId,
    threadMessages,
    suppressNextHydrateThreadRef,
    hydrateSession,
    setAndTrackMessages,
    onPromptFill: handlePromptFill,
    onAutoSend: handleAutoSend,
    onClose: handleClose,
  });

  const [appliedActionIds, setAppliedActionIds] = useState<Set<string>>(() => new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const [activeSecretPrompt, setActiveSecretPrompt] = useState<SecretInputPromptPayload | null>(null);
  const [, setIsExecuting] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [currentThought, setCurrentThought] = useState<string>("");
  const [activeToolName, setActiveToolName] = useState<string | null>(null);
  const [liveSteps, setLiveSteps] = useState<CopilotLiveStep[]>([]);
  const [batchConfirmProgress, setBatchConfirmProgress] = useState<{
    readonly current: number;
    readonly total: number;
  } | null>(null);
  const batchConfirmInFlightRef = useRef<boolean>(false);
  const streamAbortRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const activeSessionIdRef = useRef<string | null>(null);
  const abortedByUserRef = useRef<boolean>(false);

  useEffect(() => {
    if (streamAbortRef.current) {
      abortedByUserRef.current = true;
      streamAbortRef.current.abort();
      streamAbortRef.current = null;
      activeRunIdRef.current = null;
      activeSessionIdRef.current = null;
      setIsStreaming(false);
    }
    batchConfirmInFlightRef.current = false;
    setBatchConfirmProgress(null);
    setActionError(null);
    setAppliedActionIds(new Set());
    setLiveSteps([]);
    setCurrentThought("");
    setActiveToolName(null);
  }, [threadKey, patientId]);

  const handleStepDeepLinkClick = useCallback(
    (target: string) => {
      const navigated = executeCopilotDeepLink(target, { patientId: ctxSnapshot.patientId });
      if (
        navigated &&
        typeof window !== "undefined" &&
        (window.innerWidth < 768 ||
          document.documentElement.classList.contains("mobile-touch-shell"))
      ) {
        handleClose();
      }
    },
    [ctxSnapshot.patientId, handleClose],
  );

  const activeThreadRunStatus = useMemo(
    () => threads.find((t) => t.id === activeThreadId)?.runStatus,
    [threads, activeThreadId],
  );
  useEffect(() => {
    if (isStreaming && activeThreadRunStatus === "stopped") {
      abortedByUserRef.current = true;
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      activeRunIdRef.current = null;
      setActiveToolName(null);
      setIsStreaming(false);
    }
  }, [isStreaming, activeThreadRunStatus]);

  const handleStopStreaming = useCallback(() => {
    abortedByUserRef.current = true;
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    const runIdToStop = activeRunIdRef.current ?? undefined;
    const sessionIdToStop = activeSessionIdRef.current || activeThreadId;
    activeRunIdRef.current = null;
    activeSessionIdRef.current = null;
    if (sessionIdToStop) {
      void useCopilotStore.getState().stopActiveRun(sessionIdToStop, runIdToStop);
    }
    setLiveSteps([]);
    setCurrentThought("");
    setActiveToolName(null);
    setIsStreaming(false);
  }, [activeThreadId]);

  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      assistantTtsPlayer.stopAll();
    };
  }, []);

  const handleToggleTtsAutoSpeak = useCallback(() => {
    const nextValue = !ttsAutoSpeak;
    if (nextValue) {
      assistantTtsPlayer.unlockAudioOnUserGesture();
    } else {
      assistantTtsPlayer.stopAll();
    }
    updateSettings({ ttsAutoSpeak: nextValue });
  }, [ttsAutoSpeak, updateSettings]);

  const handleToggleSpeakMessage = useCallback(
    (messageId: string, text: string) => {
      assistantTtsPlayer.unlockAudioOnUserGesture();
      void assistantTtsPlayer.toggleMessageSpeech(messageId, text);
    },
    [],
  );

  useEffect(() => {
    if (!ttsSnapshot.error) return;
    if (ttsSnapshot.blockedByAutoplay && ttsSnapshot.lastBlockedMessage) {
      const retryTarget = ttsSnapshot.lastBlockedMessage;
      showToast(ttsSnapshot.error, "info", 6000, {
        label: "Включить звук",
        onAction: () => {
          assistantTtsPlayer.unlockAudioOnUserGesture();
          void assistantTtsPlayer.speakMessage(retryTarget.id, retryTarget.text);
        },
      });
      return;
    }
    showToast(ttsSnapshot.error, "info");
  }, [ttsSnapshot.error, ttsSnapshot.blockedByAutoplay, ttsSnapshot.lastBlockedMessage]);

  const unifiedVoice = useUnifiedDictation({
    context: "chat",
    patientId: toCleanUuid(ctxSnapshot.patientId),
    visitId: toCleanUuid(ctxSnapshot.activeVisitId),
    autoFallback: true,
  });
  const voice = {
    isListening: unifiedVoice.isRecording,
    isReconnecting: unifiedVoice.isReconnecting,
    statusLabel: unifiedVoice.statusLabel,
    error: unifiedVoice.error,
    fullText: unifiedVoice.fullTranscript,
    toggleListening: unifiedVoice.toggleDictation,
    stopListening: unifiedVoice.stopDictation,
    retryListening: unifiedVoice.retryDictation,
    clearTranscript: unifiedVoice.clearTranscript,
  };
  voiceStopRef.current = unifiedVoice.isRecording ? unifiedVoice.stopDictation : null;

  useEffect(() => {
    baseDraftRef.current = inputTextRef.current;
  }, [voice.isListening]);

  useEffect(() => {
    if (!voice.fullText) return;
    const base = (baseDraftRef.current || "").trim();
    const combined = base ? `${base} ${voice.fullText}` : voice.fullText;
    setInputText(combined);
    inputTextRef.current = combined;
    safeLocalStorageSetItem(buildOrgScopedStorageKey("dente_copilot_draft_text", activeOrgIdRef.current), combined);
  }, [voice.fullText]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    const handleCrossTabOrgOrLogout = (event: StorageEvent) => {
      if (
        event.key === null ||
        ((event.key === "dente_clinic_token" || event.key === "dente_staff_token") && !event.newValue)
      ) {
        if (voice.isListening) voice.stopListening();
        voice.clearTranscript();
        assistantTtsPlayer.stopAll();
        setInputText("");
        baseDraftRef.current = "";
        inputTextRef.current = "";
        return;
      }
      if (
        event.key !== "dente_organization_id" &&
        event.key !== "dente_active_organization_id" &&
        event.key !== "dental-crm:organization-id"
      ) {
        return;
      }
      const prevOrgId = activeOrgIdRef.current;
      const nextOrgId = resolveActiveOfflineOrgScope(event.newValue);
      if (nextOrgId === prevOrgId) return;
      if (voice.isListening) voice.stopListening();
      voice.clearTranscript();
      assistantTtsPlayer.stopAll();
      const restoredNextDraft = rotateCopilotDraftForOrgSwitch({
        prevOrgId,
        nextOrgId,
        currentDraft: inputTextRef.current,
      });
      activeOrgIdRef.current = nextOrgId;
      setInputText(restoredNextDraft);
      baseDraftRef.current = restoredNextDraft;
      inputTextRef.current = restoredNextDraft;
      showToast("Клиника переключена в другой вкладке — черновик сохранён для предыдущей клиники", "info", 4000);
    };
    window.addEventListener("storage", handleCrossTabOrgOrLogout);
    return () => {
      window.removeEventListener("storage", handleCrossTabOrgOrLogout);
    };
  }, [voice.isListening, voice.stopListening, voice.clearTranscript]);

  useEffect(() => {
    if (!isOpen || activeTab !== "dialog") return;
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }
    scrollElementIntoLocalContainer(messagesEndRef.current, { block: "end" });
  }, [messages, isOpen, activeTab]);

  const handleInputChange = (val: string) => {
    if (val.trim().length > 0 && assistantTtsPlayer.getSnapshot().isSpeaking) {
      assistantTtsPlayer.stopAll();
    }
    setInputText(val);
    inputTextRef.current = val;
    if (!voice.isListening) baseDraftRef.current = val;
    safeLocalStorageSetItem(buildOrgScopedStorageKey("dente_copilot_draft_text", activeOrgIdRef.current), val);
  };

  const handleInteractionModeChange = useCallback(
    (nextMode: CopilotInteractionMode) => {
      updateSettings({ interactionMode: nextMode });
    },
    [updateSettings],
  );

  const activePlanRef = useRef<unknown>(null);
  const autoResumeCountRef = useRef<number>(0);

  const handleSendMessage = async (
    textToSend?: string,
    opts?: {
      readonly isAutoResume?: boolean | undefined;
      readonly forceCompact?: boolean | undefined;
      readonly preserveDraft?: boolean | undefined;
    },
  ) => {
    const query = (textToSend ?? inputText).trim();
    if (!query) return;
    assistantTtsPlayer.stopAll();
    if (!opts?.isAutoResume) {
      autoResumeCountRef.current = 0;
    }
    if (voice.isListening) await voice.stopListening();
    const nowTime = formatAssistantMessageTime(new Date(), ctxSnapshot.clinicTimezone);
    const userMsgId = `msg-${Date.now()}`;
    const assistantMsgId = `msg-${Date.now() + 1}`;
    const shouldForceCompact = Boolean(opts?.forceCompact) || query.toLowerCase() === "/compact";
    const visibleUserText =
      shouldForceCompact && query.toLowerCase() === "/compact" ? "Сжать контекст диалога" : query;
    setAndTrackMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", text: visibleUserText, timestamp: nowTime },
      { id: assistantMsgId, role: "assistant", text: "", timestamp: nowTime, applied: false },
    ]);
    if (!opts?.preserveDraft) {
      setInputText("");
      baseDraftRef.current = "";
      safeLocalStorageSetItem(buildOrgScopedStorageKey("dente_copilot_draft_text", activeOrgIdRef.current), "");
      voice.clearTranscript();
    }
    setCurrentThought("");
    setActiveToolName(null);
    setLiveSteps([]);
    streamAbortRef.current?.abort();
    const abortController = new AbortController();
    streamAbortRef.current = abortController;
    abortedByUserRef.current = false;
    setIsStreaming(true);

    const activeServerSessionId = isSessionUuid(activeThreadId) ? activeThreadId : "";

    if (
      !shouldForceCompact &&
      !opts?.isAutoResume &&
      hasClinicalAuthToken() &&
      query.length <= 240
    ) {
      try {
        const quickRoute = await routeTier0Command(query);
        if (abortController.signal.aborted || streamAbortRef.current !== abortController) {
          setIsStreaming(false);
          return;
        }
        if (
          quickRoute.matched &&
          quickRoute.bypassLlm &&
          quickRoute.intentKind !== "tooth_status_batch" &&
          typeof quickRoute.responseTextRu === "string" &&
          quickRoute.responseTextRu.trim().length > 0
        ) {
          const quickAnswer = quickRoute.responseTextRu.trim();
          setAndTrackMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, text: quickAnswer } : m,
            ),
          );
          if (streamAbortRef.current === abortController) {
            streamAbortRef.current = null;
          }
          setLiveSteps([]);
          setActiveToolName(null);
          setIsStreaming(false);
          saveThreadMessages(activeServerSessionId || threadKey, latestMessagesRef.current);
          if (useCopilotStore.getState().settings.ttsAutoSpeak) {
            void assistantTtsPlayer.speakMessage(assistantMsgId, quickAnswer);
          }
          return;
        }
      } catch (quickRouteErr: unknown) {
        clientLogger.warn(
          "[DentaAssistantDrawer] Quick deterministic command route skipped, continuing to stream:",
          quickRouteErr,
        );
      }
    }

    const { fallbackText, pendingAction: localPendingAction } = handleClinicalSpeechOrText(
      query,
      ctxSnapshot.patientId,
      ctxSnapshot.activeTooth,
      { trustLevel: settings.trustLevel, autoApply: settings.trustLevel === "autonomous" },
    );
    const apiRuntimeMode = resolveApiRuntimeMode(runtimeMode);
    const historyWindow = (activeServerSessionId ? messages.slice(-1) : messages.slice(-40))
      .filter((m) => (m.text && m.text.trim().length > 0) || Boolean(m.toolName))
      .map((m) => ({
        role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
        content: m.text?.trim()
          ? m.text
          : `Выполнен инструмент: ${m.toolName ?? "действие"}`,
      }));
    const outboundMessages = activeServerSessionId
      ? [{ role: "user" as const, content: query }]
      : [...historyWindow, { role: "user" as const, content: query }];

    const sseState: SseProcessState = {
      accumulatedText: "",
      accumulatedThought: "",
      toolCalls: [],
      liveSteps: [],
      resolvedServerSessionId: activeServerSessionId,
    };
    const localProposal =
      interactionMode === "agent" && localPendingAction
        ? { ...localPendingAction, payload: { ...(localPendingAction.payload || {}) } }
        : undefined;
    let streamFailed = false;
    const handleSseEvent = (event: string, data: Record<string, unknown>) => {
      if (abortController.signal.aborted || streamAbortRef.current !== abortController) {
        return;
      }
      processCopilotSseEvent({
        event,
        data,
        state: sseState,
        assistantMsgId,
        localPendingAction: localProposal,
        setActiveToolName,
        setCurrentThought,
        setLiveSteps,
        setActiveDiff,
        addToolLog,
        onRunStarted: (runId) => {
          activeRunIdRef.current = runId;
        },
        onSessionResolved: (sessionId) => {
          activeSessionIdRef.current = sessionId;
        },
        onUndoBatchDetected: (batch) => {
          registerUndoBatch({
            ...batch,
            ...(ctxSnapshot.patientId ? { patientId: ctxSnapshot.patientId } : {}),
            ...(ctxSnapshot.activeVisitId ? { visitId: ctxSnapshot.activeVisitId } : {}),
          });
        },
        onSecretPromptDetected: (prompt) => {
          setActiveSecretPrompt(prompt);
        },
        onPlanUpdated: (plan) => {
          activePlanRef.current = plan;
        },
        setAndTrackMessages,
        defaultToolName: CRM_FASTIFY_TOOLS_REGISTRY.updateToothStatus,
      });
    };

    try {
      const mergedInstructions = [settings.customDoctorInstructions, ctxSnapshot.clinicalContextNote]
        .filter(Boolean)
        .join("\n\n");
      const streamResult = await streamCopilotChat({
        messages: outboundMessages,
        patientId: ctxSnapshot.patientId,
        activeVisitId: ctxSnapshot.activeVisitId,
        sessionId: sseState.resolvedServerSessionId || undefined,
        activeTooth: ctxSnapshot.activeTooth,
        runtimeMode: apiRuntimeMode,
        interactionMode,
        trustLevel: settings.trustLevel,
        maskPhiData: settings.maskPhiData ?? false,
        temperature: settings.temperature ?? 0.2,
        contextLimitTokens: settings.contextLimitTokens,
        ...(shouldForceCompact ? { forceCompact: true } : {}),
        showTypingAnimation: settings.showTypingAnimation,
        localDropzonePath: settings.localDropzonePath,
        granularPermissions: settings.granularPermissions,
        customInstructions: mergedInstructions || undefined,
        memoryFacts: memoryFacts.map((m) => m.fact),
        doctorSpecialization: settings.clinicalSpecialization,
        speedMode,
        patientAllergies: ctxSnapshot.allergies,
        somaticHistory: ctxSnapshot.somaticHistory,
        uiContext: {
          view: ctxSnapshot.activeView,
          viewLabel: ctxSnapshot.activeViewLabel,
          ...(ctxSnapshot.userRole ? { userRole: ctxSnapshot.userRole } : {}),
          ...(ctxSnapshot.clinicMode ? { clinicMode: ctxSnapshot.clinicMode } : {}),
          ...(ctxSnapshot.isSoloDoctor !== undefined ? { isSoloDoctor: ctxSnapshot.isSoloDoctor } : {}),
          ...(ctxSnapshot.clinicTimezone ? { clinicTimezone: ctxSnapshot.clinicTimezone } : {}),
          ...(ctxSnapshot.todayDateKey ? { todayDateKey: ctxSnapshot.todayDateKey } : {}),
          ...(ctxSnapshot.patientBirthDate ? { patientBirthDate: ctxSnapshot.patientBirthDate } : {}),
          ...(ctxSnapshot.activeDoctor ? { activeDoctor: ctxSnapshot.activeDoctor } : {}),
          ...(ctxSnapshot.todayScheduleSummary ? { todayScheduleSummary: ctxSnapshot.todayScheduleSummary } : {}),
          ...(ctxSnapshot.activeSurfaceSnapshot ? { activeSurfaceSnapshot: ctxSnapshot.activeSurfaceSnapshot } : {}),
          ...(ctxSnapshot.toothFormula ? { toothFormula: ctxSnapshot.toothFormula } : {}),
          ...(ctxSnapshot.diagnosesByTooth ? { diagnosesByTooth: ctxSnapshot.diagnosesByTooth } : {}),
          ...(ctxSnapshot.selectedTeeth?.length ? { selectedTeeth: ctxSnapshot.selectedTeeth } : {}),
          ...(ctxSnapshot.clinicalEmkContext ? { clinicalEmkContext: ctxSnapshot.clinicalEmkContext } : {}),
          ...(ctxSnapshot.focusedEntity ? { focusedEntity: ctxSnapshot.focusedEntity } : {}),
          ...(ctxSnapshot.additionalContext && Object.keys(ctxSnapshot.additionalContext).length > 0
            ? { additionalContext: ctxSnapshot.additionalContext }
            : {}),
        },
        modelRoutingMode: settings.modelRoutingMode,
        byokProvider: settings.byokProvider,
        byokModel: settings.byokModel,
        byokBaseUrl: settings.byokBaseUrl,
        signal: abortController.signal,
        onEvent: handleSseEvent,
      });
      if (!streamResult.ok && !abortedByUserRef.current) {
        streamFailed = true;
        const failMessage = shouldForceCompact
          ? "Не удалось сжать контекст — повторите попытку позже."
          : "Не удалось получить ответ от ассистента — проверьте связь и повторите попытку.";
        showToast(failMessage, "error", 6000, {
          label: "Повторить",
          onAction: () => {
            if (shouldForceCompact) {
              void handleSendMessage("/compact", { forceCompact: true, preserveDraft: true });
            } else {
              void handleSendMessage(query);
            }
          },
        });
      }
    } catch (err) {
      const isUserAbort =
        abortedByUserRef.current ||
        (err instanceof Error && err.name === "AbortError");
      if (!isUserAbort) {
        streamFailed = true;
        clientLogger.warn("[DentaAssistantDrawer] Streaming error:", err);
        showToast("Сбой соединения со шлюзом ИИ. Нажмите «Повторить».", "error", 6000, {
          label: "Повторить",
          onAction: () => {
            void handleSendMessage(query);
          },
        });
      }
    } finally {
      if (streamAbortRef.current === abortController) {
        streamAbortRef.current = null;
      }
      activeRunIdRef.current = null;
      activeSessionIdRef.current = null;
    }
    const completedSteps = finalizeLiveSteps(sseState.liveSteps);
    setLiveSteps([]);
    setActiveToolName(null);
    setIsStreaming(false);
    const syncedThreadId = syncCopilotStreamThread({
      resolvedServerSessionId: sseState.resolvedServerSessionId,
      activeThreadId,
      patientId: ctxSnapshot.patientId,
      patientName: ctxSnapshot.patientName,
      query,
      timestamp: nowTime,
      cleanUuid: toCleanUuid(ctxSnapshot.patientId),
    });
    if (syncedThreadId && syncedThreadId !== activeThreadId) {
      suppressNextHydrateThreadRef.current = syncedThreadId;
      sseState.resolvedServerSessionId = syncedThreadId;
    }
    if (abortedByUserRef.current) {
      setAndTrackMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                text: m.text.trim() || "Генерация ответа остановлена.",
                ...(completedSteps.length > 0 ? { executedSteps: completedSteps } : {}),
              }
            : m,
        ),
      );
    } else if (!sseState.accumulatedText.trim() || streamFailed) {
      const executedToolSummary =
        sseState.toolCalls && sseState.toolCalls.length > 0
          ? formatToolCallsBriefSummary(sseState.toolCalls)
          : "";
      const hasExecutedTools = executedToolSummary.length > 0;
      const isFallback =
        !isDemoShowcaseMode() &&
        !hasExecutedTools &&
        (streamFailed || !sseState.accumulatedText.trim());
      const fallbackMsg = isDemoShowcaseMode()
        ? "Выберите действие или продиктуйте заметку."
        : "Не удалось получить текстовый ответ от ассистента. Повторите попытку.";
      setAndTrackMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                text: m.text.trim() || executedToolSummary || fallbackText || fallbackMsg,
                citation:
                  m.configDiffProposal || m.secretPrompt
                    ? undefined
                    : m.citation,
                actionProposal: m.actionProposal ?? localProposal,
                ...(completedSteps.length > 0 ? { executedSteps: completedSteps } : {}),
                ...(isFallback ? { isOfflineFallback: true } : {}),
              }
            : m,
        ),
      );
    } else if (completedSteps.length > 0 || sseState.turnSummary) {
      setAndTrackMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                ...(completedSteps.length > 0 ? { executedSteps: completedSteps } : {}),
                ...(sseState.turnSummary ? { turnSummary: sseState.turnSummary } : {}),
              }
            : m,
        ),
      );
    }
    saveThreadMessages(sseState.resolvedServerSessionId || threadKey, latestMessagesRef.current);
    if (!abortedByUserRef.current && useCopilotStore.getState().settings.ttsAutoSpeak) {
      const spokenCandidate = latestMessagesRef.current.find((m) => m.id === assistantMsgId)?.text?.trim();
      if (spokenCandidate) {
        void assistantTtsPlayer.speakMessage(assistantMsgId, spokenCandidate);
      }
    }
  };
  handleAutoSendRef.current = (promptToSend: string) => {
    void handleSendMessage(promptToSend);
  };

  const handleApplyPrimaryAction = useCallback(
    async (action?: CopilotChatMessage["actionProposal"]) => {
      await executePrimaryProposalAction({
        action,
        messages,
        appliedActionIds,
        ctxSnapshot,
        activeThreadId,
        runtimeMode,
        executeConfirm: executeCopilotConfirmationWithResult,
        isDemoMode: isDemoShowcaseMode(),
        addToolLog,
        addProtocolMemory: (cat, fact) => useCopilotStore.getState().addMemoryFact(cat, fact),
        setActionError,
        onSuccessApplied: (actId) => {
          setAppliedActionIds((prev) => {
            const nextApplied = new Set([...prev, actId]);
            setMessages((msgs) =>
              msgs.map((m) => {
                const group =
                  m.actionProposals && m.actionProposals.length > 0
                    ? m.actionProposals
                    : m.actionProposal
                      ? [m.actionProposal]
                      : [];
                if (group.length === 0 || !group.some((p) => p.id === actId)) return m;
                const allDone = group.every((p) => nextApplied.has(p.id));
                return allDone ? { ...m, applied: true } : m;
              }),
            );
            return nextApplied;
          });
        },
        onUndoBatchDetected: (batch) => {
          registerUndoBatch({
            ...batch,
            ...(ctxSnapshot.patientId ? { patientId: ctxSnapshot.patientId } : {}),
            ...(ctxSnapshot.activeVisitId ? { visitId: ctxSnapshot.activeVisitId } : {}),
          });
        },
        onResumeAfterConfirm: async (summaryRu) => {
          if (!isStreaming && autoResumeCountRef.current < 3) {
            autoResumeCountRef.current += 1;
            const hasRemainingPlan = hasPendingPlanSteps(activePlanRef.current);
            await handleSendMessage(
              hasRemainingPlan
                ? `Подтверждено и выполнено (${summaryRu}). Продолжи выполнение оставшихся шагов плана.`
                : `Подтверждено и выполнено (${summaryRu}). Заверши задачу и кратко отчитайся врачу.`,
              { isAutoResume: true },
            );
          }
        },
      });
    },
    [ctxSnapshot, messages, appliedActionIds, activeThreadId, runtimeMode, addToolLog, registerUndoBatch, isStreaming],
  );

  const handleApplyBatchActions = useCallback(
    async (actions: readonly CopilotActionProposalItem[]) => {
      if (batchConfirmInFlightRef.current || actions.length === 0) return;
      batchConfirmInFlightRef.current = true;
      setBatchConfirmProgress({ current: 1, total: actions.length });
      try {
        await executeBatchProposalActions({
          actions,
          appliedActionIds,
          ctxSnapshot,
          activeThreadId,
          runtimeMode,
          executeConfirm: executeCopilotConfirmationWithResult,
          isDemoMode: isDemoShowcaseMode(),
          addToolLog,
          addProtocolMemory: (cat, fact) => useCopilotStore.getState().addMemoryFact(cat, fact),
          setActionError,
          onProgress: (current, total) => {
            setBatchConfirmProgress({ current, total });
          },
          onSuccessApplied: (actId) => {
            setAppliedActionIds((prev) => {
              const nextApplied = new Set([...prev, actId]);
              setMessages((msgs) =>
                msgs.map((m) => {
                  const group =
                    m.actionProposals && m.actionProposals.length > 0
                      ? m.actionProposals
                      : m.actionProposal
                        ? [m.actionProposal]
                        : [];
                  if (group.length === 0 || !group.some((p) => p.id === actId)) return m;
                  const allDone = group.every((p) => nextApplied.has(p.id));
                  return allDone ? { ...m, applied: true } : m;
                }),
              );
              return nextApplied;
            });
          },
          onUndoBatchDetected: (batch) => {
            registerUndoBatch({
              ...batch,
              ...(ctxSnapshot.patientId ? { patientId: ctxSnapshot.patientId } : {}),
              ...(ctxSnapshot.activeVisitId ? { visitId: ctxSnapshot.activeVisitId } : {}),
            });
          },
          onResumeAfterConfirm: async (summaryRu) => {
            if (!isStreaming && autoResumeCountRef.current < 3) {
              autoResumeCountRef.current += 1;
              const hasRemainingPlan = hasPendingPlanSteps(activePlanRef.current);
              await handleSendMessage(
                hasRemainingPlan
                  ? `Подтверждено и выполнено (${summaryRu}). Продолжи выполнение оставшихся шагов плана.`
                  : `Подтверждено и выполнено (${summaryRu}). Заверши задачу и кратко отчитайся врачу.`,
                { isAutoResume: true },
              );
            }
          },
        });
      } finally {
        batchConfirmInFlightRef.current = false;
        setBatchConfirmProgress(null);
      }
    },
    [ctxSnapshot, appliedActionIds, activeThreadId, runtimeMode, addToolLog, registerUndoBatch, isStreaming],
  );

  const handleCompactContext = useCallback(() => {
    if (isStreaming) return;
    void handleSendMessage("/compact", { forceCompact: true, preserveDraft: true });
  }, [isStreaming]);

  const executeApiTool = async (toolKey: string, payload: Record<string, unknown>) => {
    setIsExecuting(toolKey);
    try {
      await executeCopilotStudioApiTool({
        toolKey,
        payload,
        patientId: ctxSnapshot.patientId,
        activeThreadId,
        runtimeMode,
        addToolLog,
      });
    } finally {
      setIsExecuting(null);
    }
  };

  if (!isOpen) return null;

  const isSecretSheetOpen = Boolean(activeSecretPrompt);

  return (
    <>
      <div
        className={
          isSecretSheetOpen
            ? "hidden"
            : "copilot-studio-overlay z-[100] flex justify-end max-md:items-end pointer-events-auto"
        }
        aria-hidden={isSecretSheetOpen || undefined}
        data-testid="chairside-copilot-studio-root"
      >
      <div
        className="copilot-studio-backdrop bg-black/45 transition-opacity"
        onClick={handleClose}
        aria-hidden="true"
        data-testid="copilot-host-backdrop"
      />
      <aside
        role="dialog"
        aria-modal="true"
        className={[
          "copilot-studio-panel relative z-10 flex flex-col w-full md:w-[580px] lg:w-[620px]",
          "max-md:h-auto max-md:max-h-[88dvh] max-md:rounded-t-[24px] max-md:border-t md:h-dvh md:max-h-dvh md:inset-y-0 md:right-0 md:rounded-none md:border-l bg-[var(--paper)] text-[var(--ink)]",
          "border-[var(--line)] shadow-2xl overflow-x-clip max-w-[100vw]",
        ].join(" ")}
        aria-label="Кабинет клинического ассистента ДЕНТА"
        data-testid="copilot-workspace-panel"
        data-assistant-drawer="denta"
      >
        <CopilotStudioHeaderAndTabs
          ctxSnapshot={ctxSnapshot}
          activeTab={activeTab}
          hideNavigationTabs={isSettingsOpen || isHistoryOpen}
          setActiveTab={(tab) => {
            setSettingsOpen(false);
            setHistoryOpen(false);
            setActiveTab(tab);
          }}
          interactionMode={interactionMode}
          onInteractionModeChange={handleInteractionModeChange}
          runtimeMode={runtimeMode}
          messageCount={messages.length}
          isStreaming={isStreaming}
          onCompactContext={handleCompactContext}
          ttsAutoSpeak={ttsAutoSpeak}
          onToggleTtsAutoSpeak={handleToggleTtsAutoSpeak}
          onOpenHistory={() => {
            setSettingsOpen(false);
            setHistoryOpen(!isHistoryOpen);
          }}
          onOpenSettings={() => {
            setHistoryOpen(false);
            setSettingsOpen(!isSettingsOpen);
          }}
          onCollapseToHud={() => {
            useCopilotStore.getState().collapseToHud();
            handleClose();
          }}
          onClose={handleClose}
        />
        <CopilotStudioTabContent
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          ctxSnapshot={ctxSnapshot}
          runtimeMode={runtimeMode}
          speedMode={speedMode}
          showThinkingProcess={showThinkingProcess}
          thoughtProcess={thoughtProcess}
          currentThought={currentThought}
          activeToolName={activeToolName}
          liveSteps={liveSteps}
          onStopStreaming={handleStopStreaming}
          speakingMessageId={ttsSnapshot.isSpeaking ? ttsSnapshot.activeMessageId : null}
          onToggleSpeakMessage={handleToggleSpeakMessage}
          messages={messages}
          setMessages={setMessages}
          isStreaming={isStreaming}
          showTypingAnimation={settings.showTypingAnimation}
          isThinking={isThinking}
          activeDiff={activeDiff}
          setActiveDiff={setActiveDiff}
          applyActiveDiff={applyActiveDiff}
          rejectActiveDiff={rejectActiveDiff}
          toolExecutionLogs={toolExecutionLogs}
          appliedActionIds={appliedActionIds}
          actionError={actionError}
          setActionError={setActionError}
          onApplyAction={handleApplyPrimaryAction}
          onApplyAllActions={handleApplyBatchActions}
          batchConfirmProgress={batchConfirmProgress}
          onSendMessage={handleSendMessage}
          onDeepLinkClick={handleStepDeepLinkClick}
          executeApiTool={executeApiTool}
          onOpenSecretPrompt={setActiveSecretPrompt}
          onOpenConfiguratorPrompt={(prompt) => {
            setActiveTab("dialog");
            handlePromptFill(prompt);
          }}
          showTechnicalKeys={showTechnicalKeys}
          messagesEndRef={messagesEndRef}
          isListening={voice.isListening}
          isReconnecting={voice.isReconnecting}
          voiceStatusLabel={voice.statusLabel}
          voiceError={voice.error}
          onRetryVoice={voice.retryListening}
          audioLevel={unifiedVoice.audioLevel}
          audioMode={unifiedVoice.mode}
          speechHealth={unifiedVoice.speechHealth}
          streamManager={unifiedVoice.streamManager}
          inputText={inputText}
          onInputChange={handleInputChange}
          onToggleListening={voice.toggleListening}
          onStopListening={voice.stopListening}
          isSettingsOpen={isSettingsOpen}
          setSettingsOpen={setSettingsOpen}
          isHistoryOpen={isHistoryOpen}
          setHistoryOpen={setHistoryOpen}
          threads={threads}
          threadMessages={threadMessages}
          selectThread={selectThread}
          hydrateSession={hydrateSession}
          undoBatches={initialUndoBatches ?? undoBatches}
          initialUndoItemsByBatch={initialUndoItemsByBatch}
          onUndoBatchOutcome={markUndoBatchOutcome}
        />
      </aside>
      </div>
      <SecretInputSheet
        open={isSecretSheetOpen}
        prompt={activeSecretPrompt}
        onClose={() => setActiveSecretPrompt(null)}
        onSaved={({ secretKey, maskedHint }) => {
          const hintLabel = maskedHint ? ` (${maskedHint})` : "";
          const savedLabel = activeSecretPrompt?.labelRu ?? secretKey;
          setAndTrackMessages((prev) => [
            ...prev,
            {
              id: `secret-saved-${Date.now()}`,
              role: "assistant",
              text: `Ключ «${savedLabel}» сохранён в защищённое хранилище клиники${hintLabel}.`,
              timestamp: formatAssistantMessageTime(new Date(), ctxSnapshot.clinicTimezone),
            },
          ]);
          if (
            !isStreaming &&
            hasPendingPlanSteps(activePlanRef.current) &&
            autoResumeCountRef.current < 3
          ) {
            autoResumeCountRef.current += 1;
            void handleSendMessage(
              `Ключ «${savedLabel}» сохранён в сейф клиники. Продолжи настройку по плану.`,
              { isAutoResume: true },
            );
          }
        }}
      />
    </>
  );
};

export default DentaAssistantDrawer;
