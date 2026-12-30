/**
 * CopilotVoiceStenographer.tsx — Сквозной голосовой стенограф приёма DENTE CRM.
 * SSOT голосового контура с реальным VoiceEngine (Gemini STT + Web Speech fallback).
 * Мандаты 8b (320-390 строк), 8e (автономия врача), 8am (единый дизайн-код).
 */

import React, { useState, useEffect, useMemo, useRef } from "react";
import { Mic, MicOff, Check, RotateCcw, X, Search, MessageSquare, Stethoscope } from "lucide-react";
import { useUnifiedDictation } from "../../hooks/useUnifiedDictation";
import { CanvasWaveform } from "../audio/CanvasWaveform";
import { extractClinicalTerms, type ParsedClinicalSpeech } from "../../services/voice/clinicalTermsExtractor";
import { loadStoredTeethData, saveStoredTeethData } from "../odontogram/odontogramStorage";
import type { ToothData } from "../odontogram/ToothChart";
import { useCopilotStore } from "../../store/copilotStore";
import "./CopilotVoiceStenographer.css";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { useAppStore } from "../../store/appStore";
import { DenteButton } from "../ui/index.js";

export interface ParsedClinicalCommand {
  toothNumber: number | null;
  toothState: string | null;
  diagnosis: string | null;
  soapSection: "complaint" | "anamnesis" | "objectiveStatus" | "treatmentPlan" | "recommendations" | null;
  text: string;
}

const SOAP_SECTION_LABELS_RU: Record<NonNullable<ParsedClinicalCommand["soapSection"]>, string> = {
  complaint: "Жалобы",
  anamnesis: "Анамнез",
  objectiveStatus: "Объективный статус",
  treatmentPlan: "План и проведённое лечение",
  recommendations: "Рекомендации",
};

export interface CopilotVoiceStenographerProps {
  isOpen?: boolean | undefined;
  embedded?: boolean | undefined;
  patientId?: string | undefined;
  activeTooth?: number | null | undefined;
  patientName?: string | undefined;
  initialTranscript?: string | undefined;
  onClose?: (() => void) | undefined;
  onApplySoap?: ((patch: Record<string, string>) => void) | undefined;
  onApplyTooth?: ((tooth: number, state: string) => void) | undefined;
  className?: string | undefined;
}

export const CopilotVoiceStenographer: React.FC<CopilotVoiceStenographerProps> = ({
  isOpen = true,
  embedded = false,
  patientId,
  activeTooth = null,
  patientName = "",
  initialTranscript = "",
  onClose,
  onApplySoap,
  onApplyTooth,
  className = "",
}) => {
  const [manualDraft, setManualDraft] = useState(initialTranscript);
  const [isEditingManually, setIsEditingManually] = useState(false);

  const {
    isRecording: isListening,
    isReconnecting,
    statusLabel: voiceStatusLabel,
    audioLevel,
    streamManager,
    speechHealth,
    interimText,
    finalText,
    fullTranscript,
    error: voiceError,
    toggleDictation: toggleListening,
    stopDictation: stopListening,
    startDictation: startListening,
    retryDictation: retryListening,
    clearTranscript,
  } = useUnifiedDictation({ autoFallback: true, patientId });

  const wasOpenRef = useRef(false);
  const prevPatientIdRef = useRef<string | undefined>(patientId);
  useEffect(() => {
    if (prevPatientIdRef.current === patientId) return;
    prevPatientIdRef.current = patientId;
    void stopListening();
    clearTranscript();
    setManualDraft("");
    setIsEditingManually(false);
  }, [patientId, stopListening, clearTranscript]);

  useEffect(() => {
    if (isOpen && !embedded && !wasOpenRef.current) {
      wasOpenRef.current = true;
      void startListening();
    } else if (!isOpen) {
      if (wasOpenRef.current) {
        void stopListening();
        clearTranscript();
      }
      wasOpenRef.current = false;
    }
  }, [isOpen, embedded, startListening, stopListening, clearTranscript]);

  const fullText = fullTranscript || (finalText ? `${finalText} ${interimText}`.trim() : interimText);

  const parsed = useMemo<ParsedClinicalSpeech | null>(() => {
    const textToAnalyze = isEditingManually ? manualDraft : (fullText || manualDraft);
    if (!textToAnalyze.trim()) return null;
    return extractClinicalTerms(textToAnalyze);
  }, [isEditingManually, manualDraft, fullText]);

  useEffect(() => {
    if (initialTranscript && !finalText) {
      setManualDraft(initialTranscript);
    }
  }, [initialTranscript, finalText]);

  // SSOT: Преобразование клинически распознанной речи в команды врача
  const parsedCommands = useMemo<ParsedClinicalCommand[]>(() => {
    const textToAnalyze = isEditingManually ? manualDraft : (fullText || manualDraft);
    if (!textToAnalyze.trim()) return [];

    const currentParsed: ParsedClinicalSpeech | null = parsed;
    const commands: ParsedClinicalCommand[] = [];

    const toothNum = currentParsed?.teeth?.[0] || activeTooth || null;
    const diagnosis = currentParsed?.diagnoses?.[0] || null;
    let toothState: string | null = null;
    if (diagnosis) {
      const lower = diagnosis.toLowerCase();
      if (lower.includes("кариес")) toothState = "caries";
      else if (lower.includes("пульпит")) toothState = "pulpitis";
      else if (lower.includes("периодонтит")) toothState = "periodontitis";
    }
    if (!toothState && currentParsed?.materials?.length) toothState = "filling";
    let detectedSection: ParsedClinicalCommand["soapSection"] = null;
    if (currentParsed?.soap?.subjective) detectedSection = "complaint";
    else if (currentParsed?.soap?.plan) detectedSection = "treatmentPlan";
    else if (currentParsed?.soap?.objective) detectedSection = "objectiveStatus";
    if (toothNum || toothState || diagnosis || detectedSection) {
      commands.push({ toothNumber: toothNum, toothState, diagnosis, soapSection: detectedSection, text: textToAnalyze });
    }
    return commands;
  }, [fullText, manualDraft, isEditingManually, parsed, activeTooth]);

  const handleApplyAll = () => {
    const effectiveText = (isEditingManually ? manualDraft : (fullText || manualDraft)).trim();
    if (!effectiveText) return;

    const lastToothCommand = [...parsedCommands].reverse().find((c) => c.toothNumber && c.toothState);
    if (lastToothCommand && lastToothCommand.toothNumber && lastToothCommand.toothState) {
      if (onApplyTooth) onApplyTooth(lastToothCommand.toothNumber, lastToothCommand.toothState);
      if (patientId) {
        const currentTeeth = loadStoredTeethData(patientId) || [];
        const updatedTeeth = [...currentTeeth];
        const idx = updatedTeeth.findIndex((t) => t.toothNumber === lastToothCommand.toothNumber);
        const nowIso = new Date().toISOString();
        const toothState = lastToothCommand.toothState as ToothData["state"];
        if (idx >= 0 && updatedTeeth[idx]) {
          updatedTeeth[idx] = { ...updatedTeeth[idx], toothNumber: lastToothCommand.toothNumber, state: toothState, updatedAt: nowIso };
        } else {
          updatedTeeth.push({ toothNumber: lastToothCommand.toothNumber, state: toothState, updatedAt: nowIso });
        }
        saveStoredTeethData(patientId, updatedTeeth, true);
      }
      if (typeof window !== "undefined") {
        emitClinicEvent("odontogram:update", {
              patientId: patientId || undefined,
              toothNumber: lastToothCommand.toothNumber,
              status: lastToothCommand.toothState,
              toothState: lastToothCommand.toothState,
              diagnosis: lastToothCommand.diagnosis,
            });
      }
    }

    const soapPatch: Record<string, string> = {};
    if (parsed?.soap?.subjective) soapPatch.complaint = parsed.soap.subjective;
    if (parsed?.soap?.objective) soapPatch.objectiveStatus = parsed.soap.objective;
    if (parsed?.soap?.assessment) soapPatch.diagnosis = parsed.soap.assessment;
    if (parsed?.soap?.plan) soapPatch.treatmentPlan = parsed.soap.plan;

    if (Object.keys(soapPatch).length === 0) {
      soapPatch.objectiveStatus = effectiveText;
    }

    useCopilotStore.getState().savePendingDictationDraft({
      patientId: patientId || undefined,
      ...(lastToothCommand?.toothNumber && lastToothCommand.toothState
        ? {
            toothUpdates: [{ toothNumber: lastToothCommand.toothNumber, status: lastToothCommand.toothState }],
          }
        : {}),
      soapPatch,
    });

    if (onApplySoap) onApplySoap(soapPatch);
    if (typeof window !== "undefined") {
      emitClinicEvent("soap:apply-protocol", soapPatch);
    }

    handleClear();
    if (onClose && !embedded) onClose();
  };

  const handleClear = () => {
    clearTranscript();
    setManualDraft("");
    setIsEditingManually(false);
  };

  const handleSendToSearch = () => {
    const text = (isEditingManually ? manualDraft : (fullText || manualDraft)).trim();
    if (!text || typeof window === "undefined") return;
    useAppStore.getState().setOmnibarOpen(true);
    emitClinicEvent("ui:open-command-hub", { query: text });
  };

  const handleSendToChat = () => {
    const text = (isEditingManually ? manualDraft : (fullText || manualDraft)).trim();
    if (!text || typeof window === "undefined") return;
    emitClinicEvent("copilot:fill-input", { prompt: text });
    emitClinicEvent("copilot:open", { prompt: text });
  };

  const displayDraft = isEditingManually ? manualDraft : (fullText || manualDraft);

  if (!isOpen) return null;

  return (
    <div
      className={`copilot-voice-stenographer ${embedded ? "copilot-voice-stenographer--embedded" : "copilot-voice-stenographer--modal"} ${className}`}
      data-testid="copilot-voice-stenographer"
      role="region"
      aria-label="Голосовой стенограф приема"
    >
      <div className="copilot-stenographer-drag-handle" aria-hidden="true" />

      {/* Header */}
      <header className="copilot-stenographer-header">
        <div className="copilot-stenographer-title-box">
          <div
            className={`copilot-stenographer-status-dot ${isListening ? "copilot-stenographer-status-dot--listening" : "copilot-stenographer-status-dot--ready"}`}
          />
          <div>
            <h3 className="copilot-stenographer-title">Голосовой стенограф приёма</h3>
            <p className="copilot-stenographer-subtitle">
              {[
                patientName.trim(),
                activeTooth ? `Зуб ${activeTooth}` : "",
                isReconnecting
                  ? "Переподключаю…"
                  : speechHealth.checked && !speechHealth.cloudReady
                    ? "Резервная диктовка"
                    : voiceStatusLabel,
              ].filter(Boolean).join(" • ")}
            </p>
          </div>
        </div>

        {/* Audio VU Wave with real AnalyserNode / RMS audioLevel */}
        <div
          className={`copilot-stenographer-vu-meter ${isListening ? "copilot-stenographer-vu-meter--active" : ""}`}
          aria-label="Индикатор аудио-сигнала"
          onClick={() => { if (isListening) void stopListening(); else void startListening(); }}
          title={isListening ? "Остановить запись" : "Включить запись"}
          style={{ cursor: "pointer" }}
        >
          {streamManager?.getAnalyserNode() && isListening ? (
            <CanvasWaveform
              analyserNode={streamManager.getAnalyserNode()}
              isRecording={isListening}
              width={64}
              height={22}
              mode="bars"
              barCount={8}
              showStatusBadge={false}
            />
          ) : null}
          {[0.55, 0.85, 1.0, 0.75, 0.45].map((scale, idx) => {
            const barHeight = isListening
              ? Math.max(4, Math.min(20, Math.round(4 + audioLevel * 16 * scale)))
              : 4;
            return (
              <div
                key={idx}
                className="copilot-vu-bar"
                style={{ height: `${barHeight}px`, transition: "height 90ms ease-out" }}
              />
            );
          })}
        </div>

        {onClose && !embedded && (
          <DenteButton
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            className="copilot-stenographer-clear-btn"
            aria-label="Закрыть стенограф"
            data-testid="stenographer-close-btn"
            leftIcon={<X size={16} />}
          />
        )}
      </header>

      {/* Body: live transcript and entities */}
      <div className="copilot-stenographer-body">
        <div
          className="copilot-stenographer-transcript-box"
          data-testid="stenographer-transcript-box"
          contentEditable={true}
          suppressContentEditableWarning
          onFocus={() => setIsEditingManually(true)}
          onBlur={(e) => {
            const text = (e.currentTarget.textContent || "").trim();
            setManualDraft(text);
            setIsEditingManually(false);
          }}
          onInput={(e) => {
            setManualDraft((e.currentTarget.textContent || "").trim());
          }}
        >
          {displayDraft ? <span>{displayDraft} </span> : null}
          {interimText && !isEditingManually ? (
            <span className="copilot-stenographer-interim">{interimText}</span>
          ) : null}
          {!displayDraft && !interimText && (
            <div className="copilot-stenographer-empty-hint">
              {isListening
                ? "Слушаю врача... Продиктуйте дневник или команду (напр. «кариес 16», «жалобы на ноющие боли»)"
                : "Нажмите микрофон для начала клинической диктовки или введите текст"}
            </div>
          )}
        </div>

        {voiceError && (
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--danger)] px-2.5 py-1.5 bg-[var(--danger-soft)] rounded-lg">
            <span className="min-w-0 break-words">{voiceError}</span>
            <DenteButton
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void retryListening()}
              className="shrink-0 max-md:min-h-[44px]"
              data-testid="stenographer-voice-retry-btn"
            >
              Повторить
            </DenteButton>
          </div>
        )}

        {/* Quick routing pills: В поиск Ctrl+K / В чат Копайлота */}
        {(displayDraft || interimText) && (
          <div className="flex items-center gap-2 pt-1 text-xs">
            <span className="text-xs text-[var(--muted)]">Отправить:</span>
            <DenteButton
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleSendToSearch}
              title="Передать текст в глобальный поиск Ctrl+K"
              leftIcon={<Search size={12} className="text-[var(--primary-text)]" />}
            >
              В поиск (Ctrl+K)
            </DenteButton>
            <DenteButton
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleSendToChat}
              title="Передать текст в окно чата с ассистентом"
              leftIcon={<MessageSquare size={12} className="text-[var(--primary-text)]" />}
            >
              В чат ИИ
            </DenteButton>
          </div>
        )}

        {/* Parsed Clinical Entities */}
        {parsedCommands.length > 0 && (
          <div className="copilot-stenographer-entities" data-testid="stenographer-entities">
            {parsedCommands.map((cmd, idx) => (
              <React.Fragment key={idx}>
                {cmd.toothNumber && (
                  <span className="copilot-entity-pill copilot-entity-pill--tooth">
                    <Stethoscope size={11} />
                    Зуб {cmd.toothNumber} {cmd.toothState ? `(${cmd.toothState})` : ""}
                  </span>
                )}
                {cmd.diagnosis && (
                  <span className="copilot-entity-pill copilot-entity-pill--diagnosis">
                    {cmd.diagnosis}
                  </span>
                )}
                {cmd.soapSection && (
                  <span className="copilot-entity-pill copilot-entity-pill--soap">
                    {`Раздел: ${SOAP_SECTION_LABELS_RU[cmd.soapSection] ?? cmd.soapSection}`}
                  </span>
                )}
              </React.Fragment>
            ))}
          </div>
        )}
      </div>

      {/* Actions Toolbar: Вторичные слева, ровно ОДНА Primary CTA справа */}
      <footer className="copilot-stenographer-actions flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <DenteButton
            type="button"
            variant={isListening ? "destructive" : "secondary"}
            size="md"
            onClick={toggleListening}
            className={`copilot-stenographer-mic-btn ${isListening ? "copilot-stenographer-mic-btn--active" : ""}`}
            aria-label={isListening ? "Остановить запись" : "Включить запись"}
            data-testid="stenographer-mic-toggle"
            leftIcon={isListening ? <MicOff size={18} /> : <Mic size={18} />}
          />

          <DenteButton
            type="button"
            variant="ghost"
            size="md"
            onClick={handleClear}
            className="copilot-stenographer-clear-btn"
            aria-label="Очистить черновик"
            title="Очистить черновик"
            data-testid="stenographer-clear-btn"
            leftIcon={<RotateCcw size={16} />}
          />
        </div>

        <DenteButton
          type="button"
          variant="primary"
          size="md"
          onClick={handleApplyAll}
          className="copilot-stenographer-apply-btn"
          data-testid="stenographer-apply-btn"
          leftIcon={<Check size={16} />}
        >
          Применить в карту
        </DenteButton>
      </footer>
    </div>
  );
};

export default CopilotVoiceStenographer;
