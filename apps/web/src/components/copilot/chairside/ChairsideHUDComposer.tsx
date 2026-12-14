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
      placeholder="Команда ассистенту..."
      aria-label="Команда ассистенту"
      containerClassName="flex-1 min-w-0"
      className="input-chairside-prompt bg-[var(--paper)]"
    />
    <DenteButton
      type="button"
      variant={isListening ? "destructive" : "secondary"}
      size="md"
      onClick={onToggleVoice}
      className={`btn-chairside-mic ${isListening ? "animate-pulse" : ""}`}
      aria-label="Голос"
      leftIcon={isListening ? <MicOff size={16} /> : <Mic size={16} />}
    />
    <DenteButton
      type="submit"
      variant="secondary"
      size="md"
      className="btn-chairside-send shrink-0"
      aria-label="Отправить"
      leftIcon={<Send size={14} className="shrink-0" />}
    >
      <span className="hidden sm:inline">Отправить</span>
    </DenteButton>
  </form>
);
