/**
 * apps/web/src/components/visit/mobileChairside/ChairsideSmartMicrophone.tsx
 * DENTE Dental CRM — Sovereign Mobile Chairside Visit Workspace (Layer 1: SmartMicrophone Dictation Card)
 */

import React from "react";
import { Mic, MicOff } from "lucide-react";
import { DenteButton } from "../../ui";
import type { ChairsideSmartMicrophoneProps, MobileChairsideStep } from "./types";

const STEP_QUICK_PHRASES: Readonly<Record<MobileChairsideStep, ReadonlyArray<{ readonly label: string; readonly text: string }>>> = {
  complaints: [
    { label: "Боль при накусывании", text: "Боль при накусывании на зуб" },
    { label: "Реакция на холодное", text: "Кратковременная боль от холодного" },
    { label: "Скол зуба", text: "Скол коронки зуба" },
    { label: "Выпала пломба", text: "Выпала ранее поставленная пломба" },
  ],
  exam: [
    { label: "Перкуссия без боли", text: "Перкуссия безболезненна" },
    { label: "Слизистая в норме", text: "Слизистая бледно-розовая, чистая" },
    { label: "Термопроба болезненна", text: "Болезненная реакция на холод" },
    { label: "Кровоточивость десны", text: "Кровоточивость десневого края при зондировании" },
  ],
  diagnosis: [
    { label: "Кариес дентина", text: "K02.1 Кариес дентина" },
    { label: "Острый пульпит", text: "K04.0 Острый пульпит" },
    { label: "Периодонтит", text: "K04.4 Апикальный периодонтит" },
    { label: "Пародонтит", text: "K05.3 Хронический пародонтит" },
  ],
  treatment: [
    { label: "Анестезия 1,7 мл", text: "Анестезия Артикаин 1,7 мл" },
    { label: "Композитная пломба", text: "Пломба световой полимеризации" },
    { label: "Изоляция коффердам", text: "Изоляция рабочего поля коффердамом" },
    { label: "Полировка и окклюзия", text: "Финишная полировка и проверка окклюзии" },
  ],
  checkout: [],
};

export const ChairsideSmartMicrophone: React.FC<ChairsideSmartMicrophoneProps> = ({
  currentStep = "exam",
  isRecording,
  onToggleRecording,
  onAppendPhrase,
  recognizedSnippet,
  testId = "mobile-chairside-workspace",
}) => {
  const quickPhrases = STEP_QUICK_PHRASES[currentStep] ?? STEP_QUICK_PHRASES.exam;

  return (
    <div className="mobile-smart-mic-card" data-testid={`${testId}-smart-mic`}>
      <div className="mobile-smart-mic-header">
        <DenteButton
          type="button"
          variant={isRecording ? "destructive" : "secondary"}
          size="lg"
          onClick={onToggleRecording}
          className={`mobile-smart-mic-btn ${
            isRecording ? "is-listening" : "is-idle"
          }`}
          leftIcon={
            isRecording
              ? <MicOff className="w-5 h-5 shrink-0" />
              : <Mic className="w-5 h-5 shrink-0 text-[var(--primary-text)]" />
          }
          data-testid={`${testId}-mic-toggle-btn`}
        >
          <span>{isRecording ? "Идёт запись диктовки" : "Диктовка"}</span>
        </DenteButton>
      </div>

      {quickPhrases.length > 0 && (
        <div className="mobile-smart-mic-chips" data-testid={`${testId}-mic-chips-${currentStep}`}>
          {quickPhrases.map((phrase) => (
            <DenteButton
              key={phrase.label}
              type="button"
              variant="secondary"
              size="sm"
              className="mobile-smart-mic-chip"
              onClick={() => onAppendPhrase(phrase.text)}
            >
              {phrase.label}
            </DenteButton>
          ))}
        </div>
      )}

      {recognizedSnippet && (
        <div className="text-[12px] text-[var(--muted)] italic p-2 bg-[var(--paper-soft)] rounded-lg">
          Распознано: «{recognizedSnippet}»
        </div>
      )}
    </div>
  );
};
