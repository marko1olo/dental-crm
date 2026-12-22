import React from "react";
import {
  Mic, MicOff, Check, X, ChevronDown, ChevronUp,
  Columns, Minimize2, Sparkles,
} from "lucide-react";
import { formatKopecksToRub, rublesToKopecks } from "@dental/shared/money";
import type {
  ChairsideToothProposal,
  ChairsideServiceProposal,
  ChairsideAnestheticProposal,
} from "./chairsideTypes";
import { DenteButton } from "../../ui/index.js";

export interface ChairsideHUDCapsuleProps {
  displayPatientName: string;
  isListening: boolean;
  onToggleVoice: () => void;
  toothProposal: ChairsideToothProposal | null;
  onRemoveTooth: () => void;
  diagnosis: string;
  onRemoveDiagnosis: () => void;
  anestheticProposal: ChairsideAnestheticProposal | null;
  onRemoveAnesthetic: () => void;
  servicesProposal: ChairsideServiceProposal[];
  servicesTotalPrice: number;
  servicesTotalKopecks?: number | undefined;
  onRemoveServices: () => void;
  onApplyAllActions: () => void;
  isDrawerOpen: boolean;
  onToggleDrawer: () => void;
  isDocked: boolean;
  onToggleDock: () => void;
  onMinimize: () => void;
  onClose: () => void;
  onExpandToStudio?: (() => void) | undefined;
}

export const ChairsideHUDCapsule: React.FC<ChairsideHUDCapsuleProps> = ({
  displayPatientName,
  isListening,
  onToggleVoice,
  toothProposal,
  onRemoveTooth,
  diagnosis,
  onRemoveDiagnosis,
  anestheticProposal,
  onRemoveAnesthetic,
  servicesProposal,
  servicesTotalPrice,
  servicesTotalKopecks,
  onRemoveServices,
  onApplyAllActions,
  isDrawerOpen,
  onToggleDrawer,
  isDocked,
  onToggleDock,
  onMinimize,
  onClose,
  onExpandToStudio,
}) => {
  return (
    <div className="chairside-hud-capsule" data-testid="chairside-hud-capsule">
      <div className="chairside-hud-capsule-brand flex items-center gap-2 shrink-0 whitespace-nowrap">
        <span className="chairside-hud-status-dot shrink-0" />
        <span className="font-semibold text-xs text-[var(--ink)] whitespace-nowrap shrink-0">Копилот у кресла</span>
        <span className="chairside-hud-badge-chair hidden md:inline-flex">В кресле</span>
        <span className="text-xs text-[var(--muted)] hidden lg:inline-block truncate max-w-[120px]">{displayPatientName}</span>
      </div>

      {/* VU-meter Audio Microphone */}
      <DenteButton
        type="button"
        variant={isListening ? "destructive" : "secondary"}
        size="sm"
        onClick={onToggleVoice}
        className={`chairside-hud-btn-mic-capsule btn-capsule-mic ${isListening ? "chairside-hud-btn-mic-capsule--active" : ""}`}
        aria-label="Индикатор звука микрофона"
        data-testid="chairside-mic-capsule"
        leftIcon={isListening ? <MicOff size={15} /> : <Mic size={15} />}
      >
        <div className={`chairside-vu-meter ${isListening ? "chairside-vu-meter--active" : ""}`} aria-label="Индикатор звука микрофона">
          <span className="chairside-vu-bar chairside-vu-bar--1" />
          <span className="chairside-vu-bar chairside-vu-bar--2" />
          <span className="chairside-vu-bar chairside-vu-bar--3" />
          <span className="chairside-vu-bar chairside-vu-bar--4" />
          <span className="chairside-vu-bar chairside-vu-bar--5" />
        </div>
      </DenteButton>

      {/* Live Action Pills */}
      <div className="chairside-hud-live-pills hidden md:flex" data-testid="chairside-hud-live-pills">
        {toothProposal && (
          <div className="chairside-live-pill chairside-live-pill--tooth live-pill-tooth" data-testid="live-pill-tooth">
            <span className="chairside-live-pill-text">{`Зуб ${toothProposal.toothNumber}`}: {toothProposal.stateLabel}</span>
            <DenteButton type="button" variant="ghost" size="sm" onClick={onRemoveTooth} className="btn-remove-pill-tooth h-5 min-h-0 w-5 px-0" aria-label="Удалить зуб" data-testid="btn-remove-pill-tooth" leftIcon={<X size={10} />} />
          </div>
        )}
        {diagnosis ? (
          <div className="chairside-live-pill chairside-live-pill--diagnosis live-pill-diagnosis" data-testid="live-pill-diagnosis">
            <span className="chairside-live-pill-text">{diagnosis}</span>
            <DenteButton type="button" variant="ghost" size="sm" onClick={onRemoveDiagnosis} className="btn-remove-pill-diagnosis h-5 min-h-0 w-5 px-0" aria-label="Удалить диагноз" data-testid="btn-remove-pill-diagnosis" leftIcon={<X size={10} />} />
          </div>
        ) : null}
        {anestheticProposal && (
          <div className="chairside-live-pill chairside-live-pill--anesthetic live-pill-anesthetic" data-testid="live-pill-anesthetic">
            <span className="chairside-live-pill-text">{anestheticProposal.drugName}</span>
            <DenteButton type="button" variant="ghost" size="sm" onClick={onRemoveAnesthetic} className="btn-remove-pill-anesthetic h-5 min-h-0 w-5 px-0" aria-label="Удалить анестетик" data-testid="btn-remove-pill-anesthetic" leftIcon={<X size={10} />} />
          </div>
        )}
        {servicesProposal.length > 0 && (
          <div className="chairside-live-pill chairside-live-pill--services live-pill-services" data-testid="live-pill-services">
            <span className="chairside-live-pill-text font-mono">{formatKopecksToRub(servicesTotalKopecks ?? rublesToKopecks(servicesTotalPrice))}</span>
            <DenteButton type="button" variant="ghost" size="sm" onClick={onRemoveServices} className="btn-remove-pill-services h-5 min-h-0 w-5 px-0" aria-label="Удалить услуги" data-testid="btn-remove-pill-services" leftIcon={<X size={10} />} />
          </div>
        )}
        {!toothProposal && !diagnosis && !anestheticProposal && servicesProposal.length === 0 && (
          <div className="chairside-live-pill chairside-live-pill--ready text-xs text-[var(--muted)] flex items-center gap-1.5" data-testid="live-pill-ready">
            <span>Готов к диктовке</span>
          </div>
        )}
      </div>

      {/* Capsule Action Buttons */}
      <div className="chairside-hud-capsule-actions flex items-center gap-1.5 ml-auto">
        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          onClick={onApplyAllActions}
          className="chairside-hud-btn-quick-apply chairside-capsule-btn-apply btn-capsule-apply-scheme dente-btn-secondary hidden sm:inline-flex"
          data-testid="chairside-btn-quick-apply"
          leftIcon={<Check size={14} />}
          rightIcon={<kbd className="chairside-capsule-kbd">↵</kbd>}
        >
          Применить к схеме
        </DenteButton>

        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          onClick={onToggleDrawer}
          className="chairside-hud-btn-icon btn-toggle-capsule-drawer"
          title={isDrawerOpen ? "Свернуть панель" : "Развернуть детали"}
          aria-label="Развернуть"
          leftIcon={isDrawerOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        />

        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          onClick={onToggleDock}
          className="chairside-hud-btn-icon btn-chairside-hud-dock-toggle"
          title="Переключить докинг"
          aria-label="Докинг"
          leftIcon={<Columns size={14} />}
        />

        {onExpandToStudio && (
          <DenteButton
            type="button"
            variant="secondary"
            size="sm"
            onClick={onExpandToStudio}
            className="chairside-hud-btn-icon btn-chairside-hud-expand-studio hover:text-[var(--primary)]"
            title="Развернуть Студию Копилота"
            aria-label="Развернуть Студию Копилота"
            data-testid="btn-chairside-hud-expand-studio"
            leftIcon={<Sparkles size={14} />}
          />
        )}

        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          onClick={onMinimize}
          className="chairside-hud-btn-icon btn-chairside-hud-minimize"
          title="Свернуть в пилюлю"
          aria-label="Свернуть"
          leftIcon={<Minimize2 size={14} />}
        />

        <DenteButton
          type="button"
          variant="secondary"
          size="sm"
          onClick={onClose}
          className="chairside-hud-btn-icon btn-chairside-hud-close"
          title="Закрыть HUD"
          aria-label="Закрыть"
          leftIcon={<X size={15} />}
        />
      </div>
    </div>
  );
};
