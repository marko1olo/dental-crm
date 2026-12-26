import React, { useState, useCallback, useMemo, useRef, useEffect } from "react";
import { AlertCircle } from "lucide-react";
import { clientLogger } from "../../services/logging/clientLogger";
import { CLINICAL_PRESETS, type ClinicalPreset, defaultPreset } from "./chairside/chairsidePresets";
import { mapToCanonicalToothState } from "./chairside/canonicalToothStateMapper";
import {
  resolveInitialProposals,
  resolvePresetSelection,
  parseChairsideAnesthetic,
  type ChairsidePresetAnesthetic,
} from "./chairside/chairsidePresetResolver";
import { useUnifiedDictation } from "../../hooks/useUnifiedDictation";
import { ChairsideHUDProposals } from "./chairside/ChairsideHUDProposals";
import { ChairsideHUDCapsule, formatCompactPatientName } from "./chairside/ChairsideHUDCapsule";
import { ChairsideThoughtStream } from "./chairside/ChairsideThoughtStream";
import { ChairsideHUDComposer } from "./chairside/ChairsideHUDComposer";
import { ChairsideHUDFooter } from "./chairside/ChairsideHUDFooter";
import { ChairsideIntercomBar } from "../communications/ChairsideIntercomBar";
import { mapVoiceIntentToHUDProposals } from "./chairside/chairsideVoiceIntentMapper";
import type {
  ChairsideCopilotHUDProps, ChairsideThoughtStep, ChairsideToothProposal,
  ChairsideServiceProposal, ChairsideSoapProposal, ChairsideAnestheticProposal,
  ChairsideConsentProposal, ChairsideSafetyAlert,
} from "./chairside/chairsideTypes";
import { type DentalVoiceIntent, parseDentalVoiceSpeech } from "../../services/voice";
import { executeCopilotAgentRequest } from "./chairside/chairsideAgentExecutor";
import { useCopilotStore } from "../../store/copilotStore";
import { kopecksToRubles, rublesToKopecks } from "@dental/shared";
import "./ChairsideCopilotHUD.css";
import { DenteButton } from "../ui/index.js";
import {
  applyChairsideServicesProposal,
  applyChairsideSoapProposal,
  applyChairsideToothProposal,
} from "./chairside/chairsideProposalActions";

export {
  type ChairsideCopilotHUDProps, type ChairsideThoughtStep, type ChairsideToothProposal,
  type ChairsideServiceProposal, type ChairsideSoapProposal, type ChairsideAnestheticProposal,
  type ChairsideConsentProposal, type ChairsideSafetyAlert, type ClinicalPreset,
  CLINICAL_PRESETS, mapToCanonicalToothState,
};

export { parseChairsideAnesthetic, type ChairsidePresetAnesthetic };

export const ChairsideCopilotHUD: React.FC<ChairsideCopilotHUDProps> = (props) => {
  const {
    initialOpen = true, initialDocked = false, initialCompact = false, initialMinimized = false, activeTooth,
    patientName, patientAllergies = [], onClose, onApplyToothState,
    onUpdateToothStatus, onApplyServices, onAddBillingItem, onApplySoapNotes,
    onApplySoapDiary, onDisposeCarpule, onPrintInformedConsent, onApplyAll, className = "",
    initialThoughts, initialToothProposal, initialServicesProposal, initialSoapProposal,
    initialAnestheticProposal, initialSafetyAlert, initialPresetIndex,
  } = props;

  const displayPatientName = patientName?.trim() ? patientName : "Пациент не выбран";
  const compactPatientName = formatCompactPatientName(displayPatientName);
  const formattedAllergies = useMemo(
    () =>
      patientAllergies
        .map((item) => item.trim().replace(/^аллергия\s+(?:на\s+)?/i, "").trim())
        .filter(Boolean)
        .join(", "),
    [patientAllergies],
  );
  const hasActiveTooth = typeof activeTooth === "number";

  const [isOpen, setIsOpen] = useState(initialOpen);
  const [isDocked, setIsDocked] = useState(initialDocked);
  const [isMinimized, setIsMinimized] = useState(initialMinimized);
  const [isDrawerOpen, setIsDrawerOpen] = useState(!initialCompact);
  const [promptInput, setPromptInput] = useState("");
  const [activePresetIndex, setActivePresetIndex] = useState<number | null>(initialPresetIndex ?? null);
  const [fallbackBanner, setFallbackBanner] = useState<string | null>(null);

  const initialResolved = useMemo(() => resolveInitialProposals(props), []);
  const [toothProposal, setToothProposal] = useState<ChairsideToothProposal | null>(initialResolved.toothProposal);
  const [servicesProposal, setServicesProposal] = useState<ChairsideServiceProposal[]>(initialResolved.servicesProposal);
  const [soapProposal, setSoapProposal] = useState<ChairsideSoapProposal>(initialResolved.soapProposal);
  const [anestheticProposal, setAnestheticProposal] = useState<ChairsideAnestheticProposal | null>(initialResolved.anestheticProposal);
  const [consentProposal, setConsentProposal] = useState<ChairsideConsentProposal | null>(initialResolved.consentProposal);
  const [safetyAlert, setSafetyAlert] = useState<ChairsideSafetyAlert | null>(initialResolved.safetyAlert);

  const [thoughts, setThoughts] = useState<ChairsideThoughtStep[]>(() => {
    return initialThoughts ? [...initialThoughts] : [];
  });
  const [isExecutingAgent, setIsExecutingAgent] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [isOpen, isDrawerOpen, props.patientId, activePresetIndex]);

  const servicesTotalKopecks = useMemo(
    () =>
      servicesProposal.reduce((sum, s) => {
        const kopecks =
          typeof s.priceKopecks === "number"
            ? s.priceKopecks
            : rublesToKopecks(s.priceRub ?? 0);
        return sum + kopecks * s.quantity;
      }, 0),
    [servicesProposal]
  );

  const servicesTotalPrice = useMemo(
    () => kopecksToRubles(servicesTotalKopecks),
    [servicesTotalKopecks]
  );

  const handleIntentParsed = useCallback((intent: DentalVoiceIntent) => {
    if (!intent) return;
    setSoapProposal((prevSoap) => {
      const mapped = mapVoiceIntentToHUDProposals(intent, prevSoap);
      if (mapped.toothProposal) setToothProposal(mapped.toothProposal);
      if (mapped.anestheticProposal) setAnestheticProposal(mapped.anestheticProposal);
      if (mapped.servicesProposal) setServicesProposal(mapped.servicesProposal);
      return mapped.soapPatch ? { ...prevSoap, ...mapped.soapPatch } : prevSoap;
    });
  }, []);

  const handleExecutePrompt = useCallback(
    async (textToExecute: string) => {
      const text = textToExecute.trim();
      if (!text) return;
      setIsExecutingAgent(true);
      try {
        const result = await executeCopilotAgentRequest({
          promptText: text,
          activeTooth: activeTooth ?? undefined,
          patientId: props.patientId,
          patientAllergies,
          onThoughtChunk: (chunk) => {
            setThoughts((prev) => {
              if (prev.length === 0) {
                return [{ id: "stream-thought-1", stepNumber: 1, title: chunk.trim().split("\n")[0] || "Анализ модели", status: "running", detail: chunk.trim() }];
              }
              const updated = [...prev];
              const last = updated[updated.length - 1];
              if (!last) return updated;
              const updatedLast: ChairsideThoughtStep = {
                id: last.id,
                stepNumber: last.stepNumber,
                title: last.title,
                status: last.status,
                detail: (last.detail || "") + chunk,
                ...(last.durationMs !== undefined ? { durationMs: last.durationMs } : {}),
              };
              updated[updated.length - 1] = updatedLast;
              return updated;
            });
          },
        });

        if (result.toothProposal) setToothProposal(result.toothProposal);
        if (result.servicesProposal) setServicesProposal(result.servicesProposal);
        if (result.soapProposal) setSoapProposal(result.soapProposal);
        if (result.anestheticProposal !== undefined) setAnestheticProposal(result.anestheticProposal);
        if (result.consentProposal !== undefined) setConsentProposal(result.consentProposal);
        if (result.safetyAlert !== undefined) setSafetyAlert(result.safetyAlert);
        if (result.thoughts && result.thoughts.length > 0) setThoughts(result.thoughts);
        if (result.activePresetIndex !== undefined) setActivePresetIndex(result.activePresetIndex);
        if (result.isLocalFallback) {
          setFallbackBanner(result.fallbackMessage || "Автономный локальный режим");
        } else if (result.verdict || result.toothProposal || result.soapProposal) {
          setFallbackBanner(null);
        }
      } catch (err) {
        clientLogger.warn("[ChairsideCopilotHUD] Agent execution failed:", err);
      } finally {
        setIsExecutingAgent(false);
      }
    },
    [activeTooth, props.patientId, patientAllergies]
  );

  const handleVoiceFinalText = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      setPromptInput(trimmed);
      const intent = parseDentalVoiceSpeech(trimmed);
      if (intent) handleIntentParsed(intent);
      void handleExecutePrompt(trimmed);
    },
    [handleExecutePrompt, handleIntentParsed]
  );

  const handleVoiceInterimText = useCallback(
    (interim: string) => {
      const trimmed = interim.trim();
      if (!trimmed) return;
      const intent = parseDentalVoiceSpeech(trimmed);
      if (intent) handleIntentParsed(intent);
    },
    [handleIntentParsed]
  );

  const { isRecording: isListening, toggleDictation: handleToggleVoice } = useUnifiedDictation({
    context: "visit",
    patientId: props.patientId,
    onResult: handleVoiceFinalText,
    onInterim: handleVoiceInterimText,
  });

  const handleApplyTooth = useCallback(() => {
    const applied = applyChairsideToothProposal({
      toothProposal,
      patientId: props.patientId,
      onApplyToothState,
      onUpdateToothStatus,
    });
    if (applied) {
      setToothProposal((prev) => (prev ? { ...prev, applied: true } : null));
    }
  }, [toothProposal, onApplyToothState, onUpdateToothStatus, props.patientId]);

  const handleApplyServices = useCallback(() => {
    applyChairsideServicesProposal({
      servicesProposal,
      servicesTotalKopecks,
      servicesTotalPrice,
      patientId: props.patientId,
      onApplyServices,
      onAddBillingItem,
    });
    setServicesProposal((prev) => prev.map((s) => ({ ...s, applied: true })));
  }, [servicesProposal, servicesTotalKopecks, servicesTotalPrice, onApplyServices, onAddBillingItem, props.patientId]);

  const handleApplySoap = useCallback(() => {
    applyChairsideSoapProposal({
      soapProposal,
      patientId: props.patientId,
      onApplySoapNotes,
      onApplySoapDiary,
    });
    setSoapProposal((prev) => ({ ...prev, applied: true }));
  }, [soapProposal, onApplySoapNotes, onApplySoapDiary, props.patientId]);

  const handleApplyAllActions = useCallback(() => {
    handleApplyTooth();
    handleApplyServices();
    handleApplySoap();
    if (onApplyAll) onApplyAll();
  }, [handleApplyTooth, handleApplyServices, handleApplySoap, onApplyAll]);

  const handleDismissAll = useCallback(() => {
    setToothProposal(null);
    setServicesProposal([]);
    setSoapProposal({
      complaint: "",
      anamnesis: "",
      objectiveStatus: "",
      diagnosis: "",
      treatmentPlan: "",
      recommendations: "",
      applied: false,
    });
    setSafetyAlert(null);
    setAnestheticProposal(null);
    setConsentProposal(null);
    setActivePresetIndex(null);
    setFallbackBanner(null);
  }, []);

  const handleSelectPreset = useCallback((index: number) => {
    setActivePresetIndex(index);
    const resolved = resolvePresetSelection(index, activeTooth);
    setToothProposal(resolved.toothProposal);
    setServicesProposal(resolved.servicesProposal);
    setSoapProposal(resolved.soapProposal);
    setAnestheticProposal(resolved.anestheticProposal);
    setConsentProposal(resolved.consentProposal);
    setSafetyAlert(resolved.safetyAlert);
  }, [activeTooth]);

  const handleCloseHUD = () => {
    setIsOpen(false);
    useCopilotStore.getState().setIsHudOpen(false);
    if (onClose) onClose();
  };

  const handleSendPrompt = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (promptInput.trim()) {
      void handleExecutePrompt(promptInput);
      setPromptInput("");
    }
  };

  if (!isOpen) return null;

  if (isMinimized) {
    return (
      <div
        className={`chairside-copilot-hud ${isDocked ? "chairside-copilot-hud--docked" : "chairside-copilot-hud--floating"} ${className}`}
        data-testid="chairside-copilot-hud-minimized"
      >
        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setIsMinimized(false)}
          className="chairside-hud-pill"
          data-testid="btn-chairside-hud-expand"
          aria-label="Развернуть ассистента у кресла"
        >
          <div className="chairside-hud-pill-icon" />
          <span>Ассистент у кресла</span>
          <span className="chairside-hud-pill-badge">Готов</span>
        </DenteButton>
      </div>
    );
  }

  return (
    <aside
      className={`chairside-copilot-hud ${isDocked ? "chairside-copilot-hud--docked" : "chairside-copilot-hud--floating"} ${className}`}
      aria-label="Клинический ассистент ДЕНТА"
      data-testid="chairside-copilot-hud"
    >
      <div className={`chairside-hud-panel ${!isDrawerOpen ? "chairside-hud-panel--compact" : ""}`}>
        {/* Mobile Apple Bottom Sheet Drag Handle */}
        <div
          className="chairside-hud-drag-handle-wrap md:hidden flex justify-center pt-2 pb-1 cursor-grab"
          onClick={() => setIsDrawerOpen((d) => !d)}
          role="button"
          tabIndex={0}
          aria-label="Свернуть или развернуть панель ассистента"
        >
          <div className="w-9 h-1.5 touch-none rounded-full bg-[var(--line)]" />
        </div>

        {/* Capsule 1-Line Bar */}
        <ChairsideHUDCapsule
          displayPatientName={displayPatientName}
          isListening={isListening}
          onToggleVoice={handleToggleVoice}
          toothProposal={toothProposal}
          onRemoveTooth={() => setToothProposal(null)}
          diagnosis={soapProposal.diagnosis}
          onRemoveDiagnosis={() => setSoapProposal((p) => ({ ...p, diagnosis: "" }))}
          anestheticProposal={anestheticProposal}
          onRemoveAnesthetic={() => setAnestheticProposal(null)}
          servicesProposal={servicesProposal}
          servicesTotalPrice={servicesTotalPrice}
          servicesTotalKopecks={servicesTotalKopecks}
          onRemoveServices={() => setServicesProposal([])}
          onApplyAllActions={handleApplyAllActions}
          isDrawerOpen={isDrawerOpen}
          onToggleDrawer={() => setIsDrawerOpen((d) => !d)}
          isDocked={isDocked}
          onToggleDock={() => setIsDocked((d) => !d)}
          onMinimize={() => setIsMinimized(true)}
          onClose={handleCloseHUD}
          onExpandToStudio={() => {
            useCopilotStore.getState().expandToStudio();
          }}
        />

        {/* Mobile Compact Context Row (Patient · Tooth · Status) */}
        {isDrawerOpen && (
          <div
            className="chairside-hud-mobile-context md:hidden shrink-0 flex items-center gap-1.5 px-3 py-1.5 border-b border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--ink)]"
            data-testid="chairside-mobile-context"
          >
            <span className="font-medium whitespace-nowrap">{compactPatientName}</span>
            {toothProposal && (
              <>
                <span className="text-[var(--muted)]">·</span>
                <span className="whitespace-nowrap">{`Зуб ${toothProposal.toothNumber} · ${toothProposal.stateLabel.replace(/\s*\([A-Za-z0-9]+\)\s*$/, "").trim()}`}</span>
              </>
            )}
          </div>
        )}

        {/* Expanded Body Panel (Header + Scrollable Body + Pinned Footer) */}
        {isDrawerOpen && (
          <>
          <div ref={bodyRef} className="chairside-hud-expanded-body chairside-hud-body p-3 flex flex-col gap-3">
            {/* Chairside Intercom Bar (Mandates 8bj, 8aq) */}
            <ChairsideIntercomBar
              cabinetNumber={props.cabinetNumber ?? props.chairId}
              patientId={props.patientId || undefined}
              patientName={displayPatientName}
              defaultCollapsed={true}
            />

            {/* Passive Allergy Notice (Mandates 8e, 8y) - strictly AlertCircle vector icon, zero emojis */}
            {formattedAllergies && (
              <div className="chairside-hud-alert shrink-0 flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--warn)]/10 border border-[var(--warn)]/20 text-xs text-[var(--ink)]" data-testid="chairside-patient-allergies">
                <AlertCircle size={14} className="text-[var(--warn)] shrink-0" />
                <span className="font-medium min-w-0 break-words">{`Аллергия: ${formattedAllergies}`}</span>
              </div>
            )}

            {/* Local Fallback Banner (DEF-AI-03: clear notice + direct settings trigger) */}
            {fallbackBanner && (
              <div
                className="chairside-hud-alert shrink-0 flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[var(--warn)]/10 border border-[var(--warn)]/30 text-xs text-[var(--ink)]"
                data-testid="chairside-local-fallback-banner"
              >
                <div className="flex items-center gap-2">
                  <AlertCircle size={14} className="text-[var(--warn)] shrink-0" />
                  <span className="font-medium">{fallbackBanner}</span>
                </div>
                <DenteButton
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => useCopilotStore.getState().setSettingsOpen(true)}
                >
                  Настройки
                </DenteButton>
              </div>
            )}

            {/* Quick Clinical Presets Chips with right CSS mask fade */}
            <div className="chairside-hud-presets-wrap relative shrink-0">
            <div className="chairside-hud-presets flex flex-row overflow-x-auto no-scrollbar gap-2 py-1 pr-6 max-sm:flex-nowrap shrink-0" role="toolbar" aria-label="Клинические сценарии">
              <DenteButton
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => handleSelectPreset(0)}
                aria-pressed={activePresetIndex === 0}
                data-active={activePresetIndex === 0 ? "true" : "false"}
                className={`chairside-hud-preset-chip shrink-0 whitespace-nowrap btn-preset-caries-16 ${activePresetIndex === 0 ? "chairside-hud-preset-chip--active" : ""}`}
              >
                <span className="chairside-hud-preset-label">
                  {activeTooth ? `Кариес ${activeTooth} (пломба и анестезия)` : "Кариес (пломба и анестезия)"}
                </span>
              </DenteButton>
              <DenteButton
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => handleSelectPreset(1)}
                aria-pressed={activePresetIndex === 1}
                data-active={activePresetIndex === 1 ? "true" : "false"}
                className={`chairside-hud-preset-chip shrink-0 whitespace-nowrap btn-preset-pulpitis-26 ${activePresetIndex === 1 ? "chairside-hud-preset-chip--active" : ""}`}
              >
                <span className="chairside-hud-preset-label">
                  Пульпит 26 (эндодонтия 3 канала)
                </span>
              </DenteButton>
              <DenteButton
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => handleSelectPreset(2)}
                aria-pressed={activePresetIndex === 2}
                data-active={activePresetIndex === 2 ? "true" : "false"}
                className={`chairside-hud-preset-chip shrink-0 whitespace-nowrap btn-preset-hygiene ${activePresetIndex === 2 ? "chairside-hud-preset-chip--active" : ""}`}
              >
                <span className="chairside-hud-preset-label">
                  Профгигиена (ультразвук и полировка)
                </span>
              </DenteButton>
            </div>
            </div>

            {/* Collapsible Thought Stream (ReAct reasoning steps) */}
            <ChairsideThoughtStream thoughts={thoughts} isExecutingAgent={isExecutingAgent} />

            {/* Decomposed Proposal Cards: Odontogram, Услуги, Дневник приёма, Anesthetic, Consent, Safety Alert */}
            <ChairsideHUDProposals
              toothProposal={toothProposal}
              servicesProposal={servicesProposal}
              servicesTotalPrice={servicesTotalPrice}
              servicesTotalKopecks={servicesTotalKopecks}
              soapProposal={soapProposal}
              anestheticProposal={anestheticProposal}
              consentProposal={consentProposal}
              safetyAlert={safetyAlert}
              onApplyTooth={handleApplyTooth}
              onApplyServices={handleApplyServices}
              onApplySoap={handleApplySoap}
              onEditSoap={() => {
                useCopilotStore.getState().expandToStudio();
              }}
              onApplyAll={handleApplyAllActions}
              onDisposeCarpule={onDisposeCarpule}
              onPrintInformedConsent={onPrintInformedConsent}
              onDismissSafetyAlert={() => setSafetyAlert(null)}
            />

            {/* Quick Prompt Input + Autonomy Footer pinned at bottom */}
          </div>
          <div className="chairside-hud-docked-bottom shrink-0 flex flex-col gap-2 px-3 pt-2 pb-[calc(12px+env(safe-area-inset-bottom))] bg-[var(--paper-strong)] border-t border-[var(--line)]">
            <ChairsideHUDComposer
              promptInput={promptInput}
              onPromptInputChange={setPromptInput}
              onSubmit={handleSendPrompt}
              isListening={isListening}
              onToggleVoice={handleToggleVoice}
            />
            <ChairsideHUDFooter
              onDismissAll={handleDismissAll}
              onApplyAllActions={handleApplyAllActions}
            />
          </div>
          </>
        )}
      </div>
    </aside>
  );
};

export default ChairsideCopilotHUD;
