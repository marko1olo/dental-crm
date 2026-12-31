/**
 * batch364RadDarkroomResidualAndViewerCss6G.test.tsx
 *
 * PostCSS AST + TypeScript AST + 11-theme WCAG 2.1 AA + live React 19 SSR suite for Batch 364:
 * 1. `viewerSessionAndNotes.css`, `viewerStudiesList.css`, `viewerToolbars.css`:
 *    PostCSS AST confirms 0 raw `#hex`, 0 `var(--*, ...)` fallbacks, 0 legacy slate `rgba(...)`,
 *    no new `!important`, and every `var(--...)` resolves in `:root` + all 11 live themes.
 * 2. All 10 migrated TSX files in `apps/web/src/components/radiology/`:
 *    TS AST confirms 0 raw Tailwind palette classes (`amber|emerald|rose|sky|cyan|blue|red|slate|gray`),
 *    0 ghost `var(--*, #hex)` fallbacks, and every `var(--...)` resolves cleanly.
 * 3. WCAG 2.1 AA (>= 4.5:1) matrix across Darkroom (`DARKROOM_TOKEN_SCOPE`) and all 11 live themes
 *    for `CtSelectorModalUI`, `CtSelectorLaunchModes`, `viewerStudiesList.css`, `viewerToolbars.css`,
 *    plus negative proof that Light Mode `--ink` fails AA on `--palette-graphite-900`.
 * 4. Live React 19 SSR renders verify darkroom scoping, semantic tokens, `text-current shrink-0`
 *    on badge/status icons, and zero raw Tailwind leakage across every migrated component.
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
import { DARKROOM_TOKEN_SCOPE } from "../components/imaging/darkroomTokens.js";
import type { CephalometricAnalysisResult, LandmarkMap } from "../components/orthodontics/cephalometricMath.js";
import { CephalometricMobileAccordion } from "../components/radiology/CephalometricReportTab.js";
import { CtSelectorModalUI } from "../components/radiology/ctSelectorModal/CtSelectorModalUI.js";
import { CtSelectorLaunchModes } from "../components/radiology/ctSelectorModal/sections/CtSelectorLaunchModes.js";
import { DirectRvgToothAssigner } from "../components/radiology/directRvgCapture/DirectRvgToothAssigner.js";
import { DirectRvgViewport } from "../components/radiology/directRvgCapture/DirectRvgViewport.js";
import { HotFolderIncomingQueueList } from "../components/radiology/hotFolderIntake/HotFolderIncomingQueueList.js";
import { CbctCompareToothChart } from "../components/radiology/mpr/compare/CbctCompareToothChart.js";
import { CbctV33dStlSubpanel } from "../components/radiology/mpr/modules/v33d/CbctV33dStlSubpanel.js";
import { CbctPanoramicCurvePanel } from "../components/radiology/mpr/panoramic/CbctPanoramicCurvePanel.js";
import { DEFAULT_PANO_CROSS_SECTION_CONFIG } from "../components/radiology/mpr/panoramic/cbctCrossSectionSeriesMath.js";
import { CbctMprGridMobileNav } from "../components/radiology/mpr/viewportsGrid/CbctMprGridMobileNav.js";
import { DEFAULT_RVG_FILTERS } from "../components/radiology/RvgFiltersToolbar.js";
import type { ThemeMode } from "../lib/themeClasses.js";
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

const VIEWER_CSS_FILES = [
	"styles/imagingStyles/viewer/viewerSessionAndNotes.css",
	"styles/imagingStyles/viewer/viewerStudiesList.css",
	"styles/imagingStyles/viewer/viewerToolbars.css",
] as const;

const PARSED_VIEWER_CSS = VIEWER_CSS_FILES.map((relPath) => ({
	relPath,
	root: postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath }),
}));

const MIGRATED_10_TSX = [
	"components/radiology/CephalometricReportTab.tsx",
	"components/radiology/ctSelectorModal/CtSelectorModalUI.tsx",
	"components/radiology/ctSelectorModal/sections/CtSelectorLaunchModes.tsx",
	"components/radiology/directRvgCapture/DirectRvgToothAssigner.tsx",
	"components/radiology/directRvgCapture/DirectRvgViewport.tsx",
	"components/radiology/DirectRvgViewportToolbar.tsx",
	"components/radiology/DirectRvgProjectionSelector.tsx",
	"components/radiology/rvgFilters/RvgHickToolbar.tsx",
	"components/radiology/hotFolderIntake/HotFolderIncomingQueueList.tsx",
	"components/radiology/mpr/compare/CbctCompareToothChart.tsx",
	"components/radiology/mpr/modules/v33d/CbctV33dStlSubpanel.tsx",
	"components/radiology/mpr/panoramic/CbctPanoramicCurvePanel.tsx",
	"components/radiology/mpr/viewportsGrid/CbctMprGridMobileNav.tsx",
] as const;

const TSX_SOURCES = MIGRATED_10_TSX.map((relPath) => ({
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

const RAW_HEX_RE = /#[0-9a-f]{3,8}\b/i;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const GHOST_VAR_HEX_RE = /var\(\s*--[\w-]+\s*,\s*#[0-9a-f]{3,8}\s*\)/i;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const RAW_TW_PALETTE_RE =
	/\b(?:bg|text|border|hover:bg|hover:border|hover:text)-(?:amber|emerald|rose|sky|cyan|blue|red|slate|gray)-\d{2,3}(?:\/\d+)?\b/;
const NOOP = () => undefined;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveDarkroomColor(expr: string, depth = 0): Rgba {
	assert.ok(depth <= 6, `Cyclic Darkroom token reference: ${expr}`);
	const trimmed = expr.trim();
	const m = /^var\(\s*(--[\w-]+)\s*\)$/.exec(trimmed);
	if (m?.[1]) {
		const tokenName = m[1];
		const local = DARKROOM_TOKEN_SCOPE[tokenName as `--${string}`];
		if (local) return resolveDarkroomColor(local, depth + 1);
		const rootTok = resolveToken(PARSED_TOKENS, tokenName, "light");
		assert.ok(rootTok, `Missing token ${tokenName} in DARKROOM_TOKEN_SCOPE / 01-tokens.css`);
		return parseColor(rootTok.value);
	}
	return parseColor(trimmed);
}

function scanTsStringLiterals(relPath: string, source: string, pattern: RegExp): string[] {
	const re = new RegExp(pattern.source, pattern.flags);
	const hits: string[] = [];
	const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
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

function assertIconsHaveCurrentShrink(label: string, html: string, excludeClass?: string): void {
	const svgs = (html.match(/<svg\b[^>]*>/g) ?? []).filter((tag) => !excludeClass || !tag.includes(excludeClass));
	assert.ok(svgs.length > 0, `${label} expected at least 1 SVG icon`);
	for (const tag of svgs) {
		assert.equal(
			tag.includes("text-current") && tag.includes("shrink-0"),
			true,
			`${label} SVG missing text-current shrink-0: ${tag}`,
		);
	}
}

const SAMPLE_CEPH_ANALYSIS: CephalometricAnalysisResult = {
	measurements: [
		{
			id: "SNA",
			nameRu: "SNA",
			category: "skeletal_sagittal",
			value: 82,
			unit: "deg",
			normMin: 80,
			normMax: 84,
			status: "normal",
			clinicalInterpretation: "Нормогнатия верхней челюсти",
		},
		{
			id: "SNB",
			nameRu: "SNB",
			category: "skeletal_sagittal",
			value: 86,
			unit: "deg",
			normMin: 78,
			normMax: 82,
			status: "deviation_high",
			clinicalInterpretation: "Прогнатия нижней челюсти",
		},
		{
			id: "ANB",
			nameRu: "ANB",
			category: "skeletal_sagittal",
			value: -1,
			unit: "deg",
			normMin: 1,
			normMax: 4,
			status: "deviation_low",
			clinicalInterpretation: "Скелетный класс III",
		},
		{
			id: "FMA",
			nameRu: "FMA",
			category: "skeletal_vertical",
			value: null,
			unit: "deg",
			normMin: 22,
			normMax: 28,
			status: "missing_landmarks",
			clinicalInterpretation: "Не хватает точек",
		},
	],
	placedCount: 1,
	totalCount: 16,
	isComplete: false,
	diagnosis: {
		skeletalClass: "I",
		skeletalClassRu: "Скелетный класс I",
		growthPattern: "neutral",
		growthPatternRu: "Нейтральный",
		summaryRu: "Сводка анализа",
	},
} as CephalometricAnalysisResult;

describe("Batch 364: Residual radiology darkroom debt & viewer CSS hygiene (6G)", () => {
	it("1. PostCSS AST: viewerSessionAndNotes, viewerStudiesList & viewerToolbars have 0 raw hex, 0 var fallbacks & 100% resolved tokens", () => {
		const violations: string[] = [];
		const unresolved: string[] = [];
		let toolbarsImportantCount = 0;

		for (const { relPath, root } of PARSED_VIEWER_CSS) {
			root.walkDecls((decl) => {
				const line = decl.source?.start?.line ?? 0;
				const loc = `${relPath}:${line} ${decl.prop}: ${decl.value}`;
				if (RAW_HEX_RE.test(decl.value)) violations.push(`raw-hex ${loc}`);
				if (VAR_FALLBACK_RE.test(decl.value)) violations.push(`var-fallback ${loc}`);
				if (decl.important) {
					if (relPath === "styles/imagingStyles/viewer/viewerToolbars.css" && line >= 14 && line <= 22) {
						toolbarsImportantCount += 1;
					} else {
						violations.push(`unexpected-important ${loc}`);
					}
				}
				for (const m of decl.value.matchAll(VAR_REF_RE)) {
					const tok = m[1];
					if (!tok) continue;
					if (!resolveToken(PARSED_TOKENS, tok, null)) unresolved.push(`${relPath}:${line} ${tok} (:root)`);
					for (const theme of ALL_11_THEMES) {
						if (!resolveToken(PARSED_TOKENS, tok, theme)) unresolved.push(`${relPath}:${line} ${tok} (${theme})`);
					}
				}
			});
		}

		assert.deepEqual(violations, [], `Viewer CSS hygiene violations:\n${violations.join("\n")}`);
		assert.deepEqual(unresolved, [], `Unresolved viewer CSS tokens:\n${unresolved.join("\n")}`);
		assert.equal(toolbarsImportantCount, 6, "Must not add new !important declarations to viewerToolbars.css (6 preexisting on lines 16-21)");

		// Negative controls for detectors
		assert.equal(RAW_HEX_RE.test("#f0b44c"), true);
		assert.equal(RAW_HEX_RE.test("#78d09a"), true);
		assert.equal(RAW_HEX_RE.test("#0b2426"), true);
		assert.equal(VAR_FALLBACK_RE.test("var(--amber, #f59e0b)"), true);
		assert.equal(VAR_FALLBACK_RE.test("var(--on-teal, #ffffff)"), true);
	});

	it("2. TS AST: all 10 radiology TSX files have 0 raw Tailwind palette classes, 0 ghost var(--*, #hex) & 100% resolved tokens", () => {
		const rawTwHits: string[] = [];
		const ghostHits: string[] = [];
		const unresolved: string[] = [];

		for (const { relPath, source } of TSX_SOURCES) {
			rawTwHits.push(...scanTsStringLiterals(relPath, source, RAW_TW_PALETTE_RE));
			ghostHits.push(...scanTsStringLiterals(relPath, source, GHOST_VAR_HEX_RE));
			const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
			const visit = (node: ts.Node): void => {
				if (
					ts.isStringLiteral(node) ||
					ts.isNoSubstitutionTemplateLiteral(node) ||
					ts.isTemplateHead(node) ||
					ts.isTemplateMiddle(node) ||
					ts.isTemplateTail(node)
				) {
					for (const m of node.text.matchAll(VAR_REF_RE)) {
						const tok = m[1];
						if (!tok) continue;
						if (tok in DARKROOM_TOKEN_SCOPE) continue;
						if (!resolveToken(PARSED_TOKENS, tok, null)) {
							unresolved.push(`${relPath} ${tok} (:root)`);
							continue;
						}
						for (const theme of ALL_11_THEMES) {
							if (!resolveToken(PARSED_TOKENS, tok, theme)) unresolved.push(`${relPath} ${tok} (${theme})`);
						}
					}
				}
				ts.forEachChild(node, visit);
			};
			visit(sf);
		}

		assert.deepEqual(rawTwHits, [], `Residual raw Tailwind palette classes:\n${rawTwHits.join("\n")}`);
		assert.deepEqual(ghostHits, [], `Residual ghost var(--*, #hex) fallbacks:\n${ghostHits.join("\n")}`);
		assert.deepEqual(unresolved, [], `Unresolved TSX CSS tokens:\n${unresolved.join("\n")}`);

		// Negative controls
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "bg-amber-500/15 text-amber-300";', RAW_TW_PALETTE_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "bg-slate-900/90 bg-emerald-950";', RAW_TW_PALETTE_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "bg-[var(--ghost,#0f1614)]";', GHOST_VAR_HEX_RE).length, 1);
		assert.equal(scanTsStringLiterals("ok.tsx", '// bg-amber-500\nconst c = "bg-[var(--warn-bg)]";', RAW_TW_PALETTE_RE).length, 0);
	});

	it("3. WCAG 2.1 AA >= 4.5:1 holds in Darkroom scope and across ALL 11 live themes with Light Mode negative proof", () => {
		const g900 = resolveDarkroomColor("var(--palette-graphite-900)");
		const g850 = resolveDarkroomColor("var(--palette-graphite-850)");
		const g800 = resolveDarkroomColor("var(--palette-graphite-800)");
		const g100 = resolveDarkroomColor("var(--palette-graphite-100)");
		const g200 = resolveDarkroomColor("var(--palette-graphite-200)");
		const g300 = resolveDarkroomColor("var(--palette-graphite-300)");
		const okFg = resolveDarkroomColor("var(--ok-fg)");
		const okBg = alphaOver(resolveDarkroomColor("var(--ok-bg)"), g800);
		const warnFg = resolveDarkroomColor("var(--warn-fg)");
		const warnBg = alphaOver(resolveDarkroomColor("var(--warn-bg)"), g800);
		const badFg = resolveDarkroomColor("var(--bad-fg)");
		const badBg = alphaOver(resolveDarkroomColor("var(--bad-bg)"), g800);
		const t200 = resolveDarkroomColor("var(--palette-teal-200)");
		const t300 = resolveDarkroomColor("var(--palette-teal-300)");
		const tealSurfaceOn800 = alphaOver(resolveDarkroomColor("var(--teal-surface)"), g800);
		const d1BgOn800 = alphaOver([56, 189, 248, 0.16], g800);

		const darkChecks: ReadonlyArray<readonly [string, Rgba, Rgba]> = [
			["ink/g900", g100, g900],
			["ink2/g800", g200, g800],
			["muted/g800", g300, g800],
			["muted/g900", g300, g900],
			["ok/ok-bg@g800", okFg, okBg],
			["warn/warn-bg@g800", warnFg, warnBg],
			["warn/warn-bg@g850", warnFg, alphaOver(resolveDarkroomColor("var(--warn-bg)"), g850)],
			["bad/bad-bg@g800", badFg, badBg],
			["t200/teal-surface@g800", t200, tealSurfaceOn800],
			["t300/g800", t300, g800],
			["D1 g100/skyTint@g800", g100, d1BgOn800],
		];
		for (const [label, fg, bg] of darkChecks) {
			const ratio = contrastRatio(fg, bg);
			assert.ok(ratio >= 4.5, `Darkroom ${label} = ${ratio.toFixed(2)}:1 < 4.5:1`);
		}

		// Theme-adaptive pairs across all 11 live themes (CtSelector, viewerToolbars, viewerStudiesList)
		const themePairs: ReadonlyArray<readonly [string, string]> = [
			["--info-fg", "--info-bg"],
			["--ok-fg", "--ok-bg"],
			["--warn-fg", "--warn-bg"],
			["--paper", "--info-fg"],
			["--paper", "--warn-fg"],
			["--ink", "--info-bg"],
			["--ink", "--warn-bg"],
			["--on-teal", "--teal-fill"],
		];
		for (const theme of ALL_11_THEMES) {
			const paper = parseColor(resolveToken(PARSED_TOKENS, "--paper", theme)!.value);
			for (const [fgTok, bgTok] of themePairs) {
				const fg = parseColor(resolveToken(PARSED_TOKENS, fgTok, theme)!.value);
				const rawBg = parseColor(resolveToken(PARSED_TOKENS, bgTok, theme)!.value);
				const bg = rawBg[3] < 1 ? alphaOver(rawBg, paper) : rawBg;
				const ratio = contrastRatio(fg, bg);
				assert.ok(ratio >= 4.5, `${theme}: ${fgTok} on ${bgTok} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
			if (theme === "dark" || theme === "oled") {
				const ink = parseColor(resolveToken(PARSED_TOKENS, "--ink", theme)!.value);
				const tealSoft = alphaOver(parseColor(resolveToken(PARSED_TOKENS, "--teal-soft", theme)!.value), paper);
				assert.ok(contrastRatio(ink, tealSoft) >= 4.5, `${theme}: viewerStudiesList --ink on --teal-soft < 4.5:1`);
			}
		}

		// Negative control: Light Mode --ink fails AA on --palette-graphite-900 without DARKROOM_TOKEN_SCOPE
		const lightInk = parseColor(resolveToken(PARSED_TOKENS, "--ink", "light")!.value);
		assert.ok(contrastRatio(lightInk, g900) < 4.5);
	});

	it("4. Live React 19 SSR renders verify darkroom scopes, semantic tokens & zero raw Tailwind palette leakage", () => {
		// CephalometricMobileAccordion
		const landmarks: LandmarkMap = { S: { x: 10, y: 10 } };
		const cephHtml = renderToStaticMarkup(
			React.createElement(CephalometricMobileAccordion, {
				analysis: SAMPLE_CEPH_ANALYSIS,
				landmarks,
				activeTargetKey: "S",
				onSelectTargetKey: NOOP,
			}),
		);
		assert.ok(cephHtml.includes('data-radiology-darkroom="true"'));
		assert.ok(cephHtml.includes("--paper:var(--palette-graphite-900)"));
		assert.ok(cephHtml.includes("min-h-[44px]"));
		assert.ok(cephHtml.includes("Таблица расчётов углов (Steiner, Tweed, Downs, McNamara) и 16 точек"));
		assert.ok(cephHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)]"));
		assert.ok(cephHtml.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)]"));
		assert.ok(cephHtml.includes("bg-[var(--teal-surface)] text-[var(--palette-teal-200)]"));
		assert.ok(cephHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)]"));
		assert.equal(RAW_TW_PALETTE_RE.test(cephHtml), false, `Raw TW leaked in CephalometricMobileAccordion: ${cephHtml}`);
		assertIconsHaveCurrentShrink("CephalometricMobileAccordion", cephHtml);

		// CtSelectorModalUI + CtSelectorLaunchModes
		const ctModalHtml = renderToStaticMarkup(
			React.createElement(CtSelectorModalUI, {
				isOpen: true,
				onClose: NOOP,
				onOpenCtStudy: NOOP,
			}),
		);
		assert.ok(ctModalHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)]"));
		assert.equal(RAW_TW_PALETTE_RE.test(ctModalHtml), false, `Raw TW leaked in CtSelectorModalUI: ${ctModalHtml}`);

		for (const mode of ["crm_window", "standalone_window", "external_app"] as const) {
			const modesHtml = renderToStaticMarkup(
				React.createElement(CtSelectorLaunchModes, {
					launchMode: mode,
					setLaunchMode: NOOP,
					isDesktop: false,
					selectedViewerId: "radiant",
					setSelectedViewerId: NOOP,
				}),
			);
			assert.equal(RAW_TW_PALETTE_RE.test(modesHtml), false, `Raw TW leaked in CtSelectorLaunchModes(${mode}): ${modesHtml}`);
			assertIconsHaveCurrentShrink(
				`CtSelectorLaunchModes(${mode})`,
				modesHtml,
				mode === "external_app" ? "lucide-chevron-down" : undefined,
			);
			if (mode === "standalone_window") {
				assert.ok(modesHtml.includes("bg-[var(--info-fg)] text-[var(--paper)]"));
			}
			if (mode === "external_app") {
				assert.ok(modesHtml.includes("bg-[var(--warn-fg)] text-[var(--paper)]"));
				assert.ok(modesHtml.includes("bg-[var(--warn-bg)] border border-[var(--warn-border)]"));
			}
		}

		// DirectRvgToothAssigner
		const assignerHtml = renderToStaticMarkup(
			React.createElement(DirectRvgToothAssigner, {
				selectedTeeth: ["16"],
				onToothToggle: NOOP,
				onSelectTeeth: NOOP,
				primaryTooth: "16",
				primaryToothName: "Зуб 16",
				projectionType: "periapical",
				onSelectProjectionType: NOOP,
				patientCategory: "adult",
				onChangePatientCategory: NOOP,
				anatomicalZone: "molar",
				onChangeAnatomicalZone: NOOP,
				clinicalNotes: "",
				onChangeClinicalNotes: NOOP,
				capturedImage: "data:image/png;base64,AAAA",
				sensorStatus: "ready",
				isSensorDetected: true,
			}),
		);
		assert.ok(assignerHtml.includes('data-radiology-darkroom="true"'));
		assert.ok(assignerHtml.includes("--bg:var(--palette-graphite-950)"));
		assert.equal(RAW_TW_PALETTE_RE.test(assignerHtml), false, `Raw TW leaked in DirectRvgToothAssigner: ${assignerHtml}`);

		// DirectRvgViewport (not_detected & ready)
		for (const sensorStatus of ["not_detected", "ready"] as const) {
			const vpHtml = renderToStaticMarkup(
				React.createElement(DirectRvgViewport, {
					modalId: "rvg-364",
					sensorStatus,
					acquisitionProgress: 0,
					capturedImage: null,
					selectedTeeth: [],
					projectionType: "periapical",
					panZoom: {
						zoom: 1,
						rotation: 0,
						pan: { x: 0, y: 0 },
						flipH: false,
						flipV: false,
						isDragging: false,
						handleZoomIn: NOOP,
						handleZoomOut: NOOP,
						handleRotateCw: NOOP,
						handleRotateCcw: NOOP,
						handleToggleFlipH: NOOP,
						handleToggleFlipV: NOOP,
						handleResetTransform: NOOP,
						handleMouseDown: NOOP,
						handleMouseMove: NOOP,
						handleMouseUp: NOOP,
						handleWheel: NOOP,
						handleTouchStart: NOOP,
						handleTouchMove: NOOP,
						handleTouchEnd: NOOP,
					},
					filters: DEFAULT_RVG_FILTERS,
					onFiltersChange: NOOP,
					activePresetId: "standard",
					onSelectPresetId: NOOP,
					isSplitCompare: false,
					onToggleSplitCompare: NOOP,
					canvasRef: { current: null },
					isWebGL: false,
					isDragOver: false,
					onViewportDragOver: NOOP,
					onViewportDragLeave: NOOP,
					onViewportDrop: NOOP,
					onTriggerCapture: NOOP,
					onUploadClick: NOOP,
					onLoadDemo: NOOP,
					isDemo: false,
					cssFilterStyle: "none",
				}),
			);
			assert.ok(vpHtml.includes('data-radiology-darkroom="true"'));
			assert.equal(RAW_TW_PALETTE_RE.test(vpHtml), false, `Raw TW leaked in DirectRvgViewport(${sensorStatus}): ${vpHtml}`);
			if (sensorStatus === "not_detected") {
				assert.ok(vpHtml.includes("bg-[var(--warn-bg)]"));
				assert.ok(vpHtml.includes("text-[var(--warn-fg)]"));
			}
		}

		// HotFolderIncomingQueueList (empty & populated fresh with match)
		const hfiEmptyHtml = renderToStaticMarkup(
			React.createElement(HotFolderIncomingQueueList, {
				items: [],
				activeItemId: undefined,
				onSelectItem: NOOP,
				onDropFile: NOOP,
				isDragOver: false,
				setIsDragOver: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(hfiEmptyHtml), false);

		const hfiFullHtml = renderToStaticMarkup(
			React.createElement(HotFolderIncomingQueueList, {
				items: [
					{
						id: "hf-1",
						filename: "rvg_16.dcm",
						source: "ezdent",
						sourceLabel: "RVG",
						folderPath: "C:\\Incoming",
						detectedModality: "intraoral_rvg",
						modalityLabel: "Прицельный",
						detectedTeeth: ["16"],
						sizeBytes: 1024,
						sizeFormatted: "1 КБ",
						timestampIso: new Date().toISOString(),
						relativeTime: "только что",
						imageUrl: "",
						status: "new",
						isFresh: true,
						patientMatch: {
							patientId: "p-1",
							patientName: "Пациент Тестовый",
							cardNumber: "101",
							confidence: 98,
						},
						metadata: { kv: 65, ma: 7, exposureSec: 0.08, pixelSpacingMm: 0.035, apparatusModel: "RVG" },
					},
				],
				activeItemId: "hf-1",
				onSelectItem: NOOP,
				onDropFile: NOOP,
				isDragOver: false,
				setIsDragOver: NOOP,
			}),
		);
		assert.ok(hfiFullHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)]"));
		assert.ok(hfiFullHtml.includes("text-[var(--ok-fg)]"));
		assert.equal(RAW_TW_PALETTE_RE.test(hfiFullHtml), false, `Raw TW leaked in HotFolderIncomingQueueList: ${hfiFullHtml}`);

		// CbctCompareToothChart, CbctV33dStlSubpanel, CbctPanoramicCurvePanel, CbctMprGridMobileNav
		const chartHtml = renderToStaticMarkup(
			React.createElement(CbctCompareToothChart, {
				displacements: new Map(),
				selectedToothFdi: null,
				onSelectTooth: NOOP,
			}),
		);
		assert.ok(chartHtml.includes("bg-[var(--warn-fg)]"));
		assert.ok(chartHtml.includes("bg-[var(--bad-fg)]"));
		assert.equal(RAW_TW_PALETTE_RE.test(chartHtml), false);

		const stlHtml = renderToStaticMarkup(
			React.createElement(CbctV33dStlSubpanel, {
				volume: null,
				defaultJaw: "mandible",
				showContoursOnMpr: false,
				onToggleContoursOnMpr: NOOP,
				onRegistered: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(stlHtml), false);

		const panoHtml = renderToStaticMarkup(
			React.createElement(CbctPanoramicCurvePanel, {
				crossSectionConfig: DEFAULT_PANO_CROSS_SECTION_CONFIG,
				onChangeCrossSectionConfig: NOOP,
				centerArcMm: null,
				totalArcLengthMm: null,
				archCurve: {
					id: "arch-364",
					jawType: "mandible",
					anchors: [],
					splinePointsMm: [],
					totalArcLengthMm: 0,
					focalTroughThicknessMm: 6.5,
					isSmallFov: true,
					archAbstainReasonsRu: ["Проверьте край дуги"],
				},
			}),
		);
		assert.ok(panoHtml.includes("border-[var(--warn-border)] bg-[var(--warn-bg)]"));
		assert.ok(panoHtml.includes("text-[var(--warn-fg)]"));
		assert.equal(RAW_TW_PALETTE_RE.test(panoHtml), false);

		const mobileNavHtml = renderToStaticMarkup(
			React.createElement(CbctMprGridMobileNav, {
				mobileActiveTab: "axial",
				studioMode: "diagnostic",
				onSelectMobileTab: NOOP,
				onSelectStudioMode: NOOP,
				isTrgFovLimited: true,
				isTmjFovLimited: true,
			}),
		);
		assert.ok(mobileNavHtml.includes('data-testid="cbct-mobile-tab-trg-fov-dot"'));
		assert.ok(mobileNavHtml.includes('data-testid="cbct-mobile-tab-tmj-fov-dot"'));
		assert.ok(mobileNavHtml.includes("bg-[var(--warn-fg)]"));
		assert.equal(RAW_TW_PALETTE_RE.test(mobileNavHtml), false);
	});
});
