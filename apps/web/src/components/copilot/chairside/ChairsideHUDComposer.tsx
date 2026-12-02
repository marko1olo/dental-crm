import React from "react";
import { Mic, MicOff, Send } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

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
    <input
      type="text"
      value={promptInput}
      onChange={(e) => onPromptInputChange(e.target.value)}
      placeholder="Команда ассистенту..."
      className="input-chairside-prompt flex-1 h-9 max-sm:min-h-[44px] max-sm:h-11 px-3 text-sm rounded-lg max-sm:rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] placeholder:text-[var(--muted)] focus:outline-none focus:ring-1 focus:ring-[var(--primary)]"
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
