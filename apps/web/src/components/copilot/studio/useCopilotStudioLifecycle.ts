/**
 * useCopilotStudioLifecycle.ts — Runtime auto-detection, WakeLock, Escape handler,
 * external prompt fill event, and thread hydration effects for CopilotStudioModal.
 */

import { useEffect } from "react";
import { clientLogger } from "../../../services/logging/clientLogger";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { safeLocalStorageSetItem } from "../../../lib/safeLocalStorage";
import { buildOrgScopedStorageKey, resolveActiveOfflineOrgScope } from "../../../lib/orgScope";
import {
  detectRuntimeEnvironment,
  useCopilotStore,
  type CopilotRuntimeEnvironment,
} from "../../../store/copilotStore";
import { SHOWCASE_INITIAL_MESSAGES } from "../../../store/copilotShowcaseData";
import { parseChatMsgs, type CopilotChatMessage } from "./copilotStudioHelpers";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../../hooks/useOverlayEscapeStack";

export function consumePendingLaunchOnOpen(params: {
  readonly isOpen: boolean;
  readonly onPromptFill: (prompt: string) => void;
  readonly onAutoSend?: ((prompt: string) => void) | undefined;
}): boolean {
  if (!params.isOpen) return false;
  const consumed = useCopilotStore.getState().consumePendingCopilotLaunch();
  const cleaned = consumed?.prompt?.trim();
  if (!cleaned) return false;
  const activeOrgId = resolveActiveOfflineOrgScope();
  if (consumed?.organizationId && consumed.organizationId !== activeOrgId) {
    return false;
  }
  params.onPromptFill(cleaned);
  safeLocalStorageSetItem(buildOrgScopedStorageKey("dente_copilot_draft_text", activeOrgId), cleaned);
  if (consumed?.autoSend && params.onAutoSend) {
    params.onAutoSend(cleaned);
  }
  return true;
}

export function useCopilotStudioLifecycle(params: {
  isOpen: boolean;
  isSettingsOpen: boolean;
  isHistoryOpen: boolean;
  runtimeMode: CopilotRuntimeEnvironment;
  setRuntimeMode: (mode: CopilotRuntimeEnvironment) => void;
  threadKey: string;
  patientId?: string | null | undefined;
  threadMessages: Record<string, unknown[]>;
  suppressNextHydrateThreadRef: React.MutableRefObject<string | null>;
  hydrateSession: (sId: string) => Promise<boolean>;
  setAndTrackMessages: (
    updater: CopilotChatMessage[] | ((prev: CopilotChatMessage[]) => CopilotChatMessage[]),
  ) => void;
  onPromptFill: (prompt: string) => void;
  onAutoSend?: ((prompt: string) => void) | undefined;
  onClose: () => void;
}): void {
  const {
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
    onPromptFill,
    onAutoSend,
    onClose,
  } = params;
  const pendingLaunchPrompt = useCopilotStore((s) => s.pendingLaunchPrompt);

  useEffect(() => {
    if (suppressNextHydrateThreadRef.current === threadKey) {
      suppressNextHydrateThreadRef.current = null;
      return;
    }
    setAndTrackMessages([]);
    const saved = threadMessages[threadKey];
    if (saved && saved.length > 0) {
      setAndTrackMessages(parseChatMsgs(saved as Array<Record<string, unknown>>));
    } else if (threadKey && threadKey !== "default-thread") {
      void hydrateSession(threadKey).then((ok) => {
        if (!ok && !isDemoShowcaseMode()) setAndTrackMessages([]);
      });
    } else if (isDemoShowcaseMode()) {
      setAndTrackMessages(SHOWCASE_INITIAL_MESSAGES as CopilotChatMessage[]);
    }
  }, [threadKey, patientId, hydrateSession, setAndTrackMessages, suppressNextHydrateThreadRef]);

  // Cross-device live sync: merge new remote messages arriving in threadMessages[threadKey]
  const currentThreadSnapshot = threadMessages[threadKey];
  useEffect(() => {
    if (!currentThreadSnapshot || currentThreadSnapshot.length === 0) return;
    const remoteParsed = parseChatMsgs(currentThreadSnapshot as Array<Record<string, unknown>>);
    if (remoteParsed.length === 0) return;
    setAndTrackMessages((prev) => {
      if (prev.length === 0) return remoteParsed;
      const existingIds = new Set(prev.map((m) => m.id));
      const newOnes = remoteParsed.filter((m) => !existingIds.has(m.id));
      if (newOnes.length === 0) return prev;
      return [...prev, ...newOnes];
    });
  }, [currentThreadSnapshot, setAndTrackMessages]);

  useEffect(() => {
    if (!isOpen || !pendingLaunchPrompt) return;
    consumePendingLaunchOnOpen({ isOpen, onPromptFill, onAutoSend });
  }, [isOpen, pendingLaunchPrompt, patientId, onPromptFill, onAutoSend]);

  useEffect(() => {
    return onClinicEvent("copilot:fill-input", (detail) => {
      const prompt =
        detail && typeof detail === "object" && "prompt" in detail && typeof detail.prompt === "string"
          ? detail.prompt
          : undefined;
      if (prompt && prompt.trim()) {
        const cleaned = prompt.trim();
        onPromptFill(cleaned);
        safeLocalStorageSetItem(buildOrgScopedStorageKey("dente_copilot_draft_text"), cleaned);
      }
    });
  }, [onPromptFill]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const detected = detectRuntimeEnvironment();
    if (
      (detected === "desktop_native" ||
        detected === "android_capacitor" ||
        detected === "chairside_tablet" ||
        detected === "mobile_tablet") &&
      runtimeMode !== detected
    ) {
      setRuntimeMode(detected);
    }
  }, [runtimeMode, setRuntimeMode]);

  useOverlayEscapeStack({
    id: "copilot-studio-modal",
    isOpen: isOpen && !isSettingsOpen && !isHistoryOpen,
    priority: OVERLAY_PRIORITY.MODAL,
    onClose,
  });

  useEffect(() => {
    if (!isOpen) return;
    if (typeof document !== "undefined") {
      syncCopilotStudioBodyClasses(true, document.body.classList);
    }
    let sentinel: WakeLockSentinel | null = null;
    if ("wakeLock" in navigator && typeof navigator.wakeLock?.request === "function") {
      navigator.wakeLock
        .request("screen")
        .then((lock) => {
          sentinel = lock;
        })
        .catch((err) => {
          clientLogger.debug("[CopilotStudioModal] WakeLock unavailable:", err);
        });
    }
    return () => {
      if (typeof document !== "undefined") {
        syncCopilotStudioBodyClasses(false, document.body.classList);
      }
      sentinel?.release().catch((err) => {
        clientLogger.debug("[CopilotStudioModal] WakeLock release skipped:", err);
      });
    };
  }, [isOpen]);
}

export function syncCopilotStudioBodyClasses(
  isOpen: boolean,
  classList: { add: (...tokens: string[]) => void; remove: (...tokens: string[]) => void },
): void {
  if (isOpen) {
    classList.add("copilot-open", "copilot-studio-open");
  } else {
    classList.remove("copilot-open", "copilot-studio-open");
  }
}
