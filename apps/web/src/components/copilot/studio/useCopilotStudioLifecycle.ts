/**
 * useCopilotStudioLifecycle.ts — Runtime auto-detection, WakeLock, Escape handler,
 * external prompt fill event, and thread hydration effects for CopilotStudioModal.
 */

import { useEffect } from "react";
import { clientLogger } from "../../../services/logging/clientLogger";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { safeLocalStorageSetItem } from "../../../lib/safeLocalStorage";
import { detectRuntimeEnvironment, type CopilotRuntimeEnvironment } from "../../../store/copilotStore";
import { SHOWCASE_INITIAL_MESSAGES } from "../../../store/copilotShowcaseData";
import { parseChatMsgs, type CopilotChatMessage } from "./copilotStudioHelpers";
import { onClinicEvent } from "../../../lib/clinicEventBus";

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
    onClose,
  } = params;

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

  useEffect(() => {
    return onClinicEvent("copilot:fill-input", (detail) => {
      const prompt =
        detail && typeof detail === "object" && "prompt" in detail && typeof detail.prompt === "string"
          ? detail.prompt
          : undefined;
      if (prompt && prompt.trim()) {
        const cleaned = prompt.trim();
        onPromptFill(cleaned);
        safeLocalStorageSetItem("dente_copilot_draft_text", cleaned);
      }
    });
  }, [onPromptFill]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const detected = detectRuntimeEnvironment();
    if (detected === "desktop_native" && runtimeMode !== "desktop_native") {
      setRuntimeMode("desktop_native");
    } else if (
      (detected === "chairside_tablet" || detected === "mobile_tablet") &&
      runtimeMode !== detected
    ) {
      setRuntimeMode(detected);
    }
  }, [runtimeMode, setRuntimeMode]);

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
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSettingsOpen && !isHistoryOpen) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      if (typeof document !== "undefined") {
        syncCopilotStudioBodyClasses(false, document.body.classList);
      }
      sentinel?.release().catch((err) => {
        clientLogger.debug("[CopilotStudioModal] WakeLock release skipped:", err);
      });
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, isSettingsOpen, isHistoryOpen, onClose]);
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
