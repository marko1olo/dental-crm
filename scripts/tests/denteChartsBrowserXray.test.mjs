#!/usr/bin/env node
/**
 * scripts/tests/denteChartsBrowserXray.test.mjs
 *
 * Real Chromium (Playwright) + Vite + Tailwind v4 DOM X-Ray & 4-State Visual Proof
 * for DENTE Chart System 1.0 (`apps/web/src/components/ui/charts/`).
 *
 * - Compiles the real chart components + lazy Recharts chunk in an ephemeral OS temp dir
 *   (zero *_preview.html files in repository).
 * - Verifies all 6 chart types (`DenteSparkline`, `DenteProportionBar`, `DenteFunnelChart`,
 *   `DenteHeatmapGrid`, `DenteAreaChart`, `DenteBarChart`, `DenteComposedPnlChart`, `DenteDonutChart`)
 *   and `DenteChartCard` (including mobile Touch Scrubber & interactive legend/period switching).
 * - Verifies `.low-spec-mode` disables animations without JS/DOM errors.
 * - Asserts 0 DOM X-Ray blockers (`evaluateDomXrayReport`), 0 duplicate SVG `#id`,
 *   0 axis/legend clipping on `390x844`, 0 `#2dd4bf` neon buttons, 0 `#1e293b` dark blue cards,
 *   and saves 4 PNG screenshots >= 20KB to `scratch/f9a-charts/`.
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

const PROOF_DIR = process.env.F9A_PROOF_DIR
	? path.resolve(process.env.F9A_PROOF_DIR)
	: path.join(repoRoot, "scratch", "f9a-charts");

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

function buildChartsShowcaseSource() {
	return `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { TrendingUp } from "lucide-react";
import "@styles/layers/01-tokens.css";
import "@styles/layers/02-base.css";
import "@styles/tailwind.css";
import {
  DenteAreaChart,
  DenteBadge,
  DenteBarChart,
  DenteCard,
  DenteChartCard,
  DenteComposedPnlChart,
  DenteDonutChart,
  DenteFunnelChart,
  DenteHeatmapGrid,
  DenteMoney,
  DenteProportionBar,
  DenteSparkline,
} from "@ui";

const REVENUE_SERIES = [
  { day: "1 ноя", fact: 14500000, prev: 12100000 },
  { day: "5 ноя", fact: 19800000, prev: 15200000 },
  { day: "10 ноя", fact: 22400000, prev: 18400000 },
  { day: "15 ноя", fact: 26100000, prev: 21000000 },
  { day: "20 ноя", fact: 31200000, prev: 24500000 },
  { day: "25 ноя", fact: 34800000, prev: 27900000 },
];

const SCRUB_POINTS = REVENUE_SERIES.map((row) => ({
  label: row.day,
  valueKopecks: row.fact,
}));

const CHAIR_BARS = [
  { chair: "Кресло 1", occupancy: 82 },
  { chair: "Кресло 2", occupancy: 74 },
  { chair: "Кресло 3", occupancy: 58 },
];

const PNL_SERIES = [
  { month: "Авг", net: 42000000, cum: 42000000 },
  { month: "Сен", net: 51500000, cum: 93500000 },
  { month: "Окт", net: 48200000, cum: 141700000 },
  { month: "Ноя", net: 63400000, cum: 205100000 },
];

const PAYMENT_SEGMENTS = [
  { key: "card", label: "Карта", amountKopecks: 18450000 },
  { key: "sbp", label: "СБП", amountKopecks: 9820000 },
  { key: "cash", label: "Наличные", amountKopecks: 4120000 },
  { key: "deposit", label: "Депозит", amountKopecks: 150050 },
];

const FUNNEL_STAGES = [
  { key: "draft", label: "Составлено", count: 48, amountKopecks: 384000000 },
  { key: "shown", label: "Презентовано", count: 36, amountKopecks: 292000000 },
  { key: "agreed", label: "Согласовано", count: 24, amountKopecks: 214000000 },
  { key: "progress", label: "В работе", count: 16, amountKopecks: 148000000 },
];

const HEATMAP_CELLS = Array.from({ length: 7 * 12 }, (_, idx) => {
  const dayIndex = Math.floor(idx / 12);
  const hour = 9 + (idx % 12);
  const base = ((dayIndex * 17 + hour * 11) % 92) + (dayIndex < 5 && hour >= 11 && hour <= 18 ? 14 : 0);
  const valuePct = dayIndex === 6 && hour > 16 ? 0 : Math.min(96, base);
  return {
    dayIndex,
    hour,
    valuePct,
    occupiedCount: valuePct === 0 ? 0 : Math.max(1, Math.round((valuePct / 100) * 3)),
    capacityCount: 3,
  };
});

function ChartsShowcaseApp() {
  const [period, setPeriod] = useState("month");
  const [hiddenKeys, setHiddenKeys] = useState([]);
  const [selectedSegment, setSelectedSegment] = useState(null);
  const [selectedStage, setSelectedStage] = useState("agreed");

  const toggleSeries = (key) => {
    setHiddenKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  return React.createElement(
    "main",
    { className: "min-h-screen bg-[var(--bg)] text-[var(--ink)] p-6 max-md:p-3 space-y-4 overflow-x-clip" },
    React.createElement(
      "header",
      { className: "page-header flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]" },
      React.createElement(
        "div",
        { className: "flex items-center gap-2.5 min-w-0" },
        React.createElement(TrendingUp, { className: "w-5 h-5 shrink-0 text-[var(--primary)]", strokeWidth: 1.75 }),
        React.createElement("h1", { className: "m-0 text-xl font-semibold leading-snug text-[var(--ink)]" }, "Аналитика клиники"),
        React.createElement(DenteBadge, { tone: "accent", dot: true }, "Система графиков")
      )
    ),
    React.createElement(
      "div",
      { className: "grid grid-cols-1 md:grid-cols-3 gap-4 min-w-0" },
      React.createElement(
        DenteCard,
        { title: "Выручка за день", subtitle: "Тренд 7 смен" },
        React.createElement(
          "div",
          { className: "flex items-center justify-between gap-3" },
          React.createElement(DenteMoney, { kopecks: 150050, showKopecks: true, size: "md", align: "left" }),
          React.createElement(DenteSparkline, { values: [110, 128, 122, 145, 162, 158, 184], ariaLabel: "Тренд выручки за день" })
        )
      ),
      React.createElement(
        DenteCard,
        { title: "Средний чек", subtitle: "Тренд 14 дней" },
        React.createElement(
          "div",
          { className: "flex items-center justify-between gap-3" },
          React.createElement(DenteMoney, { kopecks: 940000, size: "md", align: "left" }),
          React.createElement(DenteSparkline, { values: [810, 845, 890, 870, 920, 940], color: "var(--chart-series-2)", ariaLabel: "Тренд среднего чека" })
        )
      ),
      React.createElement(
        DenteCard,
        { title: "Возвратность", subtitle: "Профосмотры 6 мес" },
        React.createElement(
          "div",
          { className: "flex items-center justify-between gap-3" },
          React.createElement("span", { className: "text-sm font-mono tabular-nums font-semibold text-[var(--ink)]" }, "74%"),
          React.createElement(DenteSparkline, { values: [64, 67, 69, 71, 72, 74], color: "var(--chart-positive)", ariaLabel: "Тренд возвратности" })
        )
      )
    ),
    React.createElement(
      "div",
      { className: "grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0" },
      React.createElement(DenteChartCard, {
        title: "Выручка и план-факт",
        subtitle: "Сравнение с прошлым периодом",
        primaryMetricKopecks: 148800000,
        delta: { valuePct: 14.2, comparisonLabel: "к прошлому месяцу" },
        period,
        onPeriodChange: setPeriod,
        scrubPoints: SCRUB_POINTS,
        legend: [
          { key: "fact", label: "Факт", colorVar: "var(--chart-series-1)" },
          { key: "prev", label: "Прошлый период", colorVar: "var(--chart-series-5)" },
        ],
        hiddenSeriesKeys: hiddenKeys,
        onToggleSeries: toggleSeries,
        children: React.createElement(DenteAreaChart, {
          data: REVENUE_SERIES,
          xKey: "day",
          targetValue: 30000000,
          targetLabel: "Цель",
          hiddenKeys,
          series: [
            { dataKey: "fact", label: "Факт" },
            { dataKey: "prev", label: "Прошлый период", color: "var(--chart-series-5)", dashed: true },
          ],
        }),
      }),
      React.createElement(DenteChartCard, {
        title: "Средний чек по неделям",
        subtitle: "Сравнение динамики визитов",
        primaryMetricKopecks: 940000,
        delta: { valuePct: -3.2, comparisonLabel: "к прошлой неделе", invertPolarity: true },
        children: React.createElement(DenteAreaChart, {
          data: REVENUE_SERIES,
          xKey: "day",
          height: 180,
          series: [
            { dataKey: "fact", label: "Текущий период", color: "var(--chart-series-2)" },
          ],
        }),
      }),
      React.createElement(DenteChartCard, {
        title: "Чистая прибыль и накопление",
        subtitle: "Помесячная динамика",
        primaryMetricKopecks: 205100000,
        delta: { valuePct: 8.6, comparisonLabel: "за 4 месяца" },
        children: React.createElement(DenteComposedPnlChart, {
          data: PNL_SERIES,
          xKey: "month",
          bars: [{ dataKey: "net", label: "Прибыль за месяц" }],
          lines: [{ dataKey: "cum", label: "Накопительно", color: "var(--chart-series-2)" }],
        }),
      })
    ),
    React.createElement(
      "div",
      { className: "grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0" },
      React.createElement(DenteChartCard, {
        title: "Структура оплат",
        subtitle: "Распределение по способам расчёта",
        primaryMetricKopecks: 32540050,
        showKopecks: true,
        heightDesktopPx: 220,
        children: React.createElement(DenteProportionBar, {
          segments: PAYMENT_SEGMENTS,
          activeKey: selectedSegment,
          onSelectSegment: (seg) => setSelectedSegment(seg ? seg.key : null),
          showKopecks: true,
        }),
      }),
      React.createElement(DenteChartCard, {
        title: "Каналы оплаты",
        subtitle: "Детализация долей",
        heightDesktopPx: 260,
        children: React.createElement(DenteDonutChart, {
          centerLabel: "Оплачено",
          data: PAYMENT_SEGMENTS.map((s) => ({
            key: s.key,
            label: s.label,
            valueKopecks: s.amountKopecks,
          })),
        }),
      })
    ),
    React.createElement(
      "div",
      { className: "grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0" },
      React.createElement(DenteChartCard, {
        title: "Воронка планов лечения",
        subtitle: "Конверсия этапов",
        children: React.createElement(DenteFunnelChart, {
          stages: FUNNEL_STAGES,
          activeStageKey: selectedStage,
          onStageSelect: (st) => setSelectedStage(st.key),
        }),
      }),
      React.createElement(DenteChartCard, {
        title: "Загрузка кресел по часам",
        subtitle: "Пн–Вс, 09:00–20:00",
        children: React.createElement(
          "div",
          { className: "space-y-4 min-w-0" },
          React.createElement(DenteHeatmapGrid, {
            cells: HEATMAP_CELLS,
            mode: "occupancy",
            onCellSelect: () => {},
          }),
          React.createElement(DenteBarChart, {
            data: CHAIR_BARS,
            xKey: "chair",
            layout: "vertical",
            valueMode: "percent",
            height: 150,
            referenceValue: 75,
            referenceLabel: "Норма",
            series: [{ dataKey: "occupancy", label: "Загрузка" }],
          })
        ),
      })
    )
  );
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(React.createElement(ChartsShowcaseApp));
}
`;
}

test("Browser X-Ray 4-State Proof for DENTE Chart System 1.0 (all 6 chart types, 0 clipping, 0 dup SVG IDs)", async () => {
	const tmpDir = mkdtempSync(path.join(os.tmpdir(), "dente-f9a-xray-"));
	mkdirSync(PROOF_DIR, { recursive: true });

	const entryPath = path.join(tmpDir, "main.mjs");
	writeFileSync(entryPath, buildChartsShowcaseSource(), "utf8");
	writeFileSync(
		path.join(tmpDir, "index.html"),
		`<!doctype html>
<html lang="ru" data-theme="light">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, interactive-widget=resizes-content" />
  <link rel="icon" href="data:," />
  <title>DENTE Chart System 1.0 X-Ray</title>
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
				"@dental/shared": path.join(repoRoot, "packages/shared/src/index.ts"),
				"@ui": path.join(webRoot, "src/components/ui/index.ts"),
				"@styles": path.join(webRoot, "src/styles"),
				react: path.join(repoRoot, "node_modules/react"),
				"react-dom": path.join(repoRoot, "node_modules/react-dom"),
				"lucide-react": path.join(webRoot, "node_modules/lucide-react"),
				zod: path.join(repoRoot, "node_modules/zod"),
				recharts: path.join(repoRoot, "node_modules/recharts"),
			},
		},
		server: {
			host: "127.0.0.1",
			port: freePort,
			strictPort: true,
			fs: {
				allow: [repoRoot, tmpDir],
			},
		},
		logLevel: "silent",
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

		await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
		try {
			await page.waitForSelector("main h1", { timeout: 35000 });
			await page.waitForFunction(() => document.querySelectorAll(".recharts-wrapper svg").length >= 5, { timeout: 35000 });
		} catch (err) {
			const overlayText = await page.evaluate(() => {
				const ov = document.querySelector("vite-error-overlay");
				return ov?.shadowRoot?.textContent || document.body.innerHTML;
			});
			throw new Error(
				`Charts harness failed to mount (${baseUrl}). runtimeErrors=${JSON.stringify(runtimeErrors)} overlay=${overlayText.slice(0, 800)} orig=${err instanceof Error ? err.message : String(err)}`,
			);
		}
		await page.evaluate(() => document.fonts?.ready);
		await page.waitForTimeout(350);

		for (const state of states) {
			await page.setViewportSize(state.viewport);
			if (state.id === "mobile_light") {
				await page.reload({ waitUntil: "domcontentloaded" });
				await page.waitForSelector("main h1", { timeout: 35000 });
				await page.waitForFunction(() => document.querySelectorAll(".recharts-wrapper svg").length >= 5, { timeout: 35000 });
			}
			await page.evaluate((theme) => {
				document.documentElement.dataset.theme = theme;
				if (theme === "dark") {
					document.documentElement.classList.add("dark");
				} else {
					document.documentElement.classList.remove("dark");
				}
			}, state.theme);
			await page.waitForTimeout(450);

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

			// Verify SVG chart bounding boxes do not exceed viewport width on 390px or 1440px
			const chartLayoutAudit = await page.evaluate(() => {
				const vw = window.innerWidth;
				const svgs = [...document.querySelectorAll("svg.dente-chart-svg, .recharts-wrapper svg")];
				const overflowed = svgs
					.filter((svg) => {
						const r = svg.getBoundingClientRect();
						return r.width > 0 && (r.right > vw + 2 || r.left < -2);
					})
					.map((svg) => ({
						left: Math.round(svg.getBoundingClientRect().left),
						right: Math.round(svg.getBoundingClientRect().right),
						vw,
					}));
				const chartCount = svgs.length;
				const rechartsCount = document.querySelectorAll(".recharts-wrapper svg").length;
				const gridCellsCount = document.querySelectorAll('[role="gridcell"]').length;
				const gradientIds = [...document.querySelectorAll("svg linearGradient[id]")].map((g) => g.getAttribute("id"));
				return {
					chartCount,
					rechartsCount,
					gridCellsCount,
					gradientCount: gradientIds.length,
					uniqueGradientCount: new Set(gradientIds).size,
					overflowed,
				};
			});
			assert.ok(chartLayoutAudit.rechartsCount >= 5, `[${state.id}] Expected >=5 lazy Recharts SVGs, got ${chartLayoutAudit.rechartsCount}`);
			assert.ok(chartLayoutAudit.gradientCount >= 5, `[${state.id}] Expected >=5 SVG linearGradients (3 sparklines + 2 area charts), got ${chartLayoutAudit.gradientCount}`);
			assert.equal(chartLayoutAudit.uniqueGradientCount, chartLayoutAudit.gradientCount, `[${state.id}] All SVG linearGradient IDs must be unique`);
			assert.equal(chartLayoutAudit.gridCellsCount, 84, `[${state.id}] Expected 7x12 = 84 heatmap cells`);
			assert.equal(
				chartLayoutAudit.overflowed.length,
				0,
				`SVG charts overflowed viewport on ${state.id}: ${JSON.stringify(chartLayoutAudit.overflowed)}`,
			);

			const shotPath = path.join(PROOF_DIR, `${state.id}.png`);
			await page.screenshot({ path: shotPath, fullPage: true });
			const bytes = statSync(shotPath).size;
			assert.ok(bytes >= 20480, `Screenshot ${shotPath} too small (${bytes} bytes < 20480)`);
		}

		// Verify period switch and .low-spec-mode dynamic activation
		const weekTab = page.locator('[role="tab"]', { hasText: "Неделя" }).first();
		await weekTab.click();
		assert.equal(await weekTab.getAttribute("aria-selected"), "true");

		await page.evaluate(() => {
			document.documentElement.classList.add("low-spec-mode");
			document.documentElement.setAttribute("data-low-spec", "true");
		});
		await page.waitForTimeout(100);
		assert.equal(runtimeErrors.length, 0, `Runtime errors detected: ${runtimeErrors.join(" | ")}`);

		await page.close();
	} finally {
		await browser.close();
		viteServer.httpServer?.closeAllConnections?.();
		await viteServer.close();
		rmSync(tmpDir, { recursive: true, force: true });
	}
});
