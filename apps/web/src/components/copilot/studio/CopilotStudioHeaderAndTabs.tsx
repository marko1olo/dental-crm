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
  FoldVertical,
  History,
  MessageSquare,
  Minimize2,
  Sliders,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { CopilotContextTelemetryBar } from "../telemetry/CopilotContextTelemetryBar";
import type { CopilotStudioTab, StudioContextSnapshot } from "./copilotStudioHelpers";
import {
  useCopilotStore,
  type CopilotInteractionMode,
  type CopilotRuntimeEnvironment,
} from "../../../store/copilotStore";
import { DenteButton, DenteSegmented, type DenteSegmentedOption } from "../../ui/index.js";

export interface CopilotStudioHeaderAndTabsProps {
  ctxSnapshot: StudioContextSnapshot;
  activeTab: CopilotStudioTab;
  setActiveTab: (tab: CopilotStudioTab) => void;
  hideNavigationTabs?: boolean | undefined;
  interactionMode?: CopilotInteractionMode | undefined;
  onInteractionModeChange?: ((mode: CopilotInteractionMode) => void) | undefined;
  runtimeMode?: CopilotRuntimeEnvironment | undefined;
  messageCount?: number | undefined;
  isStreaming?: boolean | undefined;
  onCompactContext?: (() => void) | undefined;
  ttsAutoSpeak?: boolean | undefined;
  onToggleTtsAutoSpeak?: (() => void) | undefined;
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
  { id: "memory", full: "Заметки и правила", short: "Заметки" },
];

function renderTabIcon(tabId: CopilotStudioTab) {
  if (tabId === "actions") return <Activity size={13} className="shrink-0" />;
  if (tabId === "memory") return <Brain size={13} className="shrink-0" />;
  return <BookOpen size={13} className="shrink-0" />;
}

function formatShortPatientName(rawName: string | null | undefined): string {
  const cleaned = (rawName ?? "").trim();
  if (!cleaned) return "Пациент не выбран";
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const surname = parts[0] ?? cleaned;
    const firstInitial = parts[1]?.[0] ? ` ${parts[1][0]}.` : "";
    const patronymicInitial = parts[2]?.[0] ? ` ${parts[2][0]}.` : "";
    return `${surname}${firstInitial}${patronymicInitial}`;
  }
  return cleaned;
}

export const CopilotStudioHeaderAndTabs: React.FC<CopilotStudioHeaderAndTabsProps> = ({
  ctxSnapshot,
  activeTab,
  setActiveTab,
  hideNavigationTabs = false,
  interactionMode = "agent",
  onInteractionModeChange,
  runtimeMode: _runtimeMode = "web_browser",
  messageCount = 0,
  isStreaming = false,
  onCompactContext,
  ttsAutoSpeak = false,
  onToggleTtsAutoSpeak,
  onOpenHistory,
  onOpenSettings,
  onCollapseToHud,
  onClose,
}) => {
  const storeTelemetry = useCopilotStore((s) => s.telemetry);
  const storeActiveThreadId = useCopilotStore((s) => s.activeThreadId);
  const storeThreads = useCopilotStore((s) => s.threads);
  const isSsr = typeof window === "undefined";
  const ssrState = isSsr ? useCopilotStore.getState() : null;
  const telemetry = ssrState ? ssrState.telemetry : storeTelemetry;
  const activeThreadId = ssrState ? ssrState.activeThreadId : storeActiveThreadId;
  const threads = ssrState ? ssrState.threads : storeThreads;
  const activeThread = threads.find((t) => t.id === activeThreadId);
  const taintedLabels = activeThread?.taintedLabels ?? [];
  const isTainted = taintedLabels.length > 0;
  const isGatewayOffline =
    telemetry.gatewayStatus === "offline" ||
    telemetry.gatewayStatus === "error" ||
    telemetry.gatewayStatus === "unavailable";
  const statusDotClass = isTainted || isGatewayOffline
    ? "bg-[var(--warn)]"
    : "bg-[var(--success)]";
  const statusLabel = isTainted
    ? "Ограниченный режим"
    : isGatewayOffline
      ? "Нет связи"
      : isStreaming
        ? "Отвечаю"
        : "Готов";
  const statusTitle = isTainted
    ? "В диалоге есть внешние данные — важные действия потребуют ручного подтверждения"
    : isGatewayOffline
      ? "Нет связи с сервером ассистента"
      : "Ассистент готов к работе";
  const mobileMaxTokens =
    (typeof telemetry.workingContextBudgetTokens === "number" && telemetry.workingContextBudgetTokens > 0
      ? telemetry.workingContextBudgetTokens
      : telemetry.maxTokens) || 128000;
  const mobileFillPct =
    typeof telemetry.contextFillPct === "number" && Number.isFinite(telemetry.contextFillPct)
      ? Math.min(100, Math.max(0, Math.round(telemetry.contextFillPct)))
      : Math.min(100, Math.max(0, Math.round(((telemetry.activeTokens || 0) / mobileMaxTokens) * 100)));
  const mobileCachedTokens =
    typeof telemetry.cachedTokens === "number" && telemetry.cachedTokens > 0 ? telemetry.cachedTokens : 0;
  const mobileCacheDenom =
    typeof telemetry.promptTokens === "number" && telemetry.promptTokens > 0
      ? telemetry.promptTokens
      : telemetry.activeTokens || 0;
  const mobileCachedPct =
    mobileCachedTokens > 0 && mobileCacheDenom > 0
      ? Math.min(100, Math.round((mobileCachedTokens / mobileCacheDenom) * 100))
      : 0;
  const canShowMobileCompactBtn =
    Boolean(onCompactContext) && (mobileFillPct >= 50 || messageCount >= 4);
  const tabOptions: DenteSegmentedOption<CopilotStudioTab>[] = TAB_ITEMS.map((tab) => ({
    value: tab.id,
    label: tab.short,
    title: tab.full,
    icon: renderTabIcon(tab.id),
  }));
  const modeOptions: DenteSegmentedOption<CopilotInteractionMode>[] = [
    { value: "agent", label: "Агент", icon: <Bot size={12} className="shrink-0" /> },
    { value: "chat", label: "Чат", icon: <MessageSquare size={12} className="shrink-0" /> },
  ];

  const mobilePatientShortName = formatShortPatientName(ctxSnapshot.patientName);
  const mobilePatientSubtitle = [
    mobilePatientShortName,
    ctxSnapshot.activeTooth ? `Зуб ${ctxSnapshot.activeTooth}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const mobilePatientFullTitle = [
    ctxSnapshot.patientName || "Пациент не выбран",
    ctxSnapshot.activeTooth ? `Зуб ${ctxSnapshot.activeTooth}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <div className="copilot-studio-drag-handle-wrap md:hidden flex justify-center pt-2.5 pb-1 shrink-0">
        <div className="copilot-studio-drag-handle w-9 h-1.5 touch-none rounded-full bg-[var(--line)]" />
      </div>

      <div
        role="region"
        aria-label="Заголовок кабинета ассистента"
        className={[
          "copilot-studio-header px-2.5 sm:px-5 py-1 sm:py-2.5 border-b border-[var(--line)]",
          "flex items-center justify-between gap-1.5 sm:gap-2 shrink-0",
        ].join(" ")}
      >
        <div className="copilot-studio-brand flex items-center gap-2 min-w-0 flex-1">
          <div
            className={[
              "copilot-studio-icon-badge w-8 h-8 rounded-lg bg-[var(--primary-soft)]",
              "border border-[var(--primary)]/25 flex items-center justify-center",
              "text-[var(--primary-text)] shrink-0 max-md:hidden",
            ].join(" ")}
          >
            <Sparkles size={16} />
          </div>
          <div className="copilot-studio-title-box min-w-0 flex-1">
            <div className="copilot-studio-title-row flex items-center gap-1.5 min-w-0">
              <h2 className="copilot-studio-heading text-sm font-bold tracking-tight text-[var(--ink)] whitespace-nowrap">
                Ассистент DENTE
              </h2>
              <span
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--muted)] shrink-0"
                data-testid="copilot-status-badge"
                data-status={isTainted ? "tainted" : isGatewayOffline ? "offline" : isStreaming ? "streaming" : "ready"}
                title={statusTitle}
              >
                <span className={`copilot-pulse-dot w-2 h-2 rounded-full ${statusDotClass} shrink-0`} aria-hidden="true" />
                <span className="hidden sm:inline">{statusLabel}</span>
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {!hideNavigationTabs && canShowMobileCompactBtn && (
            <DenteButton
              type="button"
              variant="secondary"
              size="md"
              onClick={() => {
                if (!isStreaming) onCompactContext?.();
              }}
              aria-busy={isStreaming || undefined}
              data-testid="copilot-mobile-compact-context-btn"
              className="md:hidden min-h-[44px] min-w-[44px] px-0 shrink-0"
              title="Сжать контекст диалога"
              aria-label="Сжать контекст"
              leftIcon={<FoldVertical size={15} className="shrink-0" aria-hidden="true" />}
            />
          )}
          {onToggleTtsAutoSpeak && (
            <DenteButton
              type="button"
              variant="secondary"
              size="md"
              onClick={onToggleTtsAutoSpeak}
              aria-pressed={ttsAutoSpeak}
              data-testid="copilot-tts-auto-toggle"
              className={[
                "hidden md:inline-flex shrink-0",
                ttsAutoSpeak
                  ? "border-[var(--primary)]/40 bg-[var(--primary-soft)] text-[var(--primary-text)]"
                  : "",
              ]
                .filter(Boolean)
                .join(" ")}
              title={ttsAutoSpeak ? "Озвучка ответов включена" : "Озвучивать ответы"}
              aria-label={ttsAutoSpeak ? "Отключить озвучку ответов" : "Озвучивать ответы"}
              leftIcon={
                ttsAutoSpeak ? (
                  <Volume2 size={15} className="shrink-0" aria-hidden="true" />
                ) : (
                  <VolumeX size={15} className="shrink-0" aria-hidden="true" />
                )
              }
            />
          )}
          <DenteButton
            type="button"
            variant="secondary"
            size="md"
            onClick={onOpenHistory}
            data-testid="copilot-history-trigger"
            className="md:hidden min-h-[44px] min-w-[44px] w-11 h-11 shrink-0"
            title="История диалогов"
            aria-label="История диалогов"
            leftIcon={<History size={16} className="shrink-0" />}
          />
          <DenteButton
            type="button"
            variant="secondary"
            size="md"
            onClick={onOpenHistory}
            data-testid="copilot-history-trigger-desktop"
            className="hidden md:inline-flex shrink-0"
            title="История диалогов"
            aria-label="История диалогов"
            leftIcon={<History size={15} className="shrink-0" />}
          >
            <span className="text-xs">История</span>
          </DenteButton>
          <DenteButton
            type="button"
            variant="secondary"
            size="md"
            onClick={onOpenSettings}
            data-testid="copilot-settings-trigger"
            className="max-md:min-h-[44px] max-md:min-w-[44px] max-md:w-11 max-md:px-0 shrink-0"
            title="Настройки ассистента"
            aria-label="Настройки ассистента"
            leftIcon={<Sliders size={15} className="shrink-0" />}
          />
          <DenteButton
            type="button"
            variant="secondary"
            size="md"
            onClick={onCollapseToHud}
            data-testid="copilot-collapse-to-hud-trigger"
            className="copilot-studio-collapse-btn"
            title="Свернуть в панель у кресла"
            aria-label="Свернуть в панель у кресла"
            leftIcon={<Minimize2 size={15} className="shrink-0" />}
          />
					<span className="copilot-studio-header-divider hidden md:block h-5 w-px bg-[var(--line)] mx-0.5 shrink-0" aria-hidden="true" />
          <DenteButton
            type="button"
            variant="secondary"
            size="md"
            onClick={onClose}
            data-testid="copilot-studio-close-btn"
            className="copilot-close-btn max-md:min-h-[44px] max-md:min-w-[44px] max-md:w-11 max-md:px-0 shrink-0"
            title="Закрыть кабинет ассистента"
            aria-label="Закрыть кабинет ассистента"
            leftIcon={<X size={16} className="shrink-0" />}
          />
        </div>
      </div>

      {!hideNavigationTabs && (
        <>
          <div
            className="md:hidden px-2.5 py-1.5 border-b border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2 shrink-0"
            data-testid="copilot-mobile-patient-context"
            title={mobilePatientFullTitle}
          >
            <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
              {ctxSnapshot.activeViewLabel ? (
                <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] shrink-0 whitespace-nowrap">
                  {ctxSnapshot.activeViewLabel}
                </span>
              ) : null}
              <span className="text-xs text-[var(--muted)] font-medium truncate min-w-0 flex-1">
                {mobilePatientSubtitle}
              </span>
              {mobileFillPct > 0 ? (
                <span className="font-mono tabular-nums text-[10px] px-1 rounded bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] shrink-0">
                  {`${mobileFillPct}%`}
                </span>
              ) : null}
              {mobileCachedPct > 0 ? (
                <span className="font-mono tabular-nums text-[10px] px-1 rounded bg-[var(--success-soft)] text-[var(--success)] shrink-0">
                  {`${mobileCachedPct}%`}
                </span>
              ) : null}
            </div>
            {onInteractionModeChange ? (
              <div data-testid="copilot-mobile-mode-toggle" className="shrink-0">
                <DenteSegmented
                  size="sm"
                  ariaLabel="Режим работы ассистента"
                  className="copilot-mode-segmented"
                  options={[
                    { value: "agent", label: "Агент" },
                    { value: "chat", label: "Чат" },
                  ]}
                  value={interactionMode}
                  onChange={onInteractionModeChange}
                />
              </div>
            ) : null}
          </div>

          <CopilotContextTelemetryBar
            patientName={ctxSnapshot.patientName}
            patientId={ctxSnapshot.patientId}
            activeTooth={ctxSnapshot.activeTooth}
            activeDoctor={ctxSnapshot.activeDoctor}
            activeView={ctxSnapshot.activeViewLabel}
            allergies={ctxSnapshot.allergies ?? null}
            messageCount={messageCount}
            isStreaming={isStreaming}
            onCompactContext={onCompactContext}
            compact
            className="hidden md:flex"
            rightSlot={
              onInteractionModeChange ? (
                <div
                  data-testid="denta-interaction-mode-toggle"
                  role="group"
                  aria-label="Режим работы ассистента"
                  className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] p-0.5"
                >
                  {modeOptions.map((opt) => {
                    const isSelected = interactionMode === opt.value;
                    return (
                      <DenteButton
                        key={opt.value}
                        type="button"
                        variant={isSelected ? "secondary" : "ghost"}
                        size="sm"
                        aria-pressed={isSelected}
                        onClick={() => onInteractionModeChange(opt.value)}
                        leftIcon={opt.icon}
                        className={[
                          "h-7 min-h-0 px-2 text-xs font-medium rounded-md",
                          isSelected
                            ? "border-[var(--primary)]/35 bg-[var(--teal-soft)] text-[var(--primary-text)] font-semibold"
                            : "border-transparent text-[var(--muted)]",
                        ].join(" ")}
                      >
                        <span>{opt.label}</span>
                      </DenteButton>
                    );
                  })}
                </div>
              ) : undefined
            }
          />

          <div className="copilot-tabs-segmented-wrapper px-2.5 sm:px-4 py-1 sm:py-2 border-b border-[var(--line)] bg-[var(--paper)] shrink-0">
            <DenteSegmented
              options={tabOptions}
              value={activeTab}
              onChange={setActiveTab}
              fullWidth
              ariaLabel="Вкладки кабинета ассистента DENTE"
              className="copilot-tabs-segmented p-1 bg-[var(--surface-l2,var(--paper-soft))] rounded-xl border border-[var(--line)]"
            />
          </div>
        </>
      )}
    </>
  );
};
