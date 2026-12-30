/**
 * apps/web/src/components/visit/mobileChairside/ChairsideSmartMicrophone.tsx
 * DENTE Dental CRM — Sovereign Mobile Chairside Visit Workspace (Layer 1: SmartMicrophone Dictation Card)
 */

import React from "react";
import { Mic, MicOff } from "lucide-react";
import { DenteButton } from "../../ui";
import type { ChairsideSmartMicrophoneProps } from "./types";

export const ChairsideSmartMicrophone: React.FC<ChairsideSmartMicrophoneProps> = ({
  isRecording,
  onToggleRecording,
  onAppendPhrase,
  recognizedSnippet,
  testId = "mobile-chairside-workspace",
}) => {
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

      <div className="mobile-smart-mic-chips">
        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          className="mobile-smart-mic-chip"
          onClick={() => onAppendPhrase("Перкуссия безболезненна")}
        >
          Перкуссия без боли
        </DenteButton>
        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          className="mobile-smart-mic-chip"
          onClick={() => onAppendPhrase("Анестезия Артикаин 1,7 мл")}
        >
          Анестезия 1,7 мл
        </DenteButton>
        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          className="mobile-smart-mic-chip"
          onClick={() => onAppendPhrase("Слизистая бледно-розовая, чистая")}
        >
          Слизистая в норме
        </DenteButton>
        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          className="mobile-smart-mic-chip"
          onClick={() => onAppendPhrase("Пломба световой полимеризации")}
        >
          Композитная пломба
        </DenteButton>
      </div>

      {recognizedSnippet && (
        <div className="text-[12px] text-[var(--muted)] italic p-2 bg-[var(--paper-soft)] rounded-lg">
          Распознано: «{recognizedSnippet}»
        </div>
      )}
    </div>
  );
};
