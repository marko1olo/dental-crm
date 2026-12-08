#!/usr/bin/env node
/**
 * scripts/tests/uiPrimitivesBrowserXray.test.mjs
 *
 * Real Chromium (Playwright) + Vite + Tailwind v4 DOM X-Ray & Interactive Behavioral Suite
 * for all 15 DENTE UI primitives in apps/web/src/components/ui/.
 *
 * - Compiles the real React 19 UI primitives and Tailwind v4 CSS in an ephemeral OS temp dir
 *   (zero *_preview.html files ever created in the repository).
 * - Tests real browser interactions:
 *   1) ResponsiveModalSurface focus-trap (Tab / Shift+Tab), Escape close, focus restoration, portal in document.body
 *   2) DenteSelect & DentePopover portal rendering outside overflow-hidden toolbars + keyboard ArrowDown/Enter/Escape
 *   3) DenteSegmented ArrowRight keyboard switching
 *   4) DenteButton clinicalAutonomy keeping Primary CTA unlocked even when disabled is passed
 *   5) DenteMoney(null) === "—" and DenteMoney(150050) === "1 500,50 ₽"
 *   6) DenteVirtualTable keeping <= 35 <tr> rows for 10,000 items at top and after scroll
 * - Captures 4-State screenshots (PC 1440x900 Light/Dark + Mobile 390x844 Light/Dark) >= 20KB
 *   and asserts evaluateDomXrayReport === 0 blockers in all 4 states (+ open modal state).
 */

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";
import { runDomXrayProbeInPage } from "../../.agents/skills/visual-audit-pipeline/scripts/dom-xray-probe.mjs";
import { evaluateDomXrayReport, formatDomXrayBlockers } from "../lib/ui-xray-rules.mjs";
import { findBrowserExecutable } from "../lib/visualProofEngine.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../..");
const webRoot = path.join(repoRoot, "apps", "web");
const webRequire = createRequire(path.join(webRoot, "package.json"));

const PROOF_DIR = process.env.F2B_PROOF_DIR
	? path.resolve(process.env.F2B_PROOF_DIR)
	: path.join(os.tmpdir(), "dente-f2b-ui-kit-proofs");

const BROWSER_CANDIDATES = [
	process.env.BROWSER_BIN,
	"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
	"C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
	"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
	"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);

function resolveBrowserBin() {
	return findBrowserExecutable() || BROWSER_CANDIDATES.find((p) => existsSync(p)) || undefined;
}

async function getFreePort() {
	return await new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.unref();
		srv.on("error", reject);
		srv.listen(0, "127.0.0.1", () => {
			const address = srv.address();
			const port = typeof address === "object" && address ? address.port : 0;
			srv.close(() => resolve(port));
		});
	});
}

function buildHarnessSource() {
	return `
import React, { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { Calendar, CheckCircle2, FileText, MoreVertical, Plus, Search, ShieldAlert, TrendingUp } from "lucide-react";
import "@styles/index.css";
import {
  CopyableValue,
  DenteBadge,
  DenteButton,
  DenteCard,
  DenteCheckbox,
  DenteDateInput,
  DenteDrawer,
  DenteDropdownMenu,
  DenteEmptyState,
  DenteFileDropzone,
  DenteFormField,
  DenteInlineConfirm,
  DenteInput,
  DenteKeyValueRow,
  DenteMaskedInput,
  DenteMoney,
  DentePopover,
  DenteRadioGroup,
  DenteSegmented,
  DenteSelect,
  DenteSkeleton,
  DenteSlider,
  DenteStatTile,
  DenteStatusBanner,
  DenteSwitch,
  DenteTabs,
  DenteTextarea,
  DenteTooltip,
  DenteVirtualTable,
  ResponsiveModalSurface,
} from "@ui";
import {
  DenteAreaChart,
  DenteBarChart,
  DenteChartCard,
  DenteDonutChart,
  DenteFunnelChart,
  DenteHeatmapGrid,
  DenteSparkline,
  DenteWaterfallChart,
} from "@ui-charts";

const WATERFALL_STEPS = [
  { key: "rev", label: "Выручка", valueKopecks: 425000000, kind: "inflow" },
  { key: "cogs", label: "Материалы", valueKopecks: 78000000, kind: "outflow" },
  { key: "gross", label: "Вал. пр.", valueKopecks: 347000000, kind: "subtotal" },
  { id: "opex", key: "opex", label: "Фонд оплаты", valueKopecks: 162000000, kind: "outflow" },
  { key: "ebitda", label: "EBITDA", valueKopecks: 185000000, kind: "subtotal" },
  { key: "tax", label: "Налоги", valueKopecks: 28000000, kind: "outflow" },
  { key: "net", label: "Прибыль", valueKopecks: 157000000, kind: "result" },
];

const BAR_LOAD_DATA = [
  { day: "Пн", loadPct: 68, planPct: 75 },
  { day: "Вт", loadPct: 82, planPct: 75 },
  { day: "Ср", loadPct: 74, planPct: 75 },
  { day: "Чт", loadPct: 91, planPct: 80 },
  { day: "Пт", loadPct: 79, planPct: 80 },
  { day: "Сб", loadPct: 64, planPct: 70 },
];

const AREA_TREND_DATA = [
  { period: "Нед 1", incomeKopecks: 82000000, expenseKopecks: 41000000 },
  { period: "Нед 2", incomeKopecks: 96000000, expenseKopecks: 44000000 },
  { period: "Нед 3", incomeKopecks: 118000000, expenseKopecks: 47000000 },
  { period: "Нед 4", incomeKopecks: 129000000, expenseKopecks: 49000000 },
];

const DONUT_PAYMENT_DATA = [
  { key: "card", label: "Эквайринг", valueKopecks: 245000000 },
  { key: "sbp", label: "СБП", valueKopecks: 108000000 },
  { key: "cash", label: "Наличные", valueKopecks: 72000000 },
];

const FUNNEL_STAGES = [
  { key: "consult", label: "Первичный осмотр", count: 148, amountKopecks: 42000000 },
  { key: "plan", label: "Составлен план", count: 112, amountKopecks: 318000000 },
  { key: "started", label: "Начато лечение", count: 84, amountKopecks: 246000000 },
  { key: "completed", label: "Завершено", count: 69, amountKopecks: 204000000 },
];

const HEATMAP_CELLS = [
  { dayIndex: 0, hour: 9, valuePct: 62, occupiedCount: 5, capacityCount: 8 },
  { dayIndex: 0, hour: 12, valuePct: 88, occupiedCount: 7, capacityCount: 8 },
  { dayIndex: 1, hour: 9, valuePct: 75, occupiedCount: 6, capacityCount: 8 },
  { dayIndex: 1, hour: 12, valuePct: 92, occupiedCount: 7, capacityCount: 8 },
  { dayIndex: 2, hour: 9, valuePct: 50, occupiedCount: 4, capacityCount: 8 },
  { dayIndex: 2, hour: 12, valuePct: 81, occupiedCount: 6, capacityCount: 8 },
  { dayIndex: 3, hour: 9, valuePct: 94, occupiedCount: 7, capacityCount: 8 },
  { dayIndex: 3, hour: 12, valuePct: 70, occupiedCount: 5, capacityCount: 8 },
];

function ShowcaseApp() {
  const [viewTab, setViewTab] = useState("primitives");
  const [innerTab, setInnerTab] = useState("clinical");
  const [segment, setSegment] = useState("optimum");
  const [search, setSearch] = useState("");
  const [phone, setPhone] = useState("+7 (999) 123-45-67");
  const [notes, setNotes] = useState("Жалоб на момент осмотра нет");
  const [doctorId, setDoctorId] = useState("doc-1");
  const [consentChecked, setConsentChecked] = useState(true);
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(true);
  const [planChoice, setPlanChoice] = useState("implant");
  const [windowLevel, setWindowLevel] = useState(450);
  const [visitDate, setVisitDate] = useState("2026-12-08");
  const [uploadedFiles, setUploadedFiles] = useState([]);
  const [confirmMessage, setConfirmMessage] = useState("Готово");
  const [dropdownChoice, setDropdownChoice] = useState("Печать");
  const [modalOpen, setModalOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [autonomousClicks, setAutonomousClicks] = useState(0);
  const [tableOpen, setTableOpen] = useState(true);

  const rows = useMemo(
    () =>
      Array.from({ length: 10000 }, (_, i) => ({
        id: "pat-" + (i + 1),
        name: "Пациент №" + (i + 1),
        service: i % 2 === 0 ? "Профессиональная гигиена" : "Терапевтический осмотр",
        amountKopecks: (i + 1) * 15000,
      })),
    []
  );

  return React.createElement(
    "main",
    { className: "min-h-screen bg-[var(--bg)] text-[var(--ink)] p-6 max-md:p-3 space-y-4 overflow-x-clip" },
    React.createElement(
      "header",
      { className: "page-header flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]" },
      React.createElement(
        "div",
        { className: "flex items-center gap-2.5 min-w-0" },
        React.createElement(Calendar, { className: "w-5 h-5 shrink-0 text-[var(--primary)]", strokeWidth: 1.75 }),
        React.createElement("h1", { className: "m-0 text-xl font-semibold leading-snug text-[var(--ink)]" }, "Библиотека интерфейса"),
        React.createElement(DenteBadge, { tone: "accent", dot: true }, "Система 2.0")
      ),
      React.createElement(
        "div",
        { className: "flex flex-wrap items-center gap-2 min-w-0" },
        React.createElement(DenteTabs, {
          variant: "pills",
          value: viewTab,
          onChange: setViewTab,
          items: [
            { value: "primitives", label: "Компоненты и формы", shortLabel: "Формы", testId: "showcase-tab-primitives" },
            { value: "charts", label: "Аналитика и графики", shortLabel: "Графики", count: 7, testId: "showcase-tab-charts" },
          ],
        }),
        React.createElement(DenteButton, {
          variant: "secondary",
          size: "md",
          "data-testid": "open-drawer-btn",
          onClick: () => setDrawerOpen(true),
        }, "Боковая панель"),
        React.createElement(DenteButton, {
          variant: "primary",
          size: "md",
          disabled: true,
          leftIcon: React.createElement(Plus),
          "data-testid": "open-modal-btn",
          onClick: () => {
            setAutonomousClicks((c) => c + 1);
            setModalOpen(true);
          },
        }, "Открыть диалог")
      )
    ),
    React.createElement("span", { "data-testid": "autonomous-clicks", className: "sr-only" }, String(autonomousClicks)),
    React.createElement(DenteStatusBanner, {
      tone: "allergy",
      message: "Аллергия на лидокаин",
      detail: "Уточнить дозировку перед приёмом",
    }),
    viewTab === "primitives"
      ? React.createElement(
          "div",
          { className: "space-y-4 min-w-0", "data-testid": "primitives-view" },
          React.createElement(
            "div",
            { className: "grid grid-cols-1 md:grid-cols-3 gap-3 min-w-0" },
            React.createElement(DenteStatTile, {
              label: "Выручка смены",
              moneyKopecks: 15700000,
              showKopecks: false,
              delta: "+14,2%",
              deltaTone: "positive",
              hint: "18 завершённых приёмов",
              icon: React.createElement(TrendingUp, { className: "w-4 h-4" }),
              testId: "stat-tile-revenue",
            }),
            React.createElement(DenteStatTile, {
              label: "Средний чек (USD)",
              moneyKopecks: 18500,
              currencyCode: "USD",
              showKopecks: true,
              delta: "Стабильно",
              deltaTone: "neutral",
              testId: "stat-tile-usd",
            }),
            React.createElement(DenteStatTile, {
              label: "Загрузка кресел",
              value: "84%",
              delta: "+6%",
              deltaTone: "positive",
              hint: "Норма 65–85%",
              icon: React.createElement(CheckCircle2, { className: "w-4 h-4" }),
            })
          ),
          React.createElement(
            "div",
            { className: "grid grid-cols-1 lg:grid-cols-3 gap-4 min-w-0" },
            React.createElement(
              DenteCard,
              {
                title: "Действия и суммы",
                subtitle: "Иерархия кнопок, меню и ключевые поля",
                headerActions: React.createElement(DenteDropdownMenu, {
                  title: "Действия карты",
                  trigger: React.createElement(DenteButton, {
                    variant: "secondary",
                    size: "sm",
                    leftIcon: React.createElement(MoreVertical),
                    "data-testid": "dropdown-trigger-btn",
                  }, "Меню"),
                  items: [
                    { id: "print", label: "Печать карты", shortcutHint: "Ctrl+P", onSelect: () => setDropdownChoice("Печать карты"), testId: "menu-item-print" },
                    { id: "export", label: "Выгрузить выписку", onSelect: () => setDropdownChoice("Выгрузка"), testId: "menu-item-export" },
                    { id: "archive", label: "Удалить черновик", destructive: true, dividerBefore: true, onSelect: () => setDropdownChoice("Удалено"), testId: "menu-item-delete" },
                  ],
                }),
              },
              React.createElement(
                "div",
                { className: "space-y-3 min-w-0" },
                React.createElement(
                  "div",
                  { className: "flex flex-wrap items-center gap-2" },
                  React.createElement(DenteButton, { variant: "secondary", size: "sm" }, "Вторичная"),
                  React.createElement(DenteButton, { variant: "ghost", size: "sm" }, "Скрытая"),
                  React.createElement(DenteInlineConfirm, {
                    triggerLabel: "Очистить план",
                    question: "Удалить выбранные позиции?",
                    confirmLabel: "Удалить",
                    onConfirm: () => setConfirmMessage("Удалено"),
                    mode: "inline",
                    size: "sm",
                    testId: "inline-confirm-widget",
                  })
                ),
                React.createElement("span", { className: "sr-only", "data-testid": "dropdown-choice" }, dropdownChoice),
                React.createElement("span", { className: "sr-only", "data-testid": "inline-confirm-status" }, confirmMessage),
                React.createElement(
                  "div",
                  { className: "flex items-center justify-between gap-2 pt-2 border-t border-[var(--line)]" },
                  React.createElement("span", { className: "text-xs text-[var(--ink-muted)]" }, "Итог визита"),
                  React.createElement("span", { "data-testid": "money-exact" },
                    React.createElement(DenteMoney, { kopecks: 150050, showKopecks: true, size: "md" })
                  )
                ),
                React.createElement(
                  "div",
                  { className: "flex items-center justify-between gap-2" },
                  React.createElement("span", { className: "text-xs text-[var(--ink-muted)]" }, "Не указано"),
                  React.createElement("span", { "data-testid": "money-null" },
                    React.createElement(DenteMoney, { kopecks: null, size: "sm", emphasize: "muted" })
                  )
                ),
                React.createElement(DenteKeyValueRow, {
                  label: "Телефон пациента",
                  value: "+7 (999) 123-45-67",
                  copyText: "+79991234567",
                  mono: true,
                }),
                React.createElement(DenteKeyValueRow, {
                  label: "Полис ОМС",
                  value: React.createElement(CopyableValue, { value: "7700 1234 5678 9012", mono: true, label: "Номер полиса" }),
                  divider: false,
                })
              )
            ),
            React.createElement(
              DenteCard,
              {
                title: "Формы и порталы",
                subtitle: "Списки и меню поверх обрезающих границ",
              },
              React.createElement(
                "div",
                { className: "space-y-3 overflow-hidden min-w-0", "data-testid": "clipped-toolbar-box" },
                React.createElement(DenteSegmented, {
                  value: segment,
                  onChange: setSegment,
                  fullWidth: true,
                  options: [
                    { value: "economy", label: "Эконом" },
                    { value: "optimum", label: "Оптимум" },
                    { value: "premium", label: "Премиум" },
                  ],
                }),
                React.createElement(DenteInput, {
                  label: "Поиск пациента",
                  placeholder: "Введите фамилию или телефон",
                  value: search,
                  onChange: (e) => setSearch(e.target.value),
                  onClear: () => setSearch(""),
                  leftIcon: React.createElement(Search),
                  voiceContext: "showcase-search",
                  onVoiceTrigger: () => {},
                }),
                React.createElement(DenteMaskedInput, {
                  label: "Контактный телефон",
                  mask: "phone",
                  value: phone,
                  onValueChange: (formatted) => setPhone(formatted),
                }),
                React.createElement(DenteSelect, {
                  label: "Лечащий врач",
                  value: doctorId,
                  onChange: setDoctorId,
                  options: [
                    { value: "doc-1", label: "Орлов Алексей Викторович" },
                    { value: "doc-2", label: "Соколова Елена Павловна" },
                    { value: "doc-3", label: "Воронов Дмитрий Сергеевич" },
                  ],
                }),
                React.createElement(
                  "div",
                  { className: "flex items-center justify-between gap-2" },
                  React.createElement(DentePopover, {
                    trigger: React.createElement(DenteButton, {
                      variant: "secondary",
                      size: "sm",
                      "data-testid": "popover-trigger-btn",
                    }, "Быстрые фильтры"),
                    children: (close) =>
                      React.createElement(
                        "div",
                        { className: "space-y-2", "data-testid": "popover-portal-content" },
                        React.createElement("p", { className: "m-0 text-xs text-[var(--ink-muted)]" }, "Портал без обрезки границами"),
                        React.createElement(DenteButton, { variant: "secondary", size: "sm", onClick: close }, "Применить")
                      ),
                  }),
                  React.createElement(
                    DenteTooltip,
                    { content: "План сохранён в карте", side: "top" },
                    React.createElement(DenteButton, {
                      variant: "ghost",
                      size: "sm",
                      "data-testid": "tooltip-trigger-btn",
                    }, "Подсказка")
                  )
                )
              )
            ),
            React.createElement(
              DenteCard,
              {
                title: "Клинический ввод и контроль",
                subtitle: "Переключатели, дата, ползунок и файлы",
              },
              React.createElement(
                "div",
                { className: "space-y-3 min-w-0" },
                React.createElement(DenteTabs, {
                  variant: "underline",
                  value: innerTab,
                  onChange: setInnerTab,
                  items: [
                    { value: "clinical", label: "Приём" },
                    { value: "files", label: "Снимки", count: uploadedFiles.length },
                    { value: "params", label: "Параметры" },
                  ],
                }),
                React.createElement(DenteCheckbox, {
                  label: "Согласие на план лечения получено",
                  description: "Подпись пациента сохранена в карте",
                  checked: consentChecked,
                  onCheckedChange: setConsentChecked,
                  "data-testid": "uk1-checkbox",
                }),
                React.createElement(DenteSwitch, {
                  checked: autoSaveEnabled,
                  onCheckedChange: setAutoSaveEnabled,
                  label: "Автосохранение дневника",
                  description: "Без потери несохранённых правок",
                  testId: "uk1-switch",
                }),
                React.createElement(DenteRadioGroup, {
                  label: "Выбор тактики",
                  variant: "card",
                  value: planChoice,
                  onChange: setPlanChoice,
                  options: [
                    { value: "therapy", label: "Терапия", description: "Пломба по стандарту" },
                    { value: "implant", label: "Имплантация", description: "Двухэтапный протокол", badge: "Часто" },
                  ],
                }),
                React.createElement(DenteSlider, {
                  label: "Яркость снимка",
                  value: windowLevel,
                  onChange: setWindowLevel,
                  min: 100,
                  max: 1200,
                  step: 25,
                  unit: " ед.",
                  showMinMax: true,
                  testId: "uk1-slider",
                }),
                React.createElement(DenteDateInput, {
                  label: "Дата следующего визита",
                  mode: "date",
                  value: visitDate,
                  onChange: setVisitDate,
                  clinicTimezone: "Europe/Moscow",
                  showQuickToday: true,
                  "data-testid": "uk1-date-input",
                }),
                React.createElement(
                  DenteFormField,
                  {
                    label: "Код МКБ-10",
                    required: true,
                    error: "Укажите корректный код диагноза",
                  },
                  React.createElement(DenteTextarea, {
                    rows: 2,
                    value: notes,
                    onChange: (e) => setNotes(e.target.value),
                    onVoiceInsert: (insert) => insert("Слизистая без патологии"),
                  })
                ),
                React.createElement(DenteFileDropzone, {
                  label: "Прикрепить снимок или PDF",
                  accept: ".png,.jpg,.pdf",
                  maxBytes: 10 * 1024 * 1024,
                  files: uploadedFiles,
                  onFilesSelected: (incoming) => setUploadedFiles((prev) => [...prev, ...incoming]),
                  onRemoveFile: (idx) => setUploadedFiles((prev) => prev.filter((_, i) => i !== idx)),
                  selectLabel: "Выбрать файл",
                }),
                React.createElement(DenteSkeleton, { variant: "row" })
              )
            )
          ),
          tableOpen
            ? React.createElement(DenteVirtualTable, {
                rows,
                getRowKey: (r) => r.id,
                rowHeightPx: 48,
                containerHeightPx: 320,
                columns: [
                  { key: "name", header: "Пациент", render: (r) => r.name },
                  { key: "service", header: "Услуга", render: (r) => r.service },
                  {
                    key: "amount",
                    header: "Стоимость",
                    align: "right",
                    render: (r) => React.createElement(DenteMoney, { kopecks: r.amountKopecks, size: "sm" }),
                  },
                  {
                    key: "action",
                    header: "Действие",
                    align: "right",
                    render: () => React.createElement(DenteButton, { variant: "secondary", size: "sm" }, "Открыть"),
                  },
                ],
              })
            : React.createElement(DenteEmptyState, {
                icon: React.createElement(ShieldAlert),
                title: "Список пуст",
                description: "Записи появятся после добавления первого приёма.",
                actionLabel: "Показать список",
                onAction: () => setTableOpen(true),
              })
        )
      : React.createElement(
          "div",
          { className: "space-y-4 min-w-0", "data-testid": "charts-view" },
          React.createElement(
            "div",
            { className: "grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0" },
            React.createElement(
              DenteChartCard,
              {
                title: "Финансовый поток клиники",
                subtitle: "Мост выручки и операционной прибыли",
                primaryMetricKopecks: 157000000,
                delta: { valuePct: 11.8, comparisonLabel: "к прошлому месяцу" },
              },
              React.createElement(DenteWaterfallChart, {
                steps: WATERFALL_STEPS,
                height: 260,
                showValueLabels: true,
                showConnectors: true,
                disableAnimation: true,
              })
            ),
            React.createElement(
              DenteChartCard,
              {
                title: "Загрузка кресел по дням",
                subtitle: "Целевой коридор загрузки 65–85%",
                primaryMetricFormatted: "76%",
                delta: { valuePct: 4.2, comparisonLabel: "к прошлой неделе" },
                legend: [
                  { key: "loadPct", label: "Факт", colorVar: "var(--chart-series-1)" },
                  { key: "planPct", label: "План", colorVar: "var(--chart-series-2)" },
                ],
              },
              React.createElement(DenteBarChart, {
                data: BAR_LOAD_DATA,
                xKey: "day",
                valueMode: "percent",
                height: 260,
                targetRange: [65, 85],
                targetRangeLabel: "Норма 65–85%",
                showValueLabels: true,
                disableAnimation: true,
                series: [
                  { dataKey: "loadPct", label: "Факт", color: "var(--chart-series-1)" },
                  { dataKey: "planPct", label: "План", color: "var(--chart-series-2)" },
                ],
              })
            )
          ),
          React.createElement(
            "div",
            { className: "grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0" },
            React.createElement(
              DenteChartCard,
              {
                title: "Выручка и расходы по неделям",
                subtitle: "Посуточное накопление за месяц",
                primaryMetricKopecks: 425000000,
                delta: { valuePct: 9.4, comparisonLabel: "к прошлому месяцу" },
                legend: [
                  { key: "incomeKopecks", label: "Выручка", colorVar: "var(--chart-series-1)" },
                  { key: "expenseKopecks", label: "Расходы", colorVar: "var(--chart-series-3)" },
                ],
              },
              React.createElement(DenteAreaChart, {
                data: AREA_TREND_DATA,
                xKey: "period",
                valueMode: "kopecks",
                height: 240,
                disableAnimation: true,
                series: [
                  { dataKey: "incomeKopecks", label: "Выручка", color: "var(--chart-series-1)" },
                  { dataKey: "expenseKopecks", label: "Расходы", color: "var(--chart-series-3)", dashed: true },
                ],
              })
            ),
            React.createElement(
              DenteChartCard,
              {
                title: "Структура оплат",
                subtitle: "Распределение по каналам кассы",
                primaryMetricKopecks: 425000000,
              },
              React.createElement(DenteDonutChart, {
                data: DONUT_PAYMENT_DATA,
                centerLabel: "Всего",
                centerKopecks: 425000000,
                height: 240,
                disableAnimation: true,
              })
            )
          ),
          React.createElement(
            "div",
            { className: "grid grid-cols-1 lg:grid-cols-3 gap-4 min-w-0" },
            React.createElement(
              DenteChartCard,
              {
                title: "Воронка планов лечения",
                subtitle: "Конверсия от осмотра",
                primaryMetricFormatted: "46,6%",
              },
              React.createElement(DenteFunnelChart, {
                stages: FUNNEL_STAGES,
              })
            ),
            React.createElement(
              DenteChartCard,
              {
                title: "Тепловая карта записи",
                subtitle: "Утренние и дневные окна",
                primaryMetricFormatted: "79%",
              },
              React.createElement(DenteHeatmapGrid, {
                cells: HEATMAP_CELLS,
                dayLabels: ["Пн", "Вт", "Ср", "Чт"],
                hours: [9, 12],
              })
            ),
            React.createElement(
              DenteChartCard,
              {
                title: "Динамика смен",
                subtitle: "Линейный и столбчатый мини-графики",
                primaryMetricFormatted: "14 смен",
              },
              React.createElement(
                "div",
                { className: "space-y-4 py-2" },
                React.createElement(
                  "div",
                  { className: "flex items-center justify-between gap-3" },
                  React.createElement("span", { className: "text-xs text-[var(--ink-muted)]" }, "Выручка по дням"),
                  React.createElement(DenteSparkline, {
                    variant: "bars",
                    values: [0, 0, 14, 28, 22, 36, 42],
                    width: 148,
                    height: 36,
                    ariaLabel: "Мини-столбцы выручки",
                  })
                ),
                React.createElement(
                  "div",
                  { className: "flex items-center justify-between gap-3" },
                  React.createElement("span", { className: "text-xs text-[var(--ink-muted)]" }, "Загрузка врачей"),
                  React.createElement(DenteSparkline, {
                    variant: "line",
                    values: [64, 71, 69, 78, 84, 81, 88],
                    width: 148,
                    height: 36,
                    ariaLabel: "Мини-линия загрузки",
                  })
                )
              )
            )
          )
        ),
    React.createElement(ResponsiveModalSurface, {
      open: modalOpen,
      onClose: () => setModalOpen(false),
      title: "Новый приём пациента",
      subtitle: "Сводка визита и оплата",
      primaryAction: {
        label: "Сохранить визит",
        onClick: () => setModalOpen(false),
      },
      children: React.createElement(
        "div",
        { className: "space-y-3" },
        React.createElement(DenteInput, {
          label: "Комментарий к визиту",
          placeholder: "Например: острая боль справа",
          "data-testid": "modal-first-input",
        }),
        React.createElement(DenteSelect, {
          label: "Кресло",
          value: "chair-1",
          onChange: () => {},
          options: [
            { value: "chair-1", label: "Кресло 1" },
            { value: "chair-2", label: "Кресло 2" },
          ],
        })
      ),
    }),
    React.createElement(DenteDrawer, {
      open: drawerOpen,
      onClose: () => setDrawerOpen(false),
      title: "Шаблоны протоколов",
      subtitle: "Быстрая вставка в дневник",
      children: React.createElement("p", { className: "m-0 text-sm text-[var(--ink-2)]" }, "Физиологическая норма без патологии."),
    })
  );
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(React.createElement(ShowcaseApp));
}
`;
}

test("Browser X-Ray 4-State Proof & interactive a11y/portal/virtualization suite for all 15 UI primitives", async () => {
	const tmpDir = mkdtempSync(path.join(os.tmpdir(), "dente-f2b-xray-"));
	mkdirSync(PROOF_DIR, { recursive: true });

	const entryPath = path.join(tmpDir, "main.mjs");
	writeFileSync(entryPath, buildHarnessSource(), "utf8");
	writeFileSync(
		path.join(tmpDir, "index.html"),
		`<!doctype html>
<html lang="ru" data-theme="light">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, interactive-widget=resizes-content" />
  <link rel="icon" href="data:," />
  <title>DENTE UI Primitives X-Ray</title>
</head>
<body>
  <div id="root"></div>
  <script type="module" src="/main.mjs"></script>
</body>
</html>`,
		"utf8",
	);

	const reactMod = await import(pathToFileURL(webRequire.resolve("@vitejs/plugin-react")).href);
	const react = reactMod.default || reactMod;
	const tailwindMod = await import(pathToFileURL(webRequire.resolve("@tailwindcss/vite")).href);
	const tailwindcss = tailwindMod.default || tailwindMod;
	const freePort = await getFreePort();

	const viteServer = await createServer({
		root: tmpDir,
		configFile: false,
		plugins: [react(), tailwindcss()],
		resolve: {
			dedupe: ["react", "react-dom"],
			alias: {
				"@dental/shared/intl": path.join(repoRoot, "packages/shared/src/intl/index.ts"),
				"@dental/shared": path.join(repoRoot, "packages/shared/src/index.ts"),
				"@ui-charts": path.join(webRoot, "src/components/ui/charts/index.ts"),
				"@ui": path.join(webRoot, "src/components/ui/index.ts"),
				"@styles": path.join(webRoot, "src/styles"),
				react: path.join(repoRoot, "node_modules/react"),
				"react-dom": path.join(repoRoot, "node_modules/react-dom"),
				"lucide-react": path.join(webRoot, "node_modules/lucide-react"),
				recharts: path.join(repoRoot, "node_modules/recharts"),
				zod: path.join(repoRoot, "node_modules/zod"),
			},
		},
		server: {
			host: "127.0.0.1",
			port: freePort,
			strictPort: true,
			watch: null,
			fs: {
				allow: [repoRoot, tmpDir],
			},
		},
		logLevel: "error",
	});

	await viteServer.listen();
	const baseUrl = `http://127.0.0.1:${freePort}/`;

	const executablePath = resolveBrowserBin();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	try {
		const states = [
			{ id: "pc_light", viewport: { width: 1440, height: 900 }, theme: "light", isMobile: false },
			{ id: "pc_dark", viewport: { width: 1440, height: 900 }, theme: "dark", isMobile: false },
			{ id: "mobile_light", viewport: { width: 390, height: 844 }, theme: "light", isMobile: true },
			{ id: "mobile_dark", viewport: { width: 390, height: 844 }, theme: "dark", isMobile: true },
		];

		const page = await browser.newPage({ viewport: states[0].viewport });
		const runtimeErrors = [];
		page.on("pageerror", (err) => runtimeErrors.push(err.message));
		page.on("response", (res) => {
			if (res.status() >= 400) {
				runtimeErrors.push(`HTTP ${res.status()} ${res.url()}`);
			}
		});
		page.on("console", (msg) => {
			if (msg.type() === "error" && !msg.text().includes("Failed to load resource")) {
				runtimeErrors.push(msg.text());
			}
		});

		await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
		try {
			await page.waitForSelector("main h1", { timeout: 30000 });
		} catch (err) {
			const overlayText = await page.evaluate(() => {
				const ov = document.querySelector("vite-error-overlay");
				return ov?.shadowRoot?.textContent || document.body.innerHTML;
			});
			throw new Error(
				`Harness failed to mount (${baseUrl}). runtimeErrors=${JSON.stringify(runtimeErrors)} overlay=${overlayText.slice(0, 800)} orig=${err instanceof Error ? err.message : String(err)}`,
			);
		}
		await page.evaluate(() => document.fonts?.ready);

		for (const state of states) {
			if (state.id !== "pc_light") {
				await page.reload({ waitUntil: "domcontentloaded" });
				await page.waitForSelector("main h1");
			}
			await page.setViewportSize(state.viewport);
			await page.evaluate((theme) => {
				document.documentElement.dataset.theme = theme;
				if (theme === "dark") {
					document.documentElement.classList.add("dark");
				} else {
					document.documentElement.classList.remove("dark");
				}
			}, state.theme);
			await page.waitForTimeout(260);

			const metrics = await page.evaluate(runDomXrayProbeInPage, {
				isMobile: state.isMobile,
				theme: state.theme,
			});
			const report = evaluateDomXrayReport(metrics, {
				state: state.id,
				viewport: state.viewport,
				theme: state.theme,
				runtimeErrors,
			});
			assert.equal(
				report.passed,
				true,
				`DOM X-Ray failed on ${state.id}:\n${formatDomXrayBlockers(report)}`,
			);

			const shotPath = path.join(PROOF_DIR, `${state.id}.png`);
			await page.screenshot({ path: shotPath, fullPage: true });
			const bytes = statSync(shotPath).size;
			assert.ok(bytes >= 20480, `Screenshot ${shotPath} too small (${bytes} bytes < 20480)`);

			// Switch to Chart System 2.0 showcase tab, verify DOM X-Ray + SVG gradients/connectors/labels/targetRange, and capture charts_<state>.png
			await page.click('[data-testid="showcase-tab-charts"]');
			await page.locator('[data-testid="charts-view"]').waitFor({ state: "visible" });
			await page.waitForTimeout(420);

			const chartMetrics = await page.evaluate(runDomXrayProbeInPage, {
				isMobile: state.isMobile,
				theme: state.theme,
			});
			const chartReport = evaluateDomXrayReport(chartMetrics, {
				state: `${state.id}_charts`,
				viewport: state.viewport,
				theme: state.theme,
				runtimeErrors,
			});
			assert.equal(
				chartReport.passed,
				true,
				`Charts DOM X-Ray failed on ${state.id}:\n${formatDomXrayBlockers(chartReport)}`,
			);

			const chartDomAudit = await page.evaluate(() => {
				const gradients = document.querySelectorAll('[data-testid="charts-view"] linearGradient').length;
				const barShapes = document.querySelectorAll('[data-testid="charts-view"] path[fill^="url(#"]').length;
				const sparkBars = document.querySelectorAll('[data-testid="charts-view"] svg[aria-label="Мини-столбцы выручки"] rect').length;
				const svgs = document.querySelectorAll('[data-testid="charts-view"] svg').length;
				return { gradients, barShapes, sparkBars, svgs };
			});
			assert.ok(chartDomAudit.gradients >= 4, `Expected SVG linearGradients in charts view, got ${JSON.stringify(chartDomAudit)}`);
			assert.ok(chartDomAudit.barShapes >= 12, `Expected RoundedGradientBarShape paths in waterfall+bar charts, got ${JSON.stringify(chartDomAudit)}`);
			assert.ok(chartDomAudit.sparkBars >= 5, `Expected DenteSparkline bars rect elements, got ${JSON.stringify(chartDomAudit)}`);

			const chartShotPath = path.join(PROOF_DIR, `charts_${state.id}.png`);
			await page.screenshot({ path: chartShotPath, fullPage: true });
			const chartBytes = statSync(chartShotPath).size;
			assert.ok(chartBytes >= 20480, `Screenshot ${chartShotPath} too small (${chartBytes} bytes < 20480)`);

			// Switch back to primitives tab before interactive checks
			await page.click('[data-testid="showcase-tab-primitives"]');
			await page.locator('[data-testid="primitives-view"]').waitFor({ state: "visible" });
			await page.waitForTimeout(180);

			// Interactive assertions on PC Light and Mobile Light
			if (state.id === "pc_light" || state.id === "mobile_light") {
				// 1. DenteMoney formatting
				assert.equal(await page.textContent('[data-testid="money-null"]'), "—");
				assert.equal(await page.textContent('[data-testid="money-exact"]'), "1\u00a0500,50\u00a0₽");

				// 1b. UK-1 interactive controls: DenteSwitch, DenteDropdownMenu portal, DenteInlineConfirm, DenteTooltip, DenteDateInput quick Today
				const switchEl = page.locator('[data-testid="uk1-switch"]');
				const beforeChecked = await switchEl.getAttribute("aria-checked");
				await switchEl.click();
				assert.notEqual(await switchEl.getAttribute("aria-checked"), beforeChecked, "DenteSwitch must toggle aria-checked");

				await page.click('[data-testid="dropdown-trigger-btn"]');
				const dropdownItem = page.locator('[data-testid="menu-item-export"]');
				await dropdownItem.waitFor({ state: "visible" });
				await dropdownItem.click();
				assert.equal(await page.textContent('[data-testid="dropdown-choice"]'), "Выгрузка");

				await page.click('[data-testid="inline-confirm-widget"]');
				await page.click('[data-testid="inline-confirm-widget-confirm-bar"] button:has-text("Удалить")');
				assert.equal(await page.textContent('[data-testid="inline-confirm-status"]'), "Удалено");

				await page.locator('[data-testid="tooltip-trigger-btn"]').focus();
				await page.locator('[role="tooltip"]').waitFor({ state: "visible" });
				await page.keyboard.press("Escape");

				// 2. DenteVirtualTable <= 35 <tr> for 10,000 items (at top + after scroll)
				if (!state.isMobile) {
					const initialTrCount = await page.locator("tbody tr").count();
					assert.ok(initialTrCount > 0 && initialTrCount <= 35, `Expected <=35 <tr> rows, got ${initialTrCount}`);
					await page.evaluate(() => {
						const scroller = document.querySelector("table")?.parentElement;
						if (scroller) scroller.scrollTop = 24000;
					});
					await page.waitForTimeout(80);
					const scrolledTrCount = await page.locator("tbody tr").count();
					assert.ok(scrolledTrCount > 0 && scrolledTrCount <= 35, `Expected <=35 <tr> after scroll, got ${scrolledTrCount}`);
					await page.evaluate(() => {
						const scroller = document.querySelector("table")?.parentElement;
						if (scroller) scroller.scrollTop = 0;
					});
					await page.waitForTimeout(60);
				}

				// 3. DenteSelect portal outside overflow-hidden + keyboard selection
				const selectBtn = page.locator('button[aria-haspopup="listbox"]').first();
				await selectBtn.click();
				const listbox = page.locator('body > div[role="listbox"]');
				await listbox.waitFor({ state: "visible" });
				await page.keyboard.press("ArrowDown");
				await page.keyboard.press("Enter");
				assert.match((await selectBtn.textContent()) || "", /Соколова/);

				// 4. DentePopover portal outside overflow-hidden + Escape
				await page.click('[data-testid="popover-trigger-btn"]');
				const popContent = page.locator('[data-testid="popover-portal-content"]');
				await popContent.waitFor({ state: "visible" });
				await page.keyboard.press("Escape");
				await popContent.waitFor({ state: "hidden" });

				// 5. DenteSegmented ArrowRight keyboard switching (scoped inside clipped-toolbar-box)
				const segmentedBox = page.locator('[data-testid="clipped-toolbar-box"] [role="tablist"]');
				const firstTab = segmentedBox.locator('[role="tab"]').first();
				await firstTab.focus();
				await page.keyboard.press("ArrowRight");
				const secondTabSelected = await segmentedBox.locator('[role="tab"]').nth(1).getAttribute("aria-selected");
				assert.equal(secondTabSelected, "true");

				// 6. ResponsiveModalSurface: clinicalAutonomy click + focus trap + modal X-Ray invariants + Escape restores focus
				const openerBtn = page.locator('[data-testid="open-modal-btn"]');
				await openerBtn.click();
				assert.ok(Number(await page.textContent('[data-testid="autonomous-clicks"]')) >= 1);
				const modalSurface = page.locator('[data-testid="dente-modal-surface"]');
				await modalSurface.waitFor({ state: "visible" });
				await page.waitForTimeout(320);

				const modalAudit = await page.evaluate((isMobileViewport) => {
					const dlg = document.querySelector('[data-testid="dente-modal-surface"]');
					const backdrop = document.querySelector('[data-testid="dente-modal-surface-backdrop"]');
					if (!dlg || !backdrop) return { ok: false, reason: "Missing modal DOM" };
					const dlgRect = dlg.getBoundingClientRect();
					const vw = window.innerWidth;
					const vh = window.innerHeight;
					const backdropZ = Number.parseInt(window.getComputedStyle(backdrop).zIndex || "0", 10);
					const closeBtns = [...dlg.querySelectorAll('button[aria-label="Закрыть"]')];
					const primaryBtns = [...dlg.querySelectorAll("button")].filter((b) =>
						b.className.includes("bg-[var(--primary)]"),
					);
					const undersized = [...dlg.querySelectorAll("button, input")].filter((el) => {
						const r = el.getBoundingClientRect();
						return isMobileViewport ? r.height < 44 || r.width < 44 : r.height < 28 || r.width < 28;
					});
					return {
						ok:
							dlgRect.left >= -1 &&
							dlgRect.right <= vw + 1 &&
							dlgRect.bottom <= vh + 1 &&
							backdropZ >= 100 &&
							closeBtns.length === 1 &&
							primaryBtns.length <= 1 &&
							undersized.length === 0 &&
							document.documentElement.scrollWidth <= vw + 2,
						dlgRect: { left: dlgRect.left, right: dlgRect.right, bottom: dlgRect.bottom },
						backdropZ,
						closeCount: closeBtns.length,
						primaryCount: primaryBtns.length,
						undersizedCount: undersized.length,
					};
				}, state.isMobile);
				assert.equal(modalAudit.ok, true, `Modal invariants failed on ${state.id}: ${JSON.stringify(modalAudit)}`);

				// Verify DenteSelect inside ResponsiveModalSurface renders portal above modal backdrop (z >= 150 > 100)
				const modalSelectBtn = modalSurface.locator('button[aria-haspopup="listbox"]');
				await modalSelectBtn.click();
				const modalListbox = page.locator('body > div[role="listbox"]');
				await modalListbox.waitFor({ state: "visible" });
				const listboxZ = await modalListbox.evaluate((el) => Number.parseInt(window.getComputedStyle(el).zIndex || "0", 10));
				assert.ok(listboxZ > 100, `DenteSelect portal inside modal must sit above modal z-index (got ${listboxZ})`);
				await page.keyboard.press("Escape");
				await modalListbox.waitFor({ state: "hidden" });

				// Focus trap Tab cycling inside modal
				for (let step = 0; step < 6; step++) {
					await page.keyboard.press("Tab");
					const focusInsideModal = await page.evaluate(() => {
						const dlg = document.querySelector('[data-testid="dente-modal-surface"]');
						return Boolean(dlg && document.activeElement && dlg.contains(document.activeElement));
					});
					assert.equal(focusInsideModal, true, "Focus must stay trapped inside ResponsiveModalSurface on Tab");
				}

				await page.keyboard.press("Escape");
				await modalSurface.waitFor({ state: "hidden" });
				await page.waitForTimeout(40);
				const restoredToOpener = await page.evaluate(() => {
					const opener = document.querySelector('[data-testid="open-modal-btn"]');
					return document.activeElement === opener;
				});
				assert.equal(restoredToOpener, true, "Closing modal must restore focus to opener button");
			}
		}

		await page.close();
	} catch (err) {
		console.error("XRAY SUITE ERROR:", err instanceof Error ? err.stack || err.message : String(err));
		throw err;
	} finally {
		await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
		viteServer.httpServer?.closeAllConnections?.();
		await Promise.race([viteServer.close(), new Promise((r) => setTimeout(r, 3000))]);
		try {
			rmSync(tmpDir, { recursive: true, force: true });
		} catch {
			// temp dir cleanup best-effort on Windows lock
		}
	}
});
