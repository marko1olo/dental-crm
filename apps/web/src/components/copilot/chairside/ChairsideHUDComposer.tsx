import React from "react";
import { Mic, MicOff, Send } from "lucide-react";
import { DenteButton, DenteInput } from "../../ui/index.js";

export interface ChairsideHUDComposerProps {
  promptInput: string;
  onPromptInputChange: (val: string) => void;
  onSubmit: (e?: React.FormEvent) => void;
  isListening: boolean;
  onToggleVoice: () => void;
}

export const ChairsideHUDComposer: React.FC<ChairsideHUDComposerProps> = ({
  promptInput,
  onPromptInputChange,
  onSubmit,
  isListening,
  onToggleVoice,
}) => (
  <form onSubmit={onSubmit} className="chairside-hud-composer flex items-center gap-2 pt-1">
    <DenteInput
      type="text"
      value={promptInput}
      onChange={(e) => onPromptInputChange(e.target.value)}
      placeholder="Запись или вопрос"
      aria-label="Запрос ассистенту"
      containerClassName="flex-1 min-w-0"
      className="input-chairside-prompt bg-[var(--paper)]"
    />
    <DenteButton
      type="button"
      variant={isListening ? "destructive" : "secondary"}
      size="md"
      onClick={onToggleVoice}
      className={`chairside-hud-btn-mic btn-chairside-mic shrink-0 max-md:min-h-[44px] max-md:min-w-[44px] ${isListening ? "animate-pulse" : ""}`}
      aria-label={isListening ? "Остановить запись" : "Голосовой ввод"}
      leftIcon={isListening ? <MicOff size={16} /> : <Mic size={16} />}
    />
    <DenteButton
      type="submit"
      variant="secondary"
      size="md"
      className="chairside-hud-btn-send btn-chairside-send shrink-0 max-md:min-h-[44px] max-md:min-w-[44px]"
      aria-label="Отправить"
      title="Отправить запрос"
      leftIcon={<Send size={15} className="shrink-0" aria-hidden="true" />}
    />
  </form>
);
