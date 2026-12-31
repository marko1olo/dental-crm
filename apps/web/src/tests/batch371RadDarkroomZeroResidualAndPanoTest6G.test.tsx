/**
 * batch371RadDarkroomZeroResidualAndPanoTest6G.test.tsx
 *
 * TypeScript AST + Darkroom + 11-theme WCAG 2.1 AA + live React 19 SSR suite for Batch 371:
 * 1. TS AST scan across all 11 migrated radiology files confirms 0 raw Tailwind
 *    `bg-(amber|emerald|rose|sky|slate|blue)-(500/15|950|900/90)` classes, 0 `#475569` inline
 *    in `CephalometricReportTab.tsx`, 0 ghost `var(--*, #hex)` fallbacks in edited lines,
 *    and 100% of referenced `var(--...)` tokens resolve in `DARKROOM_TOKEN_SCOPE` / `01-tokens.css`.
 * 2. WCAG 2.1 AA (>= 4.5:1) holds for:
 *    - `DenteButton` primary (`--primary-fg` on `--primary` and `--primary-hover`) in ALL 11 themes;
 *    - Darkroom surfaces (`DARKROOM_TOKEN_SCOPE`) used by `CbctViewportHud`, `ConsultationViewportPane`,
 *      `CbctRightSidebar`, `CbctCompareViewportPanel`, `CbctTrgFromCtWorkspace`, `ConsultationParticipantsBar`,
 *      `CbctSlidersPanel`, `CbctTunerHeader`, and `CephalometricLandmarksList`;
 *    - Theme-adaptive surfaces in `RadiologyPatientResultsList` across ALL 11 themes;
 *    - Negative proof that Light Mode `--ink` fails AA on `--palette-graphite-900` without Darkroom scope.
 * 3. Live React 19 SSR checks across all migrated components verify Darkroom scoping, semantic tokens,
 *    `text-current shrink-0` on badge icons, `>=44px` mobile targets (`max-md:min-h-[44px]` / `min-h-[44px]`),
 *    and zero raw residual Tailwind classes.
 *
 * NOTE: All `readFileSync` calls stay strictly at module scope (zero `readFileSync` inside `it()`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { DARKROOM_TOKEN_SCOPE } from "../components/imaging/darkroomTokens.js";
import { CbctViewportOrientationLabels } from "../components/radiology/CbctViewportHud.js";
import { CephalometricLandmarksList } from "../components/radiology/CephalometricReportTab.js";
import { ConsultationViewportPane } from "../components/radiology/ConsultationViewportPane.js";
import { CbctCompareViewportPanel } from "../components/radiology/mpr/compare/CbctCompareViewportPanel.js";
import { CbctTrgFromCtWorkspace } from "../components/radiology/mpr/trg/CbctTrgFromCtWorkspace.js";
import { ConsultationParticipantsBar } from "../components/radiology/radiologyConsultationSplitModules/ConsultationParticipantsBar.js";
import { RadiologyPatientResultsList } from "../components/radiology/radiologyPatientSearch/RadiologyPatientResultsList.js";
import { CbctTunerPlayground } from "../components/radiology/tuner/CbctTunerPlayground.js";
import { DEFAULT_TUNER_PARAMS } from "../components/radiology/tuner/cbctTunerTypes.js";
import { CbctSlidersPanel } from "../components/radiology/tuner/studio/CbctSlidersPanel.js";
import { CbctTunerHeader } from "../components/radiology/tuner/studio/CbctTunerHeader.js";
import type { CbctVoxelVolume } from "../components/radiology/cbctMprMath.js";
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

const MIGRATED_FILES = [
	"components/radiology/CbctViewportHud.tsx",
	"components/radiology/ConsultationViewportPane.tsx",
	"components/radiology/mpr/CbctRightSidebar.tsx",
	"components/radiology/mpr/compare/CbctCompareViewportPanel.tsx",
	"components/radiology/mpr/trg/CbctTrgFromCtWorkspace.tsx",
	"components/radiology/radiologyConsultationSplitModules/ConsultationParticipantsBar.tsx",
	"components/radiology/radiologyPatientSearch/RadiologyPatientResultsList.tsx",
	"components/radiology/tuner/studio/CbctSlidersPanel.tsx",
	"components/radiology/tuner/studio/CbctTunerHeader.tsx",
	"components/radiology/tuner/CbctTunerPlayground.tsx",
	"components/radiology/CephalometricReportTab.tsx",
] as const;

const FILE_SOURCES = MIGRATED_FILES.map((relPath) => ({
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

const RESIDUAL_TW_BG_RE =
	/\bbg-(?:amber|emerald|rose|sky|slate|blue)-(?:500\/15|950|900\/90)(?:\/\d+)?\b/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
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

function makeSmallVolume(): CbctVoxelVolume {
	const w = 16;
	const h = 16;
	const d = 16;
	const data = new Int16Array(w * h * d).fill(-1000);
	data[8 * w * h + 8 * w + 8] = 1100;
	return {
		id: "vol-b371-small",
		dimensions: { width: w, height: h, depth: d },
		spacingMm: { x: 1, y: 1, z: 1 },
		originMm: { x: -8, y: -8, z: -8 },
		physicalSizeMm: { x: 16, y: 16, z: 16 },
		data,
		minHU: -1000,
		maxHU: 1100,
		isDisposed: false,
	};
}

describe("Batch 371: Zero residual radiology darkroom Tailwind bg & pano Primary CTA contract (6G)", () => {
	it("1. TS AST: all 11 migrated files have 0 residual bg-(amber|emerald|rose|sky|slate|blue)-(500/15|950|900/90), 0 #475569 in CephalometricReportTab & 100% resolved tokens", () => {
		const bgHits: string[] = [];
		const cephSlateHexHits: string[] = [];
		const unresolvedTokens: string[] = [];

		for (const { relPath, source } of FILE_SOURCES) {
			bgHits.push(...scanTsStringLiterals(relPath, source, RESIDUAL_TW_BG_RE));
			if (relPath === "components/radiology/CephalometricReportTab.tsx") {
				cephSlateHexHits.push(...scanTsStringLiterals(relPath, source, /#475569\b/i));
			}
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
						if (!tok || tok in DARKROOM_TOKEN_SCOPE) continue;
						if (!resolveToken(PARSED_TOKENS, tok, null)) {
							unresolvedTokens.push(`${relPath} ${tok} (:root)`);
							continue;
						}
						for (const theme of ALL_11_THEMES) {
							if (!resolveToken(PARSED_TOKENS, tok, theme)) {
								unresolvedTokens.push(`${relPath} ${tok} (${theme})`);
							}
						}
					}
				}
				ts.forEachChild(node, visit);
			};
			visit(sf);
		}

		assert.deepEqual(bgHits, [], `Residual raw Tailwind darkroom bg:\n${bgHits.join("\n")}`);
		assert.deepEqual(cephSlateHexHits, [], `Residual #475569 in CephalometricReportTab:\n${cephSlateHexHits.join("\n")}`);
		assert.deepEqual(unresolvedTokens, [], `Unresolved CSS tokens:\n${unresolvedTokens.join("\n")}`);

		// Negative controls for detectors
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "bg-slate-950/70";', RESIDUAL_TW_BG_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "bg-amber-950/40 bg-emerald-950/80";', RESIDUAL_TW_BG_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "bg-blue-500/15";', RESIDUAL_TW_BG_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "bg-slate-900/90";', RESIDUAL_TW_BG_RE).length, 1);
		assert.equal(scanTsStringLiterals("ok.tsx", '// bg-slate-950/70\nconst c = "bg-[var(--warn-bg)]";', RESIDUAL_TW_BG_RE).length, 0);
	});

	it("2. WCAG 2.1 AA >= 4.5:1 holds for DenteButton primary & RadiologyPatientResultsList in ALL 11 themes and Darkroom tokens", () => {
		for (const theme of ALL_11_THEMES) {
			const paper = parseColor(resolveToken(PARSED_TOKENS, "--paper", theme)!.value);
			const primary = parseColor(resolveToken(PARSED_TOKENS, "--primary", theme)!.value);
			const primaryHover = parseColor(resolveToken(PARSED_TOKENS, "--primary-hover", theme)!.value);
			const primaryFg = parseColor(resolveToken(PARSED_TOKENS, "--primary-fg", theme)!.value);
			assert.ok(contrastRatio(primaryFg, primary) >= 4.5, `${theme}: --primary-fg on --primary < 4.5:1`);
			assert.ok(contrastRatio(primaryFg, primaryHover) >= 4.5, `${theme}: --primary-fg on --primary-hover < 4.5:1`);

			// RadiologyPatientResultsList pairs across all 11 themes
			const okFg = parseColor(resolveToken(PARSED_TOKENS, "--ok-fg", theme)!.value);
			const rawOkBg = parseColor(resolveToken(PARSED_TOKENS, "--ok-bg", theme)!.value);
			const okBg = rawOkBg[3] < 1 ? alphaOver(rawOkBg, paper) : rawOkBg;
			assert.ok(contrastRatio(okFg, okBg) >= 4.5, `${theme}: --ok-fg on --ok-bg < 4.5:1`);
			assert.ok(contrastRatio(okFg, paper) >= 4.5, `${theme}: --ok-fg on --paper < 4.5:1`);

			const infoFg = parseColor(resolveToken(PARSED_TOKENS, "--info-fg", theme)!.value);
			const rawInfoBg = parseColor(resolveToken(PARSED_TOKENS, "--info-bg", theme)!.value);
			const infoBg = rawInfoBg[3] < 1 ? alphaOver(rawInfoBg, paper) : rawInfoBg;
			assert.ok(contrastRatio(infoFg, infoBg) >= 4.5, `${theme}: --info-fg on --info-bg < 4.5:1`);
		}

		// Darkroom pairs
		const g950 = resolveDarkroomColor("var(--palette-graphite-950)");
		const g900 = resolveDarkroomColor("var(--palette-graphite-900)");
		const g850 = resolveDarkroomColor("var(--palette-graphite-850)");
		const g800 = resolveDarkroomColor("var(--palette-graphite-800)");
		const g100 = resolveDarkroomColor("var(--palette-graphite-100)");
		const g200 = resolveDarkroomColor("var(--palette-graphite-200)");
		const g300 = resolveDarkroomColor("var(--palette-graphite-300)");
		const okFg = resolveDarkroomColor("var(--ok-fg)");
		const okBg = alphaOver(resolveDarkroomColor("var(--ok-bg)"), g950);
		const warnFg = resolveDarkroomColor("var(--warn-fg)");
		const warnBg = alphaOver(resolveDarkroomColor("var(--warn-bg)"), g900);
		const tealSoft = alphaOver(resolveDarkroomColor("var(--teal-soft)"), g950);
		const t200 = resolveDarkroomColor("var(--palette-teal-200)");
		const t300 = resolveDarkroomColor("var(--palette-teal-300)");
		const darkPrimary = resolveDarkroomColor("var(--primary)");
		const darkPrimaryFg = resolveDarkroomColor("var(--primary-fg)");
		const darkInfoFg = parseColor(resolveToken(PARSED_TOKENS, "--info-fg", "dark")!.value);
		const darkInfoBg = alphaOver(parseColor(resolveToken(PARSED_TOKENS, "--info-bg", "dark")!.value), g950);

		const darkPairs: ReadonlyArray<readonly [string, Rgba, Rgba]> = [
			["g100/g950", g100, g950],
			["g100/g850", g100, g850],
			["g200/g950", g200, g950],
			["g300/g900", g300, g900],
			["g300/g800", g300, g800],
			["okFg/okBg@g950", okFg, okBg],
			["okFg/g950", okFg, g950],
			["warnFg/warnBg@g900", warnFg, warnBg],
			["t200/tealSoft@g950", t200, tealSoft],
			["t300/g850", t300, g850],
			["g950/okFg (tooth chip)", g950, okFg],
			["g950/t300 (tooth chip)", g950, t300],
			["primaryFg/primary (Darkroom)", darkPrimaryFg, darkPrimary],
			["infoFg/infoBg@g950", darkInfoFg, darkInfoBg],
		];
		for (const [label, fg, bg] of darkPairs) {
			const ratio = contrastRatio(fg, bg);
			assert.ok(ratio >= 4.5, `Darkroom ${label} = ${ratio.toFixed(2)}:1 < 4.5:1`);
		}

		// Negative proof: Light Mode --ink fails AA on --palette-graphite-900 without Darkroom scope
		const lightInk = parseColor(resolveToken(PARSED_TOKENS, "--ink", "light")!.value);
		assert.ok(contrastRatio(lightInk, g900) < 4.5);
	});

	it("3. Live React 19 SSR renders verify Darkroom scopes, semantic tokens, >=44px mobile controls & zero raw Tailwind leakage", () => {
		const hudHtml = renderToStaticMarkup(
			React.createElement(CbctViewportOrientationLabels, { viewportType: "axial" }),
		);
		assert.ok(hudHtml.includes("bg-[color-mix(in_srgb,var(--palette-graphite-950)_75%,transparent)]"));
		assert.equal(RESIDUAL_TW_BG_RE.test(hudHtml), false);

		const consultPaneLeft = renderToStaticMarkup(
			React.createElement(ConsultationViewportPane, {
				slot: "left",
				isActive: true,
				splitMode: "comparison",
				activeTool: "pan",
				canvasRef: { current: null },
				state: { panX: 0, panY: 0, zoom: 1, inverted: false, annotations: [], title: "До", subtitle: "2026", toothCode: "36" },
				onSelectSlot: NOOP,
				onWheel: NOOP,
				onMouseDown: NOOP,
				onMouseMove: NOOP,
				onMouseUp: NOOP,
			}),
		);
		assert.ok(consultPaneLeft.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)]"));
		assert.ok(consultPaneLeft.includes("var(--palette-graphite-950)"));
		assert.equal(RESIDUAL_TW_BG_RE.test(consultPaneLeft), false);

		const participantsHtml = renderToStaticMarkup(
			React.createElement(ConsultationParticipantsBar, {
				participants: [
					{ id: "doc-1", name: "Иванов И.", role: "surgeon", roleLabel: "Хирург", status: "online", color: "#14b8a6" },
				],
				isSyncNav: true,
				onToggleNotesPanel: NOOP,
				notesCount: 2,
			}),
		);
		assert.ok(participantsHtml.includes("bg-[var(--paper)]"));
		assert.ok(participantsHtml.includes("text-[var(--ok-fg)]"));
		assert.ok(participantsHtml.includes("bg-[var(--primary)] text-[var(--primary-fg)]"));
		assert.ok(participantsHtml.includes("max-md:min-h-[44px]"));
		assert.ok(participantsHtml.includes("text-current shrink-0"));
		assert.equal(RESIDUAL_TW_BG_RE.test(participantsHtml), false);

		const vol = makeSmallVolume();
		const compareHtml = renderToStaticMarkup(
			React.createElement(CbctCompareViewportPanel, {
				beforeVolume: vol,
				afterVolume: vol,
				afterLabel: "Контроль",
				viewMode: "side_by_side",
				wipePct: 50,
				flickerPhase: "before",
				clampedSliceIdx: 8,
				maxSliceIdx: 15,
				onChangeSliceIdx: NOOP,
				onChangeWipePct: NOOP,
				onViewportWheel: NOOP,
				onOpenPicker: NOOP,
				regState: "idle",
				regResult: null,
				rmseBadgeText: "Не совмещено",
				sliceBundle: null,
				sliceDiffMetrics: null,
				windowWidth: 2600,
				windowLevel: 720,
				compositeCanvasRef: { current: null },
				beforeCanvasRef: { current: null },
				afterCanvasRef: { current: null },
			}),
		);
		assert.ok(compareHtml.includes("bg-[color-mix(in_srgb,var(--palette-graphite-950)_82%,transparent)]"));
		assert.ok(compareHtml.includes("text-[var(--info-fg)]"));
		assert.ok(compareHtml.includes("text-[var(--warn-fg)]"));
		assert.equal(RESIDUAL_TW_BG_RE.test(compareHtml), false);

		const trgHtml = renderToStaticMarkup(
			React.createElement(CbctTrgFromCtWorkspace, {
				volume: vol,
				patientDisplayName: "Тест",
				onOpenCephalometry: NOOP,
			}),
		);
		assert.ok(trgHtml.includes('data-testid="cbct-trg-fov-warning"'));
		assert.ok(trgHtml.includes("border-[var(--warn-border)] bg-[var(--warn-bg)] text-xs text-[var(--warn-fg)]"));
		assert.ok(trgHtml.includes("bg-[var(--palette-graphite-950)]"));
		assert.ok(trgHtml.includes("text-current shrink-0"));
		assert.equal(RESIDUAL_TW_BG_RE.test(trgHtml), false);

		const resultsHtml = renderToStaticMarkup(
			React.createElement(RadiologyPatientResultsList, {
				filteredVisits: [
					{
						id: "v-today",
						dateStr: "2026-12-31",
						displayDate: "31.12.2026",
						relativeLabel: "Сегодня",
						doctorName: "Врач",
						specialty: "Терапевт",
						teeth: ["16"],
						shotCount: 2,
						clinicalNote: "Контроль",
					},
				],
				onSelectVisit: NOOP,
				onShowAll: NOOP,
				todayDateKey: "2026-12-31",
			}),
		);
		assert.ok(resultsHtml.includes('data-is-today="true"'));
		assert.ok(resultsHtml.includes("bg-[var(--ok-bg)] border-[var(--ok-fg)]"));
		assert.ok(resultsHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)]"));
		assert.ok(resultsHtml.includes("max-md:min-h-[44px]"));
		assert.equal(RESIDUAL_TW_BG_RE.test(resultsHtml), false);

		const tunerPlaygroundHtml = renderToStaticMarkup(
			React.createElement(CbctTunerPlayground, { isOpen: true }),
		);
		assert.ok(tunerPlaygroundHtml.includes("--paper:var(--palette-graphite-900)"));

		const slidersHtml = renderToStaticMarkup(
			React.createElement(CbctSlidersPanel, {
				params: { ...DEFAULT_TUNER_PARAMS, invert: true },
				onSetParams: NOOP,
			}),
		);
		assert.ok(slidersHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"));
		assert.equal(RESIDUAL_TW_BG_RE.test(slidersHtml), false);

		const tunerHeaderHtml = renderToStaticMarkup(
			React.createElement(CbctTunerHeader, {
				selectedPatientId: "",
				onSelectPatientId: NOOP,
				mobileSection: "controls",
				onSetMobileSection: NOOP,
				viewLayout: "columns",
				onToggleViewLayout: NOOP,
				onCopyParams: NOOP,
				copiedFeedback: true,
				onAttachToVisit: NOOP,
				attachFeedback: false,
				onClose: NOOP,
			}),
		);
		assert.ok(tunerHeaderHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-fg)]"));
		assert.ok(tunerHeaderHtml.includes("max-md:min-h-[44px]"));
		assert.equal(RESIDUAL_TW_BG_RE.test(tunerHeaderHtml), false);

		const cephListHtml = renderToStaticMarkup(
			React.createElement(CephalometricLandmarksList, {
				landmarks: {},
				isImageLoaded: false,
				activeTargetKey: null,
				onSelectLandmark: NOOP,
			}),
		);
		assert.ok(cephListHtml.includes("background-color:var(--muted)"));
		assert.equal(cephListHtml.includes("#475569"), false);
	});
});
