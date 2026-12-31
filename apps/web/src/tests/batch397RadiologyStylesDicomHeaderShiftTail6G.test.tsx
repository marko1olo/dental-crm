/**
 * batch397RadiologyStylesDicomHeaderShiftTail6G.test.tsx
 *
 * TypeScript AST + PostCSS AST + 12-theme WCAG 2.1 AA + Darkroom contrast + live React 19 SSR suite for Batch 397:
 * 1. 3 Darkroom CSS modules (`mprLayout.css`, `mprControls.css`, `cbctTunerStyles.css`):
 *    0 raw `#hex` outside scoped `--darkroom-*` custom properties on dark roots,
 *    0 overrides of shared theme tokens (`--ink`, `--paper`, `--warn-fg`, `--bad-fg`, `--teal-text`),
 *    0 `var(--*, ...)` fallbacks, 100% resolved custom properties across `:root` + 11 themes.
 * 2. `DicomServerConfigPanel.tsx`: connected badge uses `--primary-text` (not raw `--primary`),
 *    proving WCAG AA >= 4.5:1 across all 12 theme scopes and negative proof that raw `--primary` fails dark themes.
 * 3. `DicomAutoDetectStatusBadge.tsx`: 0 ghost `var(--*, #hex)` fallbacks, 0 `animate-ping`/`animate-bounce`,
 *    clean sentence-case Russian title `КТ-томограф`, calm opaque badge backing for pending count.
 * 4. `CbctHistogramPanel.tsx`: 0 `REALTIME`, 0 ALL-CAPS `ПАРАМЕТРЫ КЛКТ`/`ВЫКЛ`,
 *    0 raw Tailwind `zinc-*`/`cyan-*`/`amber-*`/`emerald-*`/`blue-*`/`purple-*` classes,
 *    Darkroom-safe `--palette-*` / `--darkroom-*` tokens on live SSR (both `cursorHU: null` and bone density).
 * 5. `StatusBlockQuickActions.tsx` & `StatusBlockTelephony.tsx`: 0 raw status colors (`amber-500`, `sky-400`,
 *    `rose-500`, `emerald-500`), 0 ghost `var(--*, #hex)` fallbacks, semantic AA tokens in live SSR.
 * 6. `CashShiftJournalView.tsx`: pending OFD status uses `text-[var(--warn-fg)]` on screen (0 `text-amber-600`)
 *    and preserves high-contrast dark ink (`#92400e`/`#15803d`/`#b91c1c`) inside the white `#printable-shift-z-report` thermal slip.
 *
 * NOTE: All `readFileSync` calls stay strictly at module scope (zero `readFileSync` inside `it()`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { DicomAutoDetectStatusBadge } from "../components/imaging/DicomAutoDetectStatusBadge.js";
import { DEFAULT_TUNER_PARAMS } from "../components/radiology/tuner/cbctTunerTypes.js";
import { CbctHistogramPanel } from "../components/radiology/tuner/studio/CbctHistogramPanel.js";
import { DicomServerConfigPanel } from "../components/settings/sources/dicomCapability/DicomServerConfigPanel.js";
import { StatusBlockQuickActions } from "../components/headerModules/headerStatus/StatusBlockQuickActions.js";
import { StatusBlockTelephony } from "../components/headerModules/headerStatus/StatusBlockTelephony.js";
import type { ClinicSystemStatus } from "../components/headerModules/headerStatus/headerStatusTypes.js";
import { CashShiftJournalView, type CashShiftItem } from "../components/shift/CashShiftJournalView.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import { createComponentRunner } from "./helpers/reactHookTestRunner";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const DARKROOM_CSS_FILES = [
	"styles/radiologyStyles/mprLayout.css",
	"styles/radiologyStyles/mprControls.css",
	"components/radiology/tuner/cbctTunerStyles.css",
] as const;

const DARKROOM_CSS_PARSED = DARKROOM_CSS_FILES.map((relPath) => ({
	relPath,
	root: postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath }),
}));

const TSX_AUDIT_FILES = [
	"components/settings/sources/dicomCapability/DicomServerConfigPanel.tsx",
	"components/imaging/DicomAutoDetectStatusBadge.tsx",
	"components/radiology/tuner/studio/CbctHistogramPanel.tsx",
	"components/headerModules/headerStatus/StatusBlockQuickActions.tsx",
	"components/headerModules/headerStatus/StatusBlockTelephony.tsx",
	"components/shift/CashShiftJournalView.tsx",
] as const;

const TSX_SOURCES = TSX_AUDIT_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

const ALL_11_THEMES: readonly Exclude<ThemeMode, "auto">[] = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
];

const DARKROOM_SCOPED_PROPS = new Map<string, string>([
	["--darkroom-warn", "#fbbf24"],
	["--darkroom-warn-soft", "#fde68a"],
	["--darkroom-bad", "#fca5a5"],
	["--darkroom-ok", "#4ade80"],
	["--darkroom-info", "#7dd3fc"],
	["--darkroom-violet", "#d8b4fe"],
	["--darkroom-slider-cyan", "#22d3ee"],
	["--darkroom-slider-cyan-border", "#083344"],
	["--darkroom-slider-amber", "#fbbf24"],
	["--darkroom-slider-amber-border", "#451a03"],
	["--darkroom-slider-emerald", "#34d399"],
	["--darkroom-slider-emerald-border", "#064e3b"],
	["--darkroom-slider-blue", "#60a5fa"],
	["--darkroom-slider-blue-border", "#172554"],
	["--darkroom-slider-purple", "#c084fc"],
	["--darkroom-slider-purple-border", "#3b0764"],
	["--darkroom-slider-teal-border", "#042f2e"],
]);

const FORBIDDEN_SHARED_OVERRIDES = new Set([
	"--bg",
	"--surface",
	"--paper",
	"--paper-soft",
	"--paper-strong",
	"--ink",
	"--ink-2",
	"--muted",
	"--line",
	"--teal-text",
	"--teal-soft",
	"--warn-fg",
	"--warn-bg",
	"--bad-fg",
	"--bad-bg",
	"--ok-fg",
	"--ok-bg",
]);

const RAW_HEX_RE = /#[0-9a-f]{3,8}\b/i;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const RAW_STATUS_TW_RE = /\b(?:text-amber-[456]00|text-sky-400|text-rose-500|text-emerald-500|animate-ping|animate-bounce)\b/;
const HISTOGRAM_BANNED_RE = /\b(?:REALTIME|ПАРАМЕТРЫ КЛКТ|ВЫКЛ \(Линейно\)|text-zinc-\d{3}|text-cyan-\d{3}|text-amber-\d{3}|text-emerald-\d{3}|text-blue-\d{3}|text-purple-\d{3}|border-zinc-\d{3}|bg-black\/60)\b/;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function getTokenRgba(name: string, theme: string | null): Rgba {
	const entry = resolveToken(PARSED_TOKENS, name, theme);
	assert.ok(entry, `Missing CSS token ${name} in ${theme ?? ":root"}`);
	return parseColor(entry.value);
}

function scanTsStringLiterals(relPath: string, source: string, pattern: RegExp): string[] {
	const re = new RegExp(pattern.source, pattern.flags);
	const hits: string[] = [];
	const sf = ts.createSourceFile(
		relPath,
		source,
		ts.ScriptTarget.Latest,
		true,
		relPath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
	);
	const visit = (node: ts.Node): void => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			if (re.test(node.text)) {
				const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
				hits.push(`${relPath}:${line + 1} ${node.text.trim()}`);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return hits;
}

function buildStatus(overrides: Partial<ClinicSystemStatus> = {}): ClinicSystemStatus {
	return {
		isOnline: true,
		isReconnecting: false,
		connectionLabel: "Клиника онлайн",
		syncLatencyMs: 20,
		isSyncing: false,
		lastSyncTime: new Date("2026-12-31T05:00:00Z"),
		formattedLastSync: "08:00:00",
		pendingMutationCount: 0,
		l2PatientSnapshotsCount: 2,
		isShiftOpen: true,
		shiftNumber: 5,
		shiftDurationSeconds: 1200,
		formattedShiftTime: "00:20",
		activeCall: null,
		agentState: "online",
		agentStateLabel: "Онлайн",
		isTelephonyConnected: true,
		isFiscalVerified: true,
		activeLineId: 1,
		isMuted: true,
		handleManualSync: async () => {},
		handleToggleShift: async () => {},
		setAgentState: () => {},
		switchLine: () => {},
		toggleMute: () => {},
		...overrides,
	};
}

function buildShift(ofdStatus: CashShiftItem["ofdStatus"], status: CashShiftItem["status"] = "closed"): CashShiftItem {
	return {
		id: `shift-${ofdStatus}`,
		shiftNumber: 14,
		status,
		openedAt: "2026-12-31T06:00:00.000Z",
		closedAt: status === "closed" ? "2026-12-31T18:00:00.000Z" : null,
		cashierName: "Кассир Тестов А.Б.",
		startBalanceRub: 1000,
		closingBalanceRub: status === "closed" ? 6000 : null,
		incomeTotalRub: 5000,
		expenseTotalRub: 0,
		incomeCashRub: 2000,
		incomeElectronicRub: 2000,
		incomeSbpRub: 1000,
		advanceOffsetRub: 0,
		ofdStatus,
		zReportNumber: status === "closed" ? "Z-14" : null,
	};
}

describe("Batch 397: Darkroom CSS hex zero, DicomServer --primary-text, AutoDetect/Histogram/Header/Shift tails (6G)", () => {
	it("1. PostCSS AST: mprLayout.css, mprControls.css, cbctTunerStyles.css have 0 raw hex outside scoped --darkroom-* props & 0 shared overrides", () => {
		const rawHexViolations: string[] = [];
		const fallbackViolations: string[] = [];
		const bleedViolations: string[] = [];
		const unresolved: string[] = [];
		const declaredDarkroom = new Set<string>();

		for (const { relPath, root } of DARKROOM_CSS_PARSED) {
			root.walkDecls((decl) => {
				const line = decl.source?.start?.line ?? 0;
				const sel = decl.parent?.type === "rule" ? decl.parent.selector.replace(/\s+/g, " ").trim() : "";
				const isScopedRoot =
					(relPath === "styles/radiologyStyles/mprLayout.css" && sel === ".mpr-plane-grid, .mpr-axis-visualizer") ||
					(relPath === "styles/radiologyStyles/mprControls.css" && sel === ".mpr-control-panel") ||
					(relPath === "components/radiology/tuner/cbctTunerStyles.css" &&
						(sel === ".cbct-dark-cockpit, [data-cbct-cockpit=\"true\"], #cbct-tuner-playground, [data-testid=\"cbct-tuner-playground\"]" ||
							sel === "[data-testid=\"cbct-studio-modal\"]"));

				if (FORBIDDEN_SHARED_OVERRIDES.has(decl.prop)) {
					bleedViolations.push(`${relPath}:${line} ${sel} overrides shared ${decl.prop}`);
				}
				if (isScopedRoot && DARKROOM_SCOPED_PROPS.has(decl.prop)) {
					assert.equal(
						decl.value.toLowerCase(),
						DARKROOM_SCOPED_PROPS.get(decl.prop),
						`${relPath}:${line} unexpected ${decl.prop} value`,
					);
					declaredDarkroom.add(decl.prop);
					return;
				}

				if (RAW_HEX_RE.test(decl.value)) rawHexViolations.push(`${relPath}:${line} ${decl.prop}: ${decl.value}`);
				// Dynamic JS split coordinates (--cbct-split-x/y) legitimately carry a 50% layout default
				if (VAR_FALLBACK_RE.test(decl.value) && !/var\(\s*--cbct-split-[xy]\s*,\s*50%\s*\)/.test(decl.value)) {
					fallbackViolations.push(`${relPath}:${line} ${decl.prop}: ${decl.value}`);
				}

				for (const m of decl.value.matchAll(VAR_REF_RE)) {
					const tok = m[1];
					if (!tok || DARKROOM_SCOPED_PROPS.has(tok) || tok.startsWith("--mpr-") || tok.startsWith("--cbct-")) continue;
					if (!resolveToken(PARSED_TOKENS, tok, null)) {
						unresolved.push(`${relPath}:${line} ${tok} (:root)`);
						continue;
					}
					for (const theme of ALL_11_THEMES) {
						if (!resolveToken(PARSED_TOKENS, tok, theme)) unresolved.push(`${relPath}:${line} ${tok} (${theme})`);
					}
				}
			});
		}

		assert.deepEqual(rawHexViolations, [], `Raw hex leaked in Darkroom CSS:\n${rawHexViolations.join("\n")}`);
		assert.deepEqual(fallbackViolations, [], `var() fallback leaked in Darkroom CSS:\n${fallbackViolations.join("\n")}`);
		assert.deepEqual(bleedViolations, [], `Shared theme token override leaked:\n${bleedViolations.join("\n")}`);
		assert.deepEqual(unresolved, [], `Unresolved Darkroom CSS tokens:\n${unresolved.join("\n")}`);
		assert.equal(declaredDarkroom.size, DARKROOM_SCOPED_PROPS.size, "Expected all 17 --darkroom-* tokens declared");
	});

	it("2. TS AST: all 6 target TSX files eliminate var(--*, #hex) fallbacks, raw status classes, pings, and REALTIME/ALL-CAPS", () => {
		const fallbackHits: string[] = [];
		const statusHits: string[] = [];
		for (const { relPath, source } of TSX_SOURCES) {
			fallbackHits.push(...scanTsStringLiterals(relPath, source, VAR_FALLBACK_RE));
			statusHits.push(...scanTsStringLiterals(relPath, source, RAW_STATUS_TW_RE));
		}
		assert.deepEqual(fallbackHits, [], `Ghost var() fallback leaked:\n${fallbackHits.join("\n")}`);
		assert.deepEqual(statusHits, [], `Raw status/ping class leaked:\n${statusHits.join("\n")}`);

		const histSource = TSX_SOURCES.find((x) => x.relPath.endsWith("CbctHistogramPanel.tsx"))?.source ?? "";
		assert.deepEqual(
			scanTsStringLiterals("CbctHistogramPanel.tsx", histSource, HISTOGRAM_BANNED_RE),
			[],
			"CbctHistogramPanel still contains banned dev-jargon, ALL-CAPS, or raw Tailwind colors",
		);

		const dicomSrc = TSX_SOURCES.find((x) => x.relPath.endsWith("DicomServerConfigPanel.tsx"))?.source ?? "";
		assert.equal(
			dicomSrc.includes('? "var(--primary)"'),
			false,
			"DicomServerConfigPanel connected badge must not use raw var(--primary) text/border",
		);
		assert.ok(dicomSrc.includes('? "var(--primary-text)"'), "DicomServerConfigPanel connected badge must use var(--primary-text)");

		// Negative controls for AST detectors
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "var(--warn-fg, #ca8a04)";', VAR_FALLBACK_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "animate-ping text-amber-600";', RAW_STATUS_TW_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "REALTIME";', HISTOGRAM_BANNED_RE).length, 1);
	});

	it("3. 12-theme WCAG 2.1 AA (>=4.5:1) & Darkroom contrast proofs (including negative proofs for raw --primary & Light --ink)", () => {
		const themes: ReadonlyArray<string | null> = [null, ...ALL_11_THEMES];
		const failures: string[] = [];

		for (const theme of themes) {
			const label = theme ?? ":root";
			const paper = getTokenRgba("--paper", theme);
			const paperSoft = alphaOver(getTokenRgba("--paper-soft", theme), paper);
			const paperStrong = alphaOver(getTokenRgba("--paper-strong", theme), paper);
			const warnBg = alphaOver(getTokenRgba("--warn-bg", theme), paper);
			const primaryText = getTokenRgba("--primary-text", theme);
			const warnFg = getTokenRgba("--warn-fg", theme);
			const infoFg = getTokenRgba("--info-fg", theme);
			const okFg = getTokenRgba("--ok-fg", theme);
			const badFg = getTokenRgba("--bad-fg", theme);

			const pairs: ReadonlyArray<readonly [string, Rgba, Rgba]> = [
				["dicom badge --primary-text/--paper-soft", primaryText, paperSoft],
				["auto-detect --warn-fg/--warn-bg@paper", warnFg, warnBg],
				["auto-detect count --warn-fg/--paper", warnFg, paper],
				["quick Sun --warn-fg/--paper-soft", warnFg, paperSoft],
				["quick Moon --info-fg/--paper-soft", infoFg, paperSoft],
				["tel VolX --bad-fg/--paper-strong", badFg, paperStrong],
				["tel Phone --ok-fg/--paper-strong", okFg, paperStrong],
				["shift pending --warn-fg/--paper", warnFg, paper],
				["shift pending --warn-fg/--paper-soft", warnFg, paperSoft],
			];
			for (const [desc, fg, bg] of pairs) {
				const r = contrastRatio(fg, bg);
				if (r < 4.5) failures.push(`${label} ${desc} = ${r.toFixed(2)}:1`);
			}
		}

		// Darkroom pairs
		const g950 = getTokenRgba("--palette-graphite-950", null);
		const g900 = getTokenRgba("--palette-graphite-900", null);
		const g850 = getTokenRgba("--palette-graphite-850", null);
		const g100 = getTokenRgba("--palette-graphite-100", null);
		const g200 = getTokenRgba("--palette-graphite-200", null);
		const g300 = getTokenRgba("--palette-graphite-300", null);
		const t100 = getTokenRgba("--palette-teal-100", null);
		const t300 = getTokenRgba("--palette-teal-300", null);
		const t900 = getTokenRgba("--palette-teal-900", null);
		const drWarn = parseColor("#fbbf24");
		const drWarnSoft = parseColor("#fde68a");
		const drOk = parseColor("#4ade80");
		const drInfo = parseColor("#7dd3fc");
		const drViolet = parseColor("#d8b4fe");
		const histBoxBg = alphaOver([g950[0], g950[1], g950[2], 0.8], g900);

		const drPairs: ReadonlyArray<readonly [string, Rgba, Rgba]> = [
			["g100/g850 (mpr-plane)", g100, g850],
			["g200/g850 (mpr-plane small)", g200, g850],
			["drWarnSoft/g850 (mpr-plane-unavail)", drWarnSoft, g850],
			["drWarnSoft/amber-10%@g900 (guidance)", drWarnSoft, alphaOver([251, 191, 36, 0.1], g900)],
			["drWarnSoft/amber-12%@g900 (disabled-note)", drWarnSoft, alphaOver([251, 191, 36, 0.12], g900)],
			["g950/t100 (active preset)", g950, t100],
			["t900/t100 (active preset span)", t900, t100],
			["g950/drWarnSoft (amber active btn)", g950, drWarnSoft],
			["g300/histBoxBg", g300, histBoxBg],
			["t300/histBoxBg", t300, histBoxBg],
			["drWarn/histBoxBg", drWarn, histBoxBg],
			["drOk/histBoxBg", drOk, histBoxBg],
			["drInfo/histBoxBg", drInfo, histBoxBg],
			["drViolet/histBoxBg", drViolet, histBoxBg],
		];
		for (const [desc, fg, bg] of drPairs) {
			const r = contrastRatio(fg, bg);
			if (r < 4.5) failures.push(`Darkroom ${desc} = ${r.toFixed(2)}:1`);
		}
		assert.deepEqual(failures, [], `WCAG 2.1 AA failures:\n${failures.join("\n")}`);

		// Negative proofs
		assert.ok(contrastRatio(getTokenRgba("--ink", "light"), g900) < 1.2, "Light --ink must fail hard on #111918");
		for (const theme of ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const) {
			assert.ok(
				contrastRatio(getTokenRgba("--primary", theme), getTokenRgba("--paper-soft", theme)) < 4.5,
				`Expected raw --primary on --paper-soft in ${theme} to fail AA (<4.5:1)`,
			);
		}
		const warmSandOk = getTokenRgba("--ok-fg", "warm_sand");
		const warmSandTealSurf = alphaOver(getTokenRgba("--teal-surface", "warm_sand"), getTokenRgba("--paper", "warm_sand"));
		assert.ok(contrastRatio(warmSandOk, warmSandTealSurf) < 4.55, "warm_sand ok-fg/--teal-surface sits at the AA boundary");
		assert.ok(contrastRatio(parseColor("#92400e"), parseColor("#ffffff")) >= 7.0, "Thermal print pending #92400e on white");
		assert.ok(contrastRatio(parseColor("#fbbf24"), parseColor("#ffffff")) < 2.0, "Dark #fbbf24 fails on white thermal slip");
	});

	it("4. Interactive DicomServerConfigPanel switches connected badge to var(--primary-text) and error badge to var(--bad-fg)", async () => {
		const prevFetch = globalThis.fetch;
		const runner = createComponentRunner(() =>
			React.createElement(DicomServerConfigPanel, {
				initialEndpointUrl: "http://pacs.clinic.local:8042/dicom-web",
				initialAeTitle: "CLINIC_PACS",
			}),
		);
		try {
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ ok: true, status: "ready", latencyMs: 12 }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			runner.render(undefined);
			const pingBtn = runner.findButtonByText("Проверить связь");
			assert.ok(pingBtn, "Ping button must exist");
			await runner.click(pingBtn);

			const badge = runner.findByTestId("dicom-pacs-status-badge");
			assert.ok(badge);
			assert.equal(badge.props["data-pacs-status"], "connected");
			const style = badge.props.style as Record<string, string>;
			assert.equal(style.color, "var(--primary-text)", "Connected badge text must use var(--primary-text)");
			assert.equal(style.borderColor, "var(--primary-text)", "Connected badge border must use var(--primary-text)");
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
		}
	});

	it("5. Live SSR renders for DicomAutoDetectStatusBadge, CbctHistogramPanel, StatusBlock*, and CashShiftJournalView", () => {
		const autoBadgeHtml = renderToStaticMarkup(React.createElement(DicomAutoDetectStatusBadge));
		assert.equal(autoBadgeHtml.includes("animate-ping"), false);
		assert.equal(autoBadgeHtml.includes("var(--warn-fg, #ca8a04)"), false);
		assert.ok(autoBadgeHtml.includes("КТ-томограф"));

		const histNullHtml = renderToStaticMarkup(
			React.createElement(CbctHistogramPanel, { params: { ...DEFAULT_TUNER_PARAMS, useSoftKnee: false }, cursorHU: null }),
		);
		const histBoneHtml = renderToStaticMarkup(
			React.createElement(CbctHistogramPanel, { params: { ...DEFAULT_TUNER_PARAMS, useSoftKnee: true }, cursorHU: 1000 }),
		);
		assert.equal(histNullHtml.includes("REALTIME"), false);
		assert.equal(histNullHtml.includes("ПАРАМЕТРЫ КЛКТ"), false);
		assert.ok(histNullHtml.includes("Параметры КЛКТ"));
		assert.ok(histNullHtml.includes("В реальном времени"));
		assert.ok(histNullHtml.includes("Выкл. (линейно)"));
		assert.ok(histNullHtml.includes("text-[var(--palette-teal-300)]"));
		assert.ok(histNullHtml.includes("text-[var(--darkroom-warn)]"));
		assert.ok(histNullHtml.includes("text-[var(--darkroom-ok)]"));
		assert.ok(histNullHtml.includes("text-[var(--darkroom-info)]"));
		assert.ok(histNullHtml.includes("text-[var(--darkroom-violet)]"));
		assert.ok(histBoneHtml.includes("D2: Плотная губчатая"));
		assert.equal(HISTOGRAM_BANNED_RE.test(histNullHtml), false);

		const quickHtml = renderToStaticMarkup(React.createElement(StatusBlockQuickActions, { onClose: () => {} }));
		const telHtml = renderToStaticMarkup(React.createElement(StatusBlockTelephony, { status: buildStatus({ isMuted: true }), onClose: () => {} }));
		for (const html of [quickHtml, telHtml]) {
			assert.equal(RAW_STATUS_TW_RE.test(html), false);
			assert.equal(VAR_FALLBACK_RE.test(html), false);
		}
		assert.ok(quickHtml.includes("text-[var(--warn-fg)]") && quickHtml.includes("text-[var(--info-fg)]"));
		assert.ok(telHtml.includes("text-[var(--bad-fg)]") && telHtml.includes("text-[var(--ok-fg)]"));

		const shiftHtml = renderToStaticMarkup(
			React.createElement(CashShiftJournalView, {
				clinicName: "Тестовая клиника",
				initialShifts: [buildShift("pending", "closed"), buildShift("delivered", "open")],
			}),
		);
		assert.equal(shiftHtml.includes("text-amber-600"), false);
		assert.ok(shiftHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(shiftHtml.includes("ОФД: Ожидает"));

		// Verify thermal slip printClassName preserves dark AA ink on #ffffff (not Darkroom yellow)
		const shiftSrc = TSX_SOURCES.find((x) => x.relPath.endsWith("CashShiftJournalView.tsx"))?.source ?? "";
		assert.equal(
			shiftSrc.includes('printClassName: "text-[#92400e]"'),
			true,
			"Thermal slip pending OFD status must keep dark #92400e ink on white paper",
		);
		assert.equal(shiftSrc.includes('printClassName: "text-[#fbbf24]"'), false, "Dark yellow fails on white thermal slip");
	});
});
