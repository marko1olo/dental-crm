/**
 * CopilotVoiceDock.tsx — Smart Replies, live Gemini-first voice banner with real
 * AnalyserNode / RMS visualizer, and composer row with single Primary CTA.
 */

import React from "react";
import { Mic, MicOff, Send, Sparkles } from "lucide-react";
import type { AudioStreamManager } from "../../audio/AudioStreamManager";
import { CanvasWaveform } from "../../audio/CanvasWaveform";
import type { SpeechGatewayHealthSummary } from "../../../hooks/useUnifiedDictation";
import type { UnifiedAudioMode } from "../../../services/voice/UnifiedAudioClient";
import type { CopilotChatMessage } from "./copilotStudioHelpers";
import { DenteButton, DenteInput } from "../../ui/index.js";

export interface CopilotVoiceDockProps {
  messages: CopilotChatMessage[];
  isStreaming: boolean;
  isListening: boolean;
  audioLevel: number;
  audioMode: UnifiedAudioMode;
  speechHealth: SpeechGatewayHealthSummary;
  streamManager: AudioStreamManager | null;
  inputText: string;
  hasPendingConfirmation?: boolean | undefined;
  onInputChange: (val: string) => void;
  onToggleListening: () => void;
  onStopListening: () => void;
  onSendMessage: (text?: string) => void;
}

export const CopilotVoiceDock: React.FC<CopilotVoiceDockProps> = ({
  messages,
  isStreaming,
  isListening,
  audioLevel,
  audioMode,
  speechHealth,
  streamManager,
  inputText,
  hasPendingConfirmation = false,
  onInputChange,
  onToggleListening,
  onStopListening,
  onSendMessage,
}) => {
  const replies = [...messages].reverse().find((m) => m.role === "assistant")?.suggestedReplies;
  const analyserNode = streamManager?.getAnalyserNode() ?? null;
  const isFallback =
    audioMode === "browser_speech" || (speechHealth.checked && !speechHealth.cloudReady);
  const voiceStatusTitle = isFallback
    ? "Голосовой ввод (локальный режим)"
    : "Голосовой ввод (диктовка готова)";

  const isSendPrimary = !hasPendingConfirmation || inputText.trim().length > 0;

  return (
    <>
      {isListening && (
        <div
          className="copilot-voice-banner mx-5 mt-2.5 p-2.5 rounded-xl bg-[var(--primary-soft)] border border-[var(--primary)]/30 flex items-center justify-between gap-2 text-xs shrink-0"
          data-testid="copilot-voice-listening-banner"
        >
          <div className="copilot-voice-status flex items-center gap-2.5 text-[var(--primary)] font-semibold min-w-0">
            <Mic size={15} className="shrink-0" />
            <div className="min-w-0">
              <div className="truncate">
                {isFallback ? "Локальная голосовая запись..." : "Идёт голосовая запись..."}
              </div>
              {speechHealth.fallbackReason && (
                <div className="text-[10px] font-normal text-[var(--muted)] truncate">
                  {speechHealth.fallbackReason}
                </div>
              )}
            </div>
            {analyserNode && (
              <CanvasWaveform
                analyserNode={analyserNode}
                isRecording={isListening}
                width={84}
                height={22}
                mode="bars"
                barCount={10}
                showStatusBadge={false}
              />
            )}
          </div>
          <DenteButton
            type="button"
            variant="secondary"
            size="md"
            onClick={onStopListening}
            className="shrink-0"
          >
            Стоп
          </DenteButton>
        </div>
      )}

      {replies?.length && !isStreaming ? (
        <div
          className="copilot-smart-replies-track px-3 sm:px-5 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0"
          data-testid="copilot-smart-replies"
        >
          <span className="hidden sm:flex text-xs text-[var(--primary)] font-semibold shrink-0 items-center gap-1">
            <Sparkles size={12} className="text-[var(--primary)] shrink-0" />
            <span>Подсказки:</span>
          </span>
          {replies.map((reply, i) => (
            <DenteButton
              key={i}
              type="button"
              variant="secondary"
              size="md"
              onClick={() => onSendMessage(reply)}
              className="copilot-smart-reply-chip shrink-0 bg-[var(--paper-soft)] hover:bg-[var(--paper)] hover:border-[var(--primary)]"
            >
              {reply}
            </DenteButton>
          ))}
        </div>
      ) : null}

      <div
        className={[
          "copilot-bottom-composer px-3 sm:px-5 pt-2 pb-5",
          "max-md:pb-[calc(16px+env(safe-area-inset-bottom,0px))]",
          "border-t border-[var(--line)] bg-[var(--paper)] shrink-0 space-y-1.5",
        ].join(" ")}
      >
        <div className="copilot-input-row flex items-center gap-2">
          <DenteButton
            type="button"
            variant={isListening ? "destructive" : "secondary"}
            size="lg"
            onClick={onToggleListening}
            aria-label="Голосовой ввод"
            title={voiceStatusTitle}
            className={`copilot-icon-btn w-11 px-0 shrink-0 ${
              isListening
                ? "recording"
                : "bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
            leftIcon={isListening ? <MicOff size={18} /> : <Mic size={18} />}
          >
            {isListening ? (
              <div className="copilot-vu-meter flex items-end gap-0.5 h-3.5 px-0.5" aria-label="Индикатор звука">
                {[0.6, 1.0, 0.7].map((scale, idx) => (
                  <span
                    key={idx}
                    className="w-0.5 rounded-full bg-white transition-all duration-75"
                    style={{
                      height: `${Math.max(4, Math.min(14, Math.round(4 + audioLevel * 10 * scale)))}px`,
                    }}
                  />
                ))}
              </div>
            ) : null}
          </DenteButton>

          <DenteInput
            type="text"
            value={inputText}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onSendMessage();
              }
            }}
            placeholder="Запрос или голос"
            aria-label="Запрос ассистенту"
            containerClassName="flex-1 min-w-0"
            className="copilot-text-input h-11 min-h-[44px] rounded-xl text-xs"
          />

          <DenteButton
            type="button"
            variant={isSendPrimary ? "primary" : "secondary"}
            size="md"
            onClick={() => onSendMessage()}
            className={
              isSendPrimary
                ? "dente-btn-primary copilot-send-btn h-9 px-3.5 max-md:h-11 max-md:min-h-[44px] max-md:px-3.5 bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white border border-transparent shrink-0"
                : "copilot-send-btn copilot-send-btn--secondary h-9 px-3.5 max-md:h-11 max-md:min-h-[44px] max-md:px-3.5 shrink-0"
            }
            data-testid="assistant-send-btn"
            aria-label="Отправить запрос"
            leftIcon={<Send size={15} className={isSendPrimary ? "text-white shrink-0" : "shrink-0"} />}
          >
            Отправить
          </DenteButton>
        </div>
      </div>
    </>
  );
};
