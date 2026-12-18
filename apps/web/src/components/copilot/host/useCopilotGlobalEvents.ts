import { useEffect, useRef } from 'react';
import { useAppStore } from '../../../store/appStore';
import { useCopilotStore } from '../../../store/copilotStore';
import { resolveClinicRoute } from '../../../router/routeResolver';
import type { CopilotUiMessage, PendingConfirmation } from '../copilotTypes';
import type { SpecialtyCategoryKey } from '../../visit/clinicalCatalog/clinicalProtocolsCatalog';
import { onClinicEvent } from "../../../lib/clinicEventBus";
import {
	hotkeyScopeRegistry,
	type HotkeyBindingDescriptor,
} from "../../../lib/hotkeys/HotkeyScopeRegistry";

function isFunctionKeyCombo(rawCombo: string): boolean {
  const keyPart = rawCombo.trim().toLowerCase().split("+").pop() ?? "";
  return /^f([1-9]|1[0-2])$/.test(keyPart);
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

  // Диктовка читается реактивно: смена хоткея в настройках перерегистрирует биндинг в реестре
  const dictationHotkey = useCopilotStore((s) => s.settings.globalDictationHotkey) || "F9";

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
      delete window.__denteCopilot;
    };
  }, []);

  useEffect(() => {
    // Копилот-хоткеи через единый HotkeyScopeRegistry (SSOT) вместо сырого window-listener:
    // F9-диктовка больше не спорит с картой врача (F9 = Касса), срабатывание
    // уважает активный слой (modal/omnibar), а F-клавиши не ловятся в полях ввода.
    const bindings: HotkeyBindingDescriptor[] = [
      {
        id: "copilot-toggle-hud-ctrl-shift-c",
        combo: "ctrl+shift+c",
        scope: "global",
        allowInInputs: true,
        title: "Копилот: HUD",
        description: "Открыть/закрыть HUD копилота",
        category: "global",
        handler: () => {
          optsRef.current.toggleHud();
          return true;
        },
      },
      {
        id: "copilot-toggle-hud-alt-c",
        combo: "alt+c",
        scope: "global",
        allowInInputs: true,
        title: "Копилот: HUD",
        description: "Открыть/закрыть HUD копилота",
        category: "global",
        handler: () => {
          optsRef.current.toggleHud();
          return true;
        },
      },
      {
        id: "copilot-dictation",
        combo: dictationHotkey,
        scope: "global",
        // F-клавиши в полях ввода не перехватываем (иначе ломаем ввод текста);
        // модификаторные комбинации в полях разрешены — прежнее поведение.
        allowInInputs: !isFunctionKeyCombo(dictationHotkey),
        title: "Копилот: диктовка",
        description: "Открыть/закрыть модалку голосовой диктовки",
        category: "global",
        handler: () => {
          if (optsRef.current.toggleVoiceModal) {
            optsRef.current.toggleVoiceModal();
          } else {
            optsRef.current.openVoiceModal();
          }
          return true;
        },
      },
    ];
    return hotkeyScopeRegistry.registerMany(bindings);
  }, [dictationHotkey]);
}
