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
import { getToothStateLabelRu, type ToothData } from "../odontogram/chart/toothChartTypes";
import { useCopilotStore } from "../../store/copilotStore";
import "./CopilotVoiceStenographer.css";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { useAppStore } from "../../store/appStore";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteTextarea } from "../ui/index.js";

export interface ParsedClinicalCommand {
  toothNumber: number | null;
  toothState: string | null;
  diagnosis: string | null;
  soapSection: "complaint" | "anamnesis" | "objectiveStatus" | "treatmentPlan" | "recommendations" | null;
  text: string;
}

const VALID_TOOTH_STATE_MAP: Readonly<Record<string, ToothData["state"]>> = {
  healthy: "Healthy",
  caries: "Caries",
  pulpitis: "Pulpitis",
  periodontitis: "Periodontitis",
  filling: "Filled",
  filled: "Filled",
  crown: "Crown",
  planned_crown: "Planned_Crown",
  implant: "Implant",
  planned_implant: "Planned_Implant",
  missing: "Missing",
  extracted: "Extracted",
  root: "Root",
  gingivitis: "Gingivitis",
};

function toToothDataState(rawState: string): ToothData["state"] | null {
  return VALID_TOOTH_STATE_MAP[rawState.trim().toLowerCase()] ?? null;
}

const CLAUSE_DIAGNOSIS_PATTERNS: ReadonlyArray<{
  readonly re: RegExp;
  readonly state: string;
  readonly label: string;
}> = [
  { re: /периодонтит/i, state: "periodontitis", label: "периодонтит" },
  { re: /пульпит/i, state: "pulpitis", label: "пульпит" },
  { re: /кариес(?:\s+(?:дентина|эмали|глубокий|средний))?/i, state: "caries", label: "кариес" },
  { re: /удален|удалён|отсутству/i, state: "missing", label: "удалён" },
  { re: /имплант/i, state: "implant", label: "имплантат" },
  { re: /коронк/i, state: "crown", label: "коронка" },
  { re: /пломб|коффердам|раббердам|оптрагейт|адгезив|бонд/i, state: "filling", label: "пломба" },
  { re: /гингивит/i, state: "gingivitis", label: "гингивит" },
  { re: /корень/i, state: "root", label: "корень" },
];

const TOOTH_NUMBER_GLOBAL_RE = /(?:зуб(?:ы|а)?\s+)?([1-4][1-8]|[5-8][1-5])(?!\d)/gi;

function detectClauseStateAndDiagnosis(clause: string): {
  readonly state: string | null;
  readonly diagnosis: string | null;
  readonly index: number;
} {
  for (const item of CLAUSE_DIAGNOSIS_PATTERNS) {
    const match = item.re.exec(clause);
    if (match) {
      return { state: item.state, diagnosis: match[0].toLowerCase(), index: match.index };
    }
  }
  return { state: null, diagnosis: null, index: -1 };
}

function detectDiarySection(
  parsed: ParsedClinicalSpeech | null,
): ParsedClinicalCommand["soapSection"] {
  if (!parsed) return null;
  if (/жалоб|болит|боль|ноет/i.test(parsed.transcript)) return "complaint";
  if (/план|назнач|рекоменд|дальше|сделать|пломб/i.test(parsed.transcript)) return "treatmentPlan";
  if (/осмотр|перкусс|зондиров|статус|полост|объективн/i.test(parsed.transcript)) return "objectiveStatus";
  return null;
}

/**
 * Parses multi-tooth clinical dictations such as:
 * - "зубы 16, 26 кариес, 36 пульпит" -> 16:caries, 26:caries, 36:pulpitis
 * - "кариес 16, 26; пульпит 36" -> 16:caries, 26:caries, 36:pulpitis
 */
export function parseDictatedToothCommands(
  textToAnalyze: string,
  parsed: ParsedClinicalSpeech | null,
  activeTooth: number | null,
): ParsedClinicalCommand[] {
  const trimmed = textToAnalyze.trim();
  if (!trimmed) return [];

  const detectedSection = detectDiarySection(parsed);
  const rawClauses = trimmed
    .split(/[,;.\n]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  const byTooth = new Map<number, ParsedClinicalCommand>();
  const pendingTeeth: number[] = [];
  let activePrefixState: { state: string; diagnosis: string } | null = null;
  let lastSeenState: { state: string; diagnosis: string } | null = null;

  const commitTeeth = (teeth: readonly number[], state: string | null, diagnosis: string | null) => {
    for (const toothNumber of teeth) {
      byTooth.set(toothNumber, {
        toothNumber,
        toothState: state,
        diagnosis,
        soapSection: detectedSection,
        text: trimmed,
      });
    }
  };

  for (const clause of rawClauses) {
    const clauseTeeth: number[] = [];
    let firstToothIndex = -1;
    const toothRe = new RegExp(TOOTH_NUMBER_GLOBAL_RE.source, "gi");
    let m: RegExpExecArray | null = null;
    while ((m = toothRe.exec(clause)) !== null) {
      const num = parseInt(m[1] ?? "", 10);
      if (Number.isInteger(num) && !clauseTeeth.includes(num)) {
        if (firstToothIndex === -1) firstToothIndex = m.index;
        clauseTeeth.push(num);
      }
    }

    const diagMatch = detectClauseStateAndDiagnosis(clause);
    if (diagMatch.state && diagMatch.diagnosis) {
      if (clauseTeeth.length > 0 && diagMatch.index < firstToothIndex) {
        // e.g. "кариес 16" — flush any unlabelled pending teeth first without stealing this diagnosis
        if (pendingTeeth.length > 0) {
          commitTeeth(pendingTeeth, activePrefixState?.state ?? null, activePrefixState?.diagnosis ?? null);
          pendingTeeth.length = 0;
        }
        activePrefixState = { state: diagMatch.state, diagnosis: diagMatch.diagnosis };
        lastSeenState = activePrefixState;
        commitTeeth(clauseTeeth, diagMatch.state, diagMatch.diagnosis);
      } else {
        // e.g. "26 кариес" or "кариес" after buffered "16, 26"
        const combined = [...pendingTeeth, ...clauseTeeth];
        pendingTeeth.length = 0;
        activePrefixState = null;
        lastSeenState = { state: diagMatch.state, diagnosis: diagMatch.diagnosis };
        if (combined.length > 0) {
          commitTeeth(combined, diagMatch.state, diagMatch.diagnosis);
        }
      }
    } else if (clauseTeeth.length > 0) {
      if (activePrefixState) {
        commitTeeth(clauseTeeth, activePrefixState.state, activePrefixState.diagnosis);
      } else {
        for (const t of clauseTeeth) {
          if (!pendingTeeth.includes(t)) pendingTeeth.push(t);
        }
      }
    }
  }

  if (pendingTeeth.length > 0) {
    commitTeeth(pendingTeeth, lastSeenState?.state ?? null, lastSeenState?.diagnosis ?? null);
  }

  if (byTooth.size > 0) {
    return Array.from(byTooth.values());
  }

  const fallbackToothList = parsed?.teeth && parsed.teeth.length > 0
    ? parsed.teeth
    : activeTooth
      ? [activeTooth]
      : [];
  const fallbackDiag = parsed?.diagnoses?.[0] ?? null;
  const fallbackState = fallbackDiag
    ? detectClauseStateAndDiagnosis(fallbackDiag).state
    : parsed?.materials?.length
      ? "filling"
      : null;

  if (fallbackToothList.length > 0) {
    return fallbackToothList.map((toothNumber) => ({
      toothNumber,
      toothState: fallbackState,
      diagnosis: fallbackDiag,
      soapSection: detectedSection,
      text: trimmed,
    }));
  }

  if (fallbackDiag || fallbackState || detectedSection) {
    return [{
      toothNumber: null,
      toothState: fallbackState,
      diagnosis: fallbackDiag,
      soapSection: detectedSection,
      text: trimmed,
    }];
  }
  return [];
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
    const prevPatientId = prevPatientIdRef.current;
    prevPatientIdRef.current = patientId;
    const unsavedText = (manualDraft || fullTranscript).trim();
    if (unsavedText.length > 0 && prevPatientId) {
      useCopilotStore.getState().savePendingDictationDraft({
        patientId: prevPatientId,
        soapPatch: { objectiveStatus: unsavedText },
      });
      showToast("Черновик диктовки сохранён для предыдущего пациента", "info");
    }
    void stopListening();
    clearTranscript();
    setManualDraft("");
    setIsEditingManually(false);
  }, [patientId, stopListening, clearTranscript, manualDraft, fullTranscript]);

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

  // SSOT: Преобразование клинически распознанной речи в массив команд по всем зубам
  const parsedCommands = useMemo<ParsedClinicalCommand[]>(() => {
    const textToAnalyze = isEditingManually ? manualDraft : (fullText || manualDraft);
    return parseDictatedToothCommands(textToAnalyze, parsed, activeTooth);
  }, [fullText, manualDraft, isEditingManually, parsed, activeTooth]);

  const handleCloseWithDraftSafety = () => {
    const unsavedText = (isEditingManually ? manualDraft : (fullText || manualDraft)).trim();
    if (unsavedText.length > 0) {
      useCopilotStore.getState().savePendingDictationDraft({
        patientId: patientId || undefined,
        soapPatch: { objectiveStatus: unsavedText },
      });
      showToast("Черновик диктовки сохранён в памяти сессии", "info");
    }
    onClose?.();
  };

  const handleApplyAll = () => {
    const effectiveText = (isEditingManually ? manualDraft : (fullText || manualDraft)).trim();
    if (!effectiveText) return;

    const toothCommands = parsedCommands.filter(
      (c): c is ParsedClinicalCommand & { toothNumber: number; toothState: string } =>
        typeof c.toothNumber === "number" && typeof c.toothState === "string" && c.toothState.length > 0,
    );

    if (toothCommands.length > 0) {
      const updatedTeethBatch = patientId ? [...(loadStoredTeethData(patientId) || [])] : [];
      const nowIso = new Date().toISOString();

      for (const cmd of toothCommands) {
        if (onApplyTooth) onApplyTooth(cmd.toothNumber, cmd.toothState);
        const mappedToothState = toToothDataState(cmd.toothState);
        if (patientId && mappedToothState) {
          const idx = updatedTeethBatch.findIndex((t) => t.toothNumber === cmd.toothNumber);
          if (idx >= 0 && updatedTeethBatch[idx]) {
            updatedTeethBatch[idx] = {
              ...updatedTeethBatch[idx],
              toothNumber: cmd.toothNumber,
              state: mappedToothState,
              updatedAt: nowIso,
            };
          } else {
            updatedTeethBatch.push({
              toothNumber: cmd.toothNumber,
              state: mappedToothState,
              updatedAt: nowIso,
            });
          }
        }
        if (typeof window !== "undefined") {
          emitClinicEvent("odontogram:update", {
            patientId: patientId || undefined,
            toothNumber: cmd.toothNumber,
            status: cmd.toothState,
            toothState: cmd.toothState,
            diagnosis: cmd.diagnosis,
          });
        }
      }

      if (patientId && updatedTeethBatch.length > 0) {
        saveStoredTeethData(patientId, updatedTeethBatch, true);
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
      ...(toothCommands.length > 0
        ? {
            toothUpdates: toothCommands.map((cmd) => ({
              toothNumber: cmd.toothNumber,
              status: cmd.toothState,
            })),
          }
        : {}),
      soapPatch,
    });

    if (onApplySoap) onApplySoap(soapPatch);
    if (typeof window !== "undefined") {
      emitClinicEvent("soap:apply-protocol", soapPatch);
    }

    if (toothCommands.length > 0) {
      const noun =
        toothCommands.length === 1
          ? "зуб"
          : toothCommands.length >= 2 && toothCommands.length <= 4
            ? "зуба"
            : "зубов";
      const missingOdontogramNotice =
        !patientId && !onApplyTooth
          ? " (откройте карту пациента, чтобы сохранить формулу)"
          : "";
      showToast(
        `Передано в карту: ${toothCommands.length} ${noun}${missingOdontogramNotice}`,
        patientId || onApplyTooth ? "success" : "info",
      );
    } else {
      showToast("Текст диктовки передан в черновик приёма", "success");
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
      aria-label="Голосовой стенограф приёма"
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

        {/* Single accessible audio VU indicator button */}
        <DenteButton
          type="button"
          variant="ghost"
          size="sm"
          className={`copilot-stenographer-vu-meter max-md:min-h-[44px] max-md:min-w-[44px] ${isListening ? "copilot-stenographer-vu-meter--active" : ""}`}
          aria-label={isListening ? "Остановить запись" : "Включить запись"}
          aria-pressed={isListening}
          onClick={() => { if (isListening) void stopListening(); else void startListening(); }}
          title={isListening ? "Остановить запись" : "Включить запись"}
          data-testid="stenographer-vu-toggle"
        >
          <span className="copilot-stenographer-vu-bars">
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
            ) : (
              [0.55, 0.85, 1.0, 0.75, 0.45].map((scale, idx) => {
                const barHeight = isListening
                  ? Math.max(4, Math.min(20, Math.round(4 + audioLevel * 16 * scale)))
                  : 4;
                return (
                  <span
                    key={idx}
                    className="copilot-vu-bar"
                    style={{ height: `${barHeight}px`, transition: "height 90ms ease-out" }}
                  />
                );
              })
            )}
          </span>
        </DenteButton>

        {onClose && !embedded && (
          <DenteButton
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleCloseWithDraftSafety}
            className="copilot-stenographer-clear-btn max-md:min-h-[44px] max-md:min-w-[44px]"
            aria-label="Закрыть стенограф"
            data-testid="stenographer-close-btn"
            leftIcon={<X size={16} />}
          />
        )}
      </header>

      {/* Body: live transcript and entities */}
      <div className="copilot-stenographer-body">
        <DenteTextarea
          value={displayDraft}
          onFocus={() => {
            if (!isEditingManually) {
              setManualDraft(displayDraft);
              setIsEditingManually(true);
            }
          }}
          onChange={(e) => {
            setIsEditingManually(true);
            setManualDraft(e.target.value);
          }}
          onBlur={() => {
            setIsEditingManually(false);
          }}
          rows={3}
          aria-label="Текст диктовки приёма"
          data-testid="stenographer-transcript-box"
          placeholder={
            isListening
              ? "Слушаю врача — продиктуйте дневник или команду, например «зубы 16, 26 кариес, 36 пульпит»"
              : "Нажмите микрофон для диктовки или введите текст вручную"
          }
        />
        {interimText && !isEditingManually ? (
          <p className="copilot-stenographer-interim m-0 text-xs">{interimText}</p>
        ) : null}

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
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <span className="text-xs text-[var(--muted)]">Отправить:</span>
            <DenteButton
              type="button"
              variant="secondary"
              size="sm"
              className="max-md:min-h-[44px]"
              onClick={handleSendToSearch}
              title="Передать текст в поиск по клинике"
              leftIcon={<Search size={12} className="text-[var(--primary-text)]" />}
            >
              Найти
            </DenteButton>
            <DenteButton
              type="button"
              variant="secondary"
              size="sm"
              className="max-md:min-h-[44px]"
              onClick={handleSendToChat}
              title="Передать текст в окно чата с ассистентом"
              leftIcon={<MessageSquare size={12} className="text-[var(--primary-text)]" />}
            >
              Спросить ассистента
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
                    {cmd.toothState
                      ? `Зуб ${cmd.toothNumber} (${getToothStateLabelRu(cmd.toothState)})`
                      : `Зуб ${cmd.toothNumber}`}
                  </span>
                )}
                {cmd.diagnosis && (
                  <span className="copilot-entity-pill copilot-entity-pill--diagnosis">
                    {cmd.diagnosis}
                  </span>
                )}
                {cmd.soapSection && idx === 0 && (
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
