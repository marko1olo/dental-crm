import React, { useCallback, useEffect, useState } from "react";
import { Calendar, Activity, Receipt, BookOpen, KeyRound, SlidersHorizontal, Monitor, Camera, Clipboard, FolderSearch, Cpu, ChevronDown, ChevronUp, FileText, RefreshCw, Wrench } from "lucide-react";
import { type AiUndoLedgerItemSummary } from "@dental/shared";
import { CRM_FASTIFY_TOOLS_REGISTRY } from "./copilotCatalogData";
import { showToast } from "../GlobalToast";
import { ActiveDiffCard } from "./cards/ActiveDiffCard";
import { CopilotToolLogsView } from "./cards/CopilotToolLogsView";
import type { SecretInputPromptPayload } from "./SecretInputSheet";
import { UndoBatchHistoryCard } from "./UndoBatchHistoryCard";
import type { ToolExecutionLog, ActiveDiff, CopilotUndoBatchRecord } from "../../store/copilotStore";
import { DenteButton } from "../ui/index.js";
import { hasClinicalAuthToken } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { isPlainRecord } from "../../utils/typeGuards";
import { resolveToolHumanLabel } from "./copilotToolHumanLabels";
import { fetchAgentToolsApi, type AgentToolsResponse } from "./client/v2v5AiBrainApi";
import { offloadAgentResearch } from "./client/c1c4ConfiguratorApi";

function formatEnvironmentLabelRu(mode: string): string {
  if (mode === "desktop_native") return "Компьютер клиники";
  if (mode === "android_capacitor" || mode === "chairside_tablet" || mode === "mobile_tablet") {
    return "Планшет или смартфон";
  }
  return "Браузер";
}

function extractReadableToolTitle(rawTool: unknown, index: number): string {
  if (isPlainRecord(rawTool)) {
    const rawName =
      typeof rawTool.name === "string"
        ? rawTool.name
        : isPlainRecord(rawTool.function) && typeof rawTool.function.name === "string"
          ? rawTool.function.name
          : "";
    if (rawName) {
      const label = resolveToolHumanLabel(rawName);
      if (label.doneRu && label.doneRu !== rawName) {
        return label.doneRu;
      }
      return rawName.replaceAll("_", " ");
    }
  }
  return `Действие ${index + 1}`;
}

export interface CopilotStudioActionsTabProps {
  activeTooth?: number | null | undefined;
  patientId?: string | null | undefined;
  runtimeMode: string;
  toolExecutionLogs: ToolExecutionLog[];
  activeDiff: ActiveDiff | null;
  setActiveDiff: (diff: ActiveDiff | null) => void;
  applyActiveDiff: () => void;
  rejectActiveDiff: () => void;
  executeApiTool: (toolKey: string, payload: Record<string, unknown>) => Promise<void>;
  onOpenConfiguratorPrompt?: ((prompt: string) => void) | undefined;
  onOpenSecretPrompt?: ((prompt: SecretInputPromptPayload) => void) | undefined;
  undoBatches?: readonly CopilotUndoBatchRecord[] | undefined;
  initialUndoItemsByBatch?: Readonly<Record<string, readonly AiUndoLedgerItemSummary[]>> | undefined;
}

export const CopilotStudioActionsTab: React.FC<CopilotStudioActionsTabProps> = ({
  activeTooth,
  patientId,
  runtimeMode,
  toolExecutionLogs,
  activeDiff,
  setActiveDiff,
  applyActiveDiff,
  rejectActiveDiff,
  executeApiTool,
  onOpenConfiguratorPrompt,
  onOpenSecretPrompt,
  undoBatches = [],
  initialUndoItemsByBatch,
}) => {
  const [actionsSubTab, setActionsSubTab] = useState<"quick" | "logs">("quick");
  const [toolsSummary, setToolsSummary] = useState<AgentToolsResponse | null>(null);
  const [toolsLoading, setToolsLoading] = useState(false);
  const [toolsError, setToolsError] = useState<string | null>(null);
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [compactSummaryText, setCompactSummaryText] = useState<string | null>(null);
  const [compactLoading, setCompactLoading] = useState(false);
  const [compactError, setCompactError] = useState<string | null>(null);
  const latestUndoBatch = undoBatches[0];

  const loadEnvironmentTools = useCallback(async (signal?: AbortSignal) => {
    if (!hasClinicalAuthToken()) {
      setToolsError("Войдите в учётную запись сотрудника, чтобы загрузить список возможностей.");
      return;
    }
    setToolsLoading(true);
    setToolsError(null);
    try {
      const result = await fetchAgentToolsApi(signal ? { signal } : undefined);
      setToolsSummary(result);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") return;
      clientLogger.warn("[CopilotStudioActionsTab] fetchAgentToolsApi failed:", err);
      setToolsError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось загрузить возможности ассистента для этой среды.",
      );
    } finally {
      setToolsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (actionsSubTab !== "logs" || toolsSummary !== null || !hasClinicalAuthToken()) return;
    const controller = new AbortController();
    void loadEnvironmentTools(controller.signal);
    return () => {
      controller.abort();
    };
  }, [actionsSubTab, toolsSummary, loadEnvironmentTools]);

  const handleCompactContextSummary = useCallback(async () => {
    if (!hasClinicalAuthToken()) {
      setCompactError("Войдите в учётную запись сотрудника, чтобы собрать сводку.");
      return;
    }
    setCompactLoading(true);
    setCompactError(null);
    try {
      const logLines = toolExecutionLogs
        .slice(0, 12)
        .map((log) => `${resolveToolHumanLabel(log.toolName).doneRu}: ${log.resultSummary || log.status}`);
      const contextLines = [
        `Среда работы: ${formatEnvironmentLabelRu(runtimeMode)}`,
        ...(activeTooth ? [`Активный зуб: ${activeTooth}`] : []),
        ...(activeDiff ? [`Открытое изменение: ${activeDiff.title}`] : []),
        ...(logLines.length > 0 ? ["Последние шаги:", ...logLines] : ["Выполненных шагов в журнале пока нет."]),
      ];
      const res = await offloadAgentResearch({
        topic: "Сводка контекста приёма",
        rawContext: contextLines.join("\n"),
        maxSummaryTokens: 320,
      });
      setCompactSummaryText(res.summaryText.trim() || "Краткая сводка готова, новых изменений не найдено.");
    } catch (err: unknown) {
      clientLogger.warn("[CopilotStudioActionsTab] offloadAgentResearch failed:", err);
      setCompactError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось сжать сводку контекста. Попробуйте повторить через пару секунд.",
      );
    } finally {
      setCompactLoading(false);
    }
  }, [toolExecutionLogs, runtimeMode, activeTooth, activeDiff]);

  return (
    <div className="copilot-actions-grid flex-1 overflow-y-auto p-5 space-y-3.5">
      {/* Apple HIG Segmented Control: Быстрые действия vs Логи инструментов */}
      <div className="flex items-center p-1 rounded-xl bg-[var(--paper-soft,#f4f7f6)] border border-[var(--line)] gap-1 shrink-0">
        {(["quick", "logs"] as const).map((tab) => (
          <DenteButton
            key={tab}
            type="button"
            variant={actionsSubTab === tab ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setActionsSubTab(tab)}
            data-testid={`copilot-actions-subtab-${tab}`}
            className={`flex-1 ${
              actionsSubTab === tab
                ? "text-[var(--primary-text)] font-bold"
                : "text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
          >
            <span>{tab === "quick" ? "Быстрые действия" : "Журнал и изменения"}</span>
            {tab === "logs" && toolExecutionLogs.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-xs bg-[var(--primary-soft)] text-[var(--primary-text)] font-bold">
                {toolExecutionLogs.length}
              </span>
            )}
          </DenteButton>
        ))}
      </div>
      {activeDiff && <ActiveDiffCard diff={activeDiff} onApply={applyActiveDiff} onReject={rejectActiveDiff} />}

      {actionsSubTab === "quick" ? (
        <>
          <p className="text-xs text-[var(--muted)] leading-normal m-0">Готовые действия для текущего приёма:</p>
          {[
            {
              title: "Запись на следующий визит",
              badge: "Расписание",
              desc: "Запись на следующий этап терапии через 7 дней.",
              btn: "Забронировать окно приёма",
              icon: <Calendar size={16} className="text-[var(--primary-text)]" />,
              fn: () => {
                const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
                nextWeek.setHours(10, 0, 0, 0);
                void executeApiTool(CRM_FASTIFY_TOOLS_REGISTRY.createAppointmentSlot, {
                  patientId: patientId || undefined,
                  startTime: nextWeek.toISOString(),
                  durationMinutes: 30,
                  serviceTitle: "Терапевтический приём",
                  notes: activeTooth ? `Лечение зуба ${activeTooth}` : undefined,
                });
              },
            },
            {
              title: "Зубная формула FDI",
              badge: "Одонтограмма",
              desc: activeTooth ? `Фиксация кариеса дентина и пломбирования зуба ${activeTooth}.` : "Выберите зуб на одонтограмме для быстрой фиксации кариеса дентина.",
              btn: activeTooth ? `Обновить статус зуба ${activeTooth}` : "Выберите зуб на формуле",
              icon: <Activity size={16} className="text-[var(--primary-text)]" />,
              fn: () => {
                if (!activeTooth) {
                  showToast("Выберите зуб на одонтограмме", "info");
                  return;
                }
                void executeApiTool(CRM_FASTIFY_TOOLS_REGISTRY.updateToothStatus, {
                  patientId: patientId || undefined,
                  toothNumber: activeTooth,
                  state: "caries",
                  notes: "K02.1 Кариес дентина",
                });
              },
            },
            {
              title: "Выставление счёта",
              badge: "Касса и чеки",
              desc: "Подготовить черновик счёта по прайс-листу клиники для текущего приёма.",
              btn: "Подобрать счёт по прайсу",
              icon: <Receipt size={16} className="text-[var(--primary-text)]" />,
              fn: () => {
                if (onOpenConfiguratorPrompt) {
                  onOpenConfiguratorPrompt(
                    activeTooth
                      ? `Подбери услуги из прайс-листа клиники для зуба ${activeTooth} и создай черновик счёта`
                      : "Подбери услуги из прайс-листа клиники для текущего приёма и создай черновик счёта",
                  );
                  return;
                }
                void executeApiTool(CRM_FASTIFY_TOOLS_REGISTRY.createInvoiceDraft, {
                  patientId: patientId || undefined,
                  items: [],
                  discountKopecks: 0,
                  toothCode: activeTooth ? String(activeTooth) : undefined,
                  useClinicPriceList: true,
                });
              },
            },
            {
              title: "Протокол осмотра в карту",
              badge: "Медкарта",
              desc: "Формирование дневника приёма с жалобами, осмотром и лечением.",
              btn: activeTooth ? `Сформировать дневник приёма (Зуб ${activeTooth})` : "Сформировать дневник приёма",
              icon: <BookOpen size={16} className="text-[var(--primary-text)]" />,
              fn: () => void executeApiTool(CRM_FASTIFY_TOOLS_REGISTRY.generateSoapDiary, {
                toothNumber: activeTooth || undefined,
                diagnosisMkb: "K02.1",
                complaints: activeTooth ? `Жалобы на кратковременные боли от холодного и сладкого в зубе ${activeTooth}` : "Жалобы на кратковременные боли от холодного и сладкого",
                patientId: patientId || undefined,
              }),
            },
            ...(runtimeMode === "desktop_native" ? [
              {
                title: "Окна Windows",
                badge: "Рабочая станция",
                desc: "Показывает открытые программы, чтобы быстро переключиться на нужный просмотрщик.",
                btn: "Показать открытые окна",
                icon: <Monitor size={16} className="text-[var(--primary-text)]" />,
                fn: () => void executeApiTool("desktop_windows", { action: "list" }),
              },
              {
                title: "Снимок экрана",
                badge: "Рабочая станция",
                desc: activeTooth ? `Снимает экран визиографа для разбора снимка зуба ${activeTooth}.` : "Снимает активный экран, чтобы ассистент видел открытый снимок.",
                btn: "Сделать снимок экрана",
                icon: <Camera size={16} className="text-[var(--primary-text)]" />,
                fn: () => void executeApiTool("capture_workstation_screen", { diagnosticReason: activeTooth ? `Снимок экрана визиографа для зуба ${activeTooth}` : "Снимок экрана рабочей станции", targetScreenIndex: 0 }),
              },
              {
                title: "Буфер обмена",
                badge: "Рабочая станция",
                desc: "Читает скопированный текст, чтобы перенести его в карту или смету.",
                btn: "Прочитать буфер обмена",
                icon: <Clipboard size={16} className="text-[var(--primary-text)]" />,
                fn: () => void executeApiTool("desktop_clipboard", { action: "read_text" }),
              },
              {
                title: "Поиск файлов",
                badge: "Локальный диск",
                desc: "Ищет свежие снимки и выгрузки в папках клиники на этом компьютере.",
                btn: "Найти снимки на диске",
                icon: <FolderSearch size={16} className="text-[var(--primary-text)]" />,
                fn: () => void executeApiTool("search_workstation_files", { query: "dicom", category: "xray_study" }),
              },
              {
                title: "Состояние ПК",
                badge: "Диагностика",
                desc: "Проверяет память, свободное место на диске, принтеры и подключённые порты.",
                btn: "Проверить состояние ПК",
                icon: <Cpu size={16} className="text-[var(--primary-text)]" />,
                fn: () => void executeApiTool("desktop_system_status", { includePeripherals: true }),
              },
            ] : []),
            ...(onOpenConfiguratorPrompt
              ? [
                  {
                    title: "Настроить правило клиники",
                    badge: "Конфигуратор",
                    desc: "Подготовить изменение правил, акций или графика с наглядным сравнением и откатом.",
                    btn: "Настроить правило в диалоге",
                    icon: <SlidersHorizontal size={16} className="text-[var(--primary-text)]" />,
                    fn: () =>
                      onOpenConfiguratorPrompt(
                        "Настрой автоматическую скидку 10% ко Дню Рождения пациента с предпросмотром изменений",
                      ),
                  },
                ]
              : []),
            ...(onOpenSecretPrompt
              ? [
                  {
                    title: "Ключ внешней интеграции",
                    badge: "Защита",
                    desc: "Безопасно сохранить токен или пароль интеграции напрямую в сейф без переписки.",
                    btn: "Ввести секретный ключ",
                    icon: <KeyRound size={16} className="text-[var(--primary-text)]" />,
                    fn: () =>
                      onOpenSecretPrompt({
                        secretKey: "integrations.telegram.bot_token",
                        providerGroup: "messengers",
                        labelRu: "Секретный ключ интеграции",
                        messageRu:
                          "Значение записывается напрямую в зашифрованное хранилище клиники и не передаётся в переписку.",
                      }),
                  },
                ]
              : []),
          ].map((item, idx) => (
            <div key={idx} className="copilot-action-item-card p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft,#f4f7f6)] space-y-2">
              <div className="copilot-action-item-header flex items-center justify-between">
                <div className="flex items-center gap-2">{item.icon}<span className="text-xs font-bold text-[var(--ink)]">{item.title}</span></div>
                <span className="text-xs px-2 py-0.5 rounded bg-[var(--paper)] text-[var(--muted)] border border-[var(--line)]">{item.badge}</span>
              </div>
              <p className="text-xs text-[var(--muted)] m-0">{item.desc}</p>
              <DenteButton
                type="button"
                variant="secondary"
                size="md"
                fullWidth
                onClick={item.fn}
                className="copilot-action-item-btn"
              >
                {item.btn}
              </DenteButton>
            </div>
          ))}
        </>
      ) : (
        <div className="space-y-3">
          {latestUndoBatch && (
            <UndoBatchHistoryCard
              undoBatchId={latestUndoBatch.undoBatchId}
              initialItems={initialUndoItemsByBatch?.[latestUndoBatch.undoBatchId]}
            />
          )}

          {/* Компактная сводка доступных действий среды + сжатие контекста */}
          <div
            className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft,#f4f7f6)] p-3.5 space-y-2.5"
            data-testid="copilot-environment-tools-card"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Wrench className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--ink)]">
                    Возможности ассистента
                  </div>
                  <div className="text-xs text-[var(--muted)]">
                    {toolsSummary
                      ? `${formatEnvironmentLabelRu(toolsSummary.runtimeMode)} · доступно действий: ${toolsSummary.count}`
                      : `Среда: ${formatEnvironmentLabelRu(runtimeMode)}`}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <DenteButton
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="max-md:min-h-[44px]"
                  loading={compactLoading}
                  onClick={() => void handleCompactContextSummary()}
                  data-testid="copilot-compact-summary-btn"
                  leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                >
                  <span>Сжать сводку контекста</span>
                </DenteButton>
                <DenteButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="max-md:min-h-[44px]"
                  loading={toolsLoading}
                  onClick={() => {
                    if (toolsSummary) {
                      setToolsExpanded((prev) => !prev);
                    } else {
                      setToolsExpanded(true);
                      void loadEnvironmentTools();
                    }
                  }}
                  data-testid="copilot-toggle-tools-btn"
                  leftIcon={
                    toolsExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )
                  }
                >
                  <span>{toolsExpanded ? "Скрыть список" : "Показать список"}</span>
                </DenteButton>
              </div>
            </div>

            {toolsError ? (
              <div
                role="alert"
                className="rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] p-2.5 text-xs text-[var(--danger)] flex flex-wrap items-center justify-between gap-2"
              >
                <span>{toolsError}</span>
                <DenteButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="max-md:min-h-[44px]"
                  onClick={() => void loadEnvironmentTools()}
                  leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                >
                  <span>Повторить</span>
                </DenteButton>
              </div>
            ) : null}

            {toolsExpanded && toolsSummary ? (
              <div className="pt-1 border-t border-[var(--line)] space-y-1.5">
                {toolsSummary.tools.length === 0 ? (
                  <p className="text-xs text-[var(--muted)] m-0">
                    Для текущей роли активные действия не подключены.
                  </p>
                ) : (
                  <ul className="m-0 pl-4 space-y-1 max-h-40 overflow-y-auto text-xs text-[var(--ink)]">
                    {toolsSummary.tools.slice(0, 30).map((tool, idx) => (
                      <li key={idx}>{extractReadableToolTitle(tool, idx)}</li>
                    ))}
                  </ul>
                )}
                <div className="flex justify-end">
                  <DenteButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="max-md:min-h-[44px]"
                    loading={toolsLoading}
                    onClick={() => void loadEnvironmentTools()}
                    leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                  >
                    <span>Обновить список</span>
                  </DenteButton>
                </div>
              </div>
            ) : null}

            {compactError ? (
              <div
                role="alert"
                className="rounded-lg border border-[var(--danger)]/35 bg-[var(--danger-soft)] p-2.5 text-xs text-[var(--danger)] flex flex-wrap items-center justify-between gap-2"
              >
                <span>{compactError}</span>
                <DenteButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="max-md:min-h-[44px]"
                  onClick={() => void handleCompactContextSummary()}
                >
                  <span>Повторить</span>
                </DenteButton>
              </div>
            ) : null}

            {compactSummaryText ? (
              <div
                className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2.5 space-y-1.5"
                data-testid="copilot-compact-summary-result"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--ink)]">
                    Краткая сводка контекста
                  </span>
                  <DenteButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="max-md:min-h-[44px]"
                    onClick={() => setCompactSummaryText(null)}
                  >
                    <span>Скрыть</span>
                  </DenteButton>
                </div>
                <p className="text-xs text-[var(--ink)] whitespace-pre-wrap m-0 leading-relaxed">
                  {compactSummaryText}
                </p>
              </div>
            ) : null}
          </div>

          <CopilotToolLogsView
            logs={toolExecutionLogs}
            onViewDiff={(log) => {
              const a = log.args || {};
              const rawBefore = typeof a.beforeText === "string" ? a.beforeText : typeof a.target === "string" ? a.target : "";
              const rawAfter = typeof a.afterText === "string" ? a.afterText : typeof a.replacement === "string" ? a.replacement : (log.resultSummary || "");
              setActiveDiff({
                id: `diff-${log.id}`,
                title: `Изменения: ${resolveToolHumanLabel(log.toolName).doneRu}`,
                targetEntity: String(a.targetEntity || a.path || a.target || log.toolName),
                beforeText: rawBefore,
                afterText: rawAfter,
                mode: rawBefore.trim().length > 0 ? "replace" : "overwrite",
                applied: log.status === "success",
              });
            }}
          />
        </div>
      )}
    </div>
  );
};
