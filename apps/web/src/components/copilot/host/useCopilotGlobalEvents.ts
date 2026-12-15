import { useEffect, useRef } from 'react';
import { useAppStore } from '../../../store/appStore';
import { useCopilotStore } from '../../../store/copilotStore';
import { resolveClinicRoute } from '../../../router/routeResolver';
import type { CopilotUiMessage, PendingConfirmation } from '../copilotTypes';
import type { SpecialtyCategoryKey } from '../../visit/clinicalCatalog/clinicalProtocolsCatalog';
import { onClinicEvent } from "../../../lib/clinicEventBus";
import {
	isEditableEventTarget,
	normalizeEventKey,
} from "../../../lib/hotkeys/HotkeyScopeRegistry";

function matchesConfiguredHotkey(e: KeyboardEvent, rawCombo: string): boolean {
  const combo = rawCombo.trim().toLowerCase();
  if (!combo) return false;
  const parts = combo.split("+").map((p) => p.trim()).filter(Boolean);
  const keyPart = parts[parts.length - 1];
  if (!keyPart) return false;
  const needsCtrl = parts.includes("ctrl") || parts.includes("control");
  const needsShift = parts.includes("shift");
  const needsAlt = parts.includes("alt");
  const needsMeta = parts.includes("meta") || parts.includes("cmd");
  if (e.ctrlKey !== needsCtrl || e.shiftKey !== needsShift || e.altKey !== needsAlt || e.metaKey !== needsMeta) {
    return false;
  }
  const logicalKey = normalizeEventKey(e);
  const normalizedKey = (e.key || "").toLowerCase();
  const normalizedCode = (e.code || "").toLowerCase();
  const isMatch =
    logicalKey === keyPart ||
    normalizedKey === keyPart ||
    (keyPart === "space" && (normalizedKey === " " || normalizedCode === "space"));
  if (!isMatch) return false;

  const isTypingTarget = isEditableEventTarget(e.target);
  const isFunctionKey = /^f([1-9]|1[0-2])$/.test(keyPart);
  if (isTypingTarget && !needsCtrl && !needsAlt && !needsMeta && !isFunctionKey) {
    return false;
  }
  return true;
}

export interface DenteCopilotGlobalBridge {
  open: () => void;
  close: () => void;
  toggle: () => void;
  openHud: () => void;
  closeHud: () => void;
  toggleHud: () => void;
  openVoiceModal: () => void;
  closeVoiceModal: () => void;
  toggleVoiceModal?: () => void;
  openTreatmentPlanCopilot: () => void;
  closeTreatmentPlanCopilot: () => void;
  openAiSettings: () => void;
  setContext: (ctx: { patientName?: string | null; patientId?: string | null; activeTooth?: number | null } | null) => void;
  setMessages: (msgs: CopilotUiMessage[]) => void;
  setPending: (pend: PendingConfirmation | null) => void;
  setBusy: (b: boolean) => void;
  setPhase: (p: string | null) => void;
  setActiveTab: (tab: 'chat' | 'pending') => void;
  setProactiveAlerts?: (alerts: unknown[]) => void;
  setWhatsappHitLCards?: (cards: unknown[]) => void;
}

declare global {
  interface Window {
    __denteCopilot?: DenteCopilotGlobalBridge;
  }
}

export interface UseCopilotGlobalEventsOptions {
  openDrawer: () => void;
  closeDrawer: () => void;
  toggle: () => void;
  setActiveTab: (tab: 'chat' | 'pending') => void;
  openHud: () => void;
  closeHud: () => void;
  toggleHud: () => void;
  openVoiceModal: () => void;
  closeVoiceModal: () => void;
  toggleVoiceModal?: () => void;
  openTreatmentPlanCopilot: () => void;
  closeTreatmentPlanCopilot: () => void;
  setCustomMessages: (msgs: CopilotUiMessage[]) => void;
  setCustomPending: (pend: PendingConfirmation | null) => void;
  setCustomContext?: (ctx: { patientName?: string | null; patientId?: string | null; activeTooth?: number | null } | null) => void;
  setCustomBusy?: (busy: boolean) => void;
  setCustomPhase?: (phase: string | null) => void;
  onOpenCatalog: (tooth?: number, category?: SpecialtyCategoryKey) => void;
}

export function useCopilotGlobalEvents(opts: UseCopilotGlobalEventsOptions): void {
  const optsRef = useRef(opts);
  optsRef.current = opts;

  useEffect(() => {
    const checkAndTrigger = () => {
      const search = window.location?.search ?? '';
      const params = new URLSearchParams(search);
      const hash = window.location?.hash || '';
      if (resolveClinicRoute(search, hash).studio?.kind !== 'copilot') {
        const hashToken = hash.split(/[?&]/)[0] || '';
        const isCopilotRequested =
          params.get('copilot') === 'drawer' ||
          params.get('copilot') === 'studio' ||
          params.get('copilot') === 'open' ||
          params.get('ai') === '1' ||
          params.get('assistant') === '1' ||
          ['#copilot-drawer', '#copilot-studio', '#ai', '#assistant', '#chairside-copilot'].includes(hashToken);

        if (isCopilotRequested) optsRef.current.openDrawer();
      }
      if (params.get('hud') === 'open' || hash.includes('chairside-hud')) optsRef.current.openHud();
      if (params.get('voice') === 'open' || hash.includes('voice-stenographer')) optsRef.current.openVoiceModal();
    };

    checkAndTrigger();

    window.__denteCopilot = {
      open: () => optsRef.current.openDrawer(),
      close: () => optsRef.current.closeDrawer(),
      toggle: () => optsRef.current.toggle(),
      openHud: () => optsRef.current.openHud(),
      closeHud: () => optsRef.current.closeHud(),
      toggleHud: () => optsRef.current.toggleHud(),
      openVoiceModal: () => optsRef.current.openVoiceModal(),
      closeVoiceModal: () => optsRef.current.closeVoiceModal(),
      openTreatmentPlanCopilot: () => optsRef.current.openTreatmentPlanCopilot(),
      closeTreatmentPlanCopilot: () => optsRef.current.closeTreatmentPlanCopilot(),
      openAiSettings: () => {
        useAppStore.getState().setCurrentView('settings');
        useAppStore.getState().setSettingsTab('ai');
      },
      setContext: (ctx: { patientName?: string | null; patientId?: string | null; activeTooth?: number | null } | null) => optsRef.current.setCustomContext?.(ctx),
      setMessages: (msgs: CopilotUiMessage[]) => optsRef.current.setCustomMessages(msgs),
      setPending: (pend: PendingConfirmation | null) => optsRef.current.setCustomPending(pend),
      setBusy: (b: boolean) => optsRef.current.setCustomBusy?.(b),
      setPhase: (p: string | null) => optsRef.current.setCustomPhase?.(p),
      setActiveTab: (tab: 'chat' | 'pending') => optsRef.current.setActiveTab(tab),
    };

    const handleCustomToggle = () => optsRef.current.toggle();
    const handleToggleHud = () => optsRef.current.toggleHud();
    const handleOpenCatalog = (e: Event) => {
      const customEvent = e as CustomEvent<{ tooth?: number; query?: string; category?: SpecialtyCategoryKey }>;
      if (customEvent.detail) {
        optsRef.current.onOpenCatalog(customEvent.detail.tooth, customEvent.detail.category);
      } else {
        optsRef.current.onOpenCatalog();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      const logicalKey = normalizeEventKey(e);
      if ((e.ctrlKey && e.shiftKey && logicalKey === "c") || (e.altKey && logicalKey === "c")) {
        e.preventDefault();
        optsRef.current.toggleHud();
        return;
      }
      const dictationHotkey = useCopilotStore.getState().settings.globalDictationHotkey || "F9";
      if (matchesConfiguredHotkey(e, dictationHotkey)) {
        e.preventDefault();
        if (optsRef.current.toggleVoiceModal) {
          optsRef.current.toggleVoiceModal();
        } else {
          optsRef.current.openVoiceModal();
        }
      }
    };

    const handleOpenCopilot = (detail?: unknown) => {
      if (detail && typeof detail === "object") {
        if ("messages" in detail && Array.isArray(detail.messages)) {
          optsRef.current.setCustomMessages(detail.messages as CopilotUiMessage[]);
        }
        if ("pending" in detail && detail.pending !== undefined) {
          optsRef.current.setCustomPending(detail.pending as PendingConfirmation | null);
        }
        if ("activeTab" in detail && (detail.activeTab === "chat" || detail.activeTab === "pending")) {
          optsRef.current.setActiveTab(detail.activeTab);
        }
        const tooth =
          "activeTooth" in detail && (typeof detail.activeTooth === "number" || detail.activeTooth === null)
            ? detail.activeTooth
            : "tooth" in detail && (typeof detail.tooth === "number" || detail.tooth === null)
              ? detail.tooth
              : undefined;
        const patientIdVal =
          "patientId" in detail && (typeof detail.patientId === "string" || detail.patientId === null)
            ? detail.patientId
            : undefined;
        const patientNameVal =
          "patientName" in detail && (typeof detail.patientName === "string" || detail.patientName === null)
            ? detail.patientName
            : undefined;
        if (tooth !== undefined || patientIdVal !== undefined || patientNameVal !== undefined) {
          optsRef.current.setCustomContext?.({
            ...(patientNameVal !== undefined ? { patientName: patientNameVal } : {}),
            ...(patientIdVal !== undefined ? { patientId: patientIdVal } : {}),
            ...(tooth !== undefined ? { activeTooth: tooth } : {}),
          });
        }
      }
      optsRef.current.openDrawer();
    };

    const handleCloseDrawer = () => optsRef.current.closeDrawer();
    const handleOpenHud = () => optsRef.current.openHud();
    const handleCloseHud = () => optsRef.current.closeHud();
    const handleOpenVoiceModal = () => optsRef.current.openVoiceModal();
    const handleCloseVoiceModal = () => optsRef.current.closeVoiceModal();
    const handleToggleVoiceModal = () => {
      if (optsRef.current.toggleVoiceModal) {
        optsRef.current.toggleVoiceModal();
      } else {
        optsRef.current.openVoiceModal();
      }
    };
    const handleOpenTreatmentPlan = () => optsRef.current.openTreatmentPlanCopilot();
    const handleCloseTreatmentPlan = () => optsRef.current.closeTreatmentPlanCopilot();

    window.addEventListener('hashchange', checkAndTrigger);
    window.addEventListener('popstate', checkAndTrigger);

    const unsubClinicEv_0 = onClinicEvent("copilot:toggle", () => { handleCustomToggle(); });
    const unsubClinicEv_open = onClinicEvent("copilot:open", (detail) => { handleOpenCopilot(detail); });
    const unsubClinicEv_1 = onClinicEvent("copilot:close", () => { handleCloseDrawer(); });
    const unsubClinicEv_3 = onClinicEvent("copilot:toggle-chairside-hud", () => { handleToggleHud(); });
    const unsubClinicEv_4 = onClinicEvent("copilot:open-chairside-hud", () => { handleOpenHud(); });
    const unsubClinicEv_5 = onClinicEvent("copilot:close-chairside-hud", () => { handleCloseHud(); });
    const unsubClinicEv_6 = onClinicEvent("voice:open", () => { handleOpenVoiceModal(); });
    const unsubClinicEv_7 = onClinicEvent("voice:close", () => { handleCloseVoiceModal(); });
    const unsubClinicEv_8 = onClinicEvent("voice:toggle", () => { handleToggleVoiceModal(); });
    const unsubClinicEv_9 = onClinicEvent("copilot:open-tp", () => { handleOpenTreatmentPlan(); });
    const unsubClinicEv_10 = onClinicEvent("copilot:close-tp", () => { handleCloseTreatmentPlan(); });
    const unsubClinicEv_catalog = onClinicEvent("copilot:open-protocols-catalog", (detail) => {
      const cat =
        detail && typeof detail === "object" && "category" in detail && typeof detail.category === "string"
          ? (detail.category as SpecialtyCategoryKey)
          : undefined;
      optsRef.current.onOpenCatalog?.(undefined, cat);
    });
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('hashchange', checkAndTrigger);
      window.removeEventListener('popstate', checkAndTrigger);
      unsubClinicEv_0();
      unsubClinicEv_open();
      unsubClinicEv_1();
      unsubClinicEv_3();
      unsubClinicEv_4();
      unsubClinicEv_5();
      unsubClinicEv_6();
      unsubClinicEv_7();
      unsubClinicEv_8();
      unsubClinicEv_9();
      unsubClinicEv_10();
      unsubClinicEv_catalog();
      window.removeEventListener('keydown', handleKeyDown);
      delete window.__denteCopilot;
    };
  }, []);
}
