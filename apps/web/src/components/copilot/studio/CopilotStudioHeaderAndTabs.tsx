/**
 * CopilotStudioHeaderAndTabs.tsx — Header, drag handle, telemetry bar,
 * and 3 Apple HIG Segmented tabs for CopilotStudioModal.
 */

import React from "react";
import {
  Activity,
  BookOpen,
  Bot,
  Brain,
  Globe,
  MessageSquare,
  Minimize2,
  Monitor,
  Sliders,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";
import { CopilotContextTelemetryBar } from "../telemetry/CopilotContextTelemetryBar";
import type { CopilotStudioTab, StudioContextSnapshot } from "./copilotStudioHelpers";
import type {
  CopilotInteractionMode,
  CopilotRuntimeEnvironment,
} from "../../../store/copilotStore";
import { DenteButton, DenteSegmented, type DenteSegmentedOption } from "../../ui/index.js";

export interface CopilotStudioHeaderAndTabsProps {
  ctxSnapshot: StudioContextSnapshot;
  activeTab: CopilotStudioTab;
  setActiveTab: (tab: CopilotStudioTab) => void;
  interactionMode?: CopilotInteractionMode | undefined;
  onInteractionModeChange?: ((mode: CopilotInteractionMode) => void) | undefined;
  runtimeMode?: CopilotRuntimeEnvironment | undefined;
  onOpenHistory: () => void;
  onOpenSettings: () => void;
  onCollapseToHud: () => void;
  onClose: () => void;
}

const TAB_ITEMS: Array<{
  id: CopilotStudioTab;
  full: string;
  short: string;
}> = [
  { id: "dialog", full: "Клинический диалог", short: "Диалог" },
  { id: "actions", full: "Быстрые действия", short: "Действия" },
  { id: "memory", full: "Память ИИ", short: "Память" },
];

function renderTabIcon(tabId: CopilotStudioTab) {
  if (tabId === "actions") return <Activity size={13} className="shrink-0" />;
  if (tabId === "memory") return <Brain size={13} className="shrink-0" />;
  return <BookOpen size={13} className="shrink-0" />;
}

export const CopilotStudioHeaderAndTabs: React.FC<CopilotStudioHeaderAndTabsProps> = ({
  ctxSnapshot,
  activeTab,
  setActiveTab,
  interactionMode = "agent",
  onInteractionModeChange,
  runtimeMode = "web_browser",
  onOpenHistory,
  onOpenSettings,
  onCollapseToHud,
  onClose,
}) => {
  const tabOptions: DenteSegmentedOption<CopilotStudioTab>[] = TAB_ITEMS.map((tab) => ({
    value: tab.id,
    label: tab.full,
    shortLabel: tab.short,
    icon: renderTabIcon(tab.id),
  }));
  const modeOptions: DenteSegmentedOption<CopilotInteractionMode>[] = [
    { value: "agent", label: "Агент", icon: <Bot size={12} className="shrink-0" /> },
    { value: "chat", label: "Чат", icon: <MessageSquare size={12} className="shrink-0" /> },
  ];
  const envBadge =
    runtimeMode === "desktop_native"
      ? { label: "ПК-станция", icon: <Monitor size={11} className="shrink-0 text-[var(--primary)]" /> }
      : runtimeMode === "android_capacitor"
        ? { label: "Android", icon: <Smartphone size={11} className="shrink-0 text-[var(--primary)]" /> }
        : { label: "Браузер", icon: <Globe size={11} className="shrink-0 text-[var(--primary)]" /> };

  return (
    <>
      <div className="copilot-studio-drag-handle-wrap md:hidden flex justify-center pt-2.5 pb-1">
        <div className="copilot-studio-drag-handle w-9 h-1.5 touch-none rounded-full bg-[var(--line)]" />
      </div>

      <header
        className={[
          "copilot-studio-header px-3 sm:px-6 py-2 sm:py-2.5 border-b border-[var(--line)]",
          "flex items-center justify-between gap-2 shrink-0",
        ].join(" ")}
      >
        <div className="copilot-studio-brand flex items-center gap-2 min-w-0 flex-1">
          <div
            className={[
              "copilot-studio-icon-badge w-8 h-8 rounded-lg bg-[var(--primary-soft)]",
              "border border-[var(--primary)]/25 flex items-center justify-center",
              "text-[var(--primary)] shrink-0",
            ].join(" ")}
          >
            <Sparkles size={16} />
          </div>
          <div className="copilot-studio-title-box min-w-0 flex-1">
            <div className="copilot-studio-title-row flex items-center gap-1.5">
              <h2 className="copilot-studio-heading text-sm font-bold tracking-tight text-[var(--ink)] whitespace-nowrap">
                ДЕНТА Копайлот
              </h2>
              <span
                className="copilot-pulse-dot w-2 h-2 rounded-full bg-[var(--success)] animate-pulse shrink-0"
                title="Движок активен"
              />
            </div>
            <div className="copilot-studio-submeta flex items-center gap-1 text-xs text-[var(--muted)]">
              <span className="text-[11px] text-[var(--muted)] font-medium whitespace-nowrap">
                <span className="hidden sm:inline">Клинический ассистент врача</span>
                <span className="sm:hidden">Ассистент</span>
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <DenteButton
            type="button"
            variant="secondary"
            size="md"
            onClick={onOpenHistory}
            data-testid="copilot-history-trigger"
            title="История диалогов"
            aria-label="История диалогов"
            leftIcon={<MessageSquare size={15} />}
          />
          <DenteButton
            type="button"
            variant="secondary"
            size="md"
            onClick={onOpenSettings}
            data-testid="copilot-settings-trigger"
            title="Настройки ИИ"
            aria-label="Настройки ИИ"
            leftIcon={<Sliders size={15} />}
          />
          <DenteButton
            type="button"
            variant="secondary"
            size="md"
            onClick={onCollapseToHud}
            data-testid="copilot-collapse-to-hud-trigger"
            className="copilot-studio-collapse-btn"
            title="Свернуть в панель у кресла (HUD)"
            aria-label="Свернуть в панель у кресла"
            leftIcon={<Minimize2 size={15} />}
          />
          <DenteButton
            type="button"
            variant="secondary"
            size="md"
            onClick={onClose}
            data-testid="copilot-studio-close-btn"
            className="copilot-close-btn"
            aria-label="Закрыть кабинет копайлота"
            leftIcon={<X size={16} />}
          />
        </div>
      </header>

      <CopilotContextTelemetryBar
        patientName={ctxSnapshot.patientName}
        patientId={ctxSnapshot.patientId}
        activeTooth={ctxSnapshot.activeTooth}
        activeDoctor={ctxSnapshot.activeDoctor}
        activeView={ctxSnapshot.activeViewLabel}
        allergies={ctxSnapshot.allergies ?? null}
        compact
      />

      <div className="copilot-tabs-segmented-wrapper px-3 sm:px-4 py-1.5 sm:py-2 border-b border-[var(--line)] bg-[var(--paper)] shrink-0 space-y-1.5 sm:space-y-2">
        <DenteSegmented
          options={tabOptions}
          value={activeTab}
          onChange={setActiveTab}
          fullWidth
          ariaLabel="Вкладки кабинета ДЕНТА Копайлот"
          className="copilot-tabs-segmented"
        />
        {onInteractionModeChange && (
          <div className="flex items-center justify-between gap-2 text-xs">
            <div data-testid="denta-interaction-mode-toggle" className="shrink-0">
              <DenteSegmented
                options={modeOptions}
                value={interactionMode}
                onChange={onInteractionModeChange}
                ariaLabel="Режим работы ассистента"
              />
            </div>
            <div
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-[11px] font-medium text-[var(--ink-muted)] whitespace-nowrap shrink-0"
              data-testid="denta-runtime-env-badge"
            >
              {envBadge.icon}
              <span>{envBadge.label}</span>
            </div>
          </div>
        )}
      </div>
    </>
  );
};
