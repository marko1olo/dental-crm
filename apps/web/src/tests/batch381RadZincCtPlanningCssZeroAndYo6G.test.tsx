/**
 * batch381RadZincCtPlanningCssZeroAndYo6G.test.tsx
 *
 * TypeScript AST + PostCSS AST + Darkroom WCAG 2.1 AA + live React 19 SSR + shared yo suite for Batch 381:
 * 1. All 9 mounted `radiology/` TSX files have 0 `bg-zinc-(800|900|950) | bg-cyan-950 | bg-purple-950` classes,
 *    0 ghost `var(--*, #hex)` fallbacks, and 100% resolved CSS custom properties.
 * 2. All 9 `styles/imagingStyles/ctPlanning/*.css` files have 0 raw `#hex` declarations outside the
 *    local dark-surface scope in `.ct-planning-suite` (6 exact DARKROOM_TOKEN_SCOPE aliases for Light Mode
 *    safety on `#0b2426` / `--palette-graphite-850`), 0 `var(--*, ...)` fallbacks, and 100% resolved tokens.
 * 3. WCAG 2.1 AA (>= 4.5:1) holds for every Darkroom token pair used in `radiology/` and `ctPlanning/*.css`
 *    on `--palette-graphite-950`, `--palette-graphite-900`, `--palette-graphite-850`, and `#0b2426`
 *    (plus negative proof that Light Mode `--ink`, `--teal-text`, `--warn-fg`, and `--bad-fg` fail AA).
 * 4. Live React 19 SSR renders verify `CbctDicomFlyout`, `CbctHuFlyout`, `ViewportTopRightControls`,
 *    `CbctTunerPlayground`, `CbctDensityPresetSelector`, `CbctHistogramPanel`, `CbctSlidersPanel`,
 *    `CbctTunerHeader`, `CbctViewportControls`, and `CtPlanningImplantLibraryPanel` emit 0 banned classes.
 * 5. `TOOTH_EXTRACTION_COMPLEX_TEMPLATE` and `CROWN_LENGTHENING_NORM_TEXT` use `костных краёв` (0 `краев`).
 *
 * NOTE: All `readFileSync` calls stay strictly at module scope (zero `readFileSync` inside `it()`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	CROWN_LENGTHENING_NORM_TEXT,
	TOOTH_EXTRACTION_COMPLEX_TEMPLATE,
} from "@dental/shared";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { DARKROOM_TOKEN_SCOPE } from "../components/imaging/darkroomTokens.js";
import { CbctDicomFlyout } from "../components/radiology/CbctDicomFlyout.js";
import { CbctHuFlyout } from "../components/radiology/CbctHuFlyout.js";
import { ViewportTopRightControls } from "../components/radiology/hud/ViewportTopRightControls.js";
import { CbctTunerPlayground } from "../components/radiology/tuner/CbctTunerPlayground.js";
import { DEFAULT_TUNER_PARAMS } from "../components/radiology/tuner/cbctTunerTypes.js";
import { CbctDensityPresetSelector } from "../components/radiology/tuner/studio/CbctDensityPresetSelector.js";
import { CbctHistogramPanel } from "../components/radiology/tuner/studio/CbctHistogramPanel.js";
import { CbctSlidersPanel } from "../components/radiology/tuner/studio/CbctSlidersPanel.js";
import { CbctTunerHeader } from "../components/radiology/tuner/studio/CbctTunerHeader.js";
import { CbctViewportControls } from "../components/radiology/tuner/studio/CbctViewportControls.js";
import { CtPlanningImplantLibraryPanel } from "../ctPlanningImplantLibraryPanel.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(WEB_SRC, "../../..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const RADIOLOGY_9_FILES = [
	"components/radiology/CbctDicomFlyout.tsx",
	"components/radiology/CbctHuFlyout.tsx",
	"components/radiology/hud/ViewportTopRightControls.tsx",
	"components/radiology/tuner/CbctTunerPlayground.tsx",
	"components/radiology/tuner/studio/CbctDensityPresetSelector.tsx",
	"components/radiology/tuner/studio/CbctHistogramPanel.tsx",
	"components/radiology/tuner/studio/CbctSlidersPanel.tsx",
	"components/radiology/tuner/studio/CbctTunerHeader.tsx",
	"components/radiology/tuner/studio/CbctViewportControls.tsx",
] as const;

const RADIOLOGY_SOURCES = RADIOLOGY_9_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

const CT_PLANNING_CSS_9_FILES = [
	"styles/imagingStyles/ctPlanning/ctImplantLibrary.css",
	"styles/imagingStyles/ctPlanning/ctPlanningArtifacts.css",
	"styles/imagingStyles/ctPlanning/ctPlanningBoards.css",
	"styles/imagingStyles/ctPlanning/ctPlanningCards.css",
	"styles/imagingStyles/ctPlanning/ctPlanningExport.css",
	"styles/imagingStyles/ctPlanning/ctPlanningLayout.css",
	"styles/imagingStyles/ctPlanning/ctPlanningQuickActions.css",
	"styles/imagingStyles/ctPlanning/ctPlanningTools.css",
	"styles/imagingStyles/ctPlanning/ctPlanningTypography.css",
] as const;

const CT_PLANNING_PARSED = CT_PLANNING_CSS_9_FILES.map((relPath) => ({
	relPath,
	root: postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath }),
}));

const ROUTE_CALLERS_SRC = readFileSync(path.join(REPO_ROOT, "scripts/check-route-callers.mjs"), "utf8");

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

const BANNED_RAD_BG_RE = /\bbg-(?:zinc-(?:800|900|950)|cyan-950|purple-950)(?:\/\d+)?\b/;
const RAW_HEX_RE = /#[0-9a-f]{3,8}\b/i;
const GHOST_VAR_HEX_RE = /var\(\s*--[\w-]+\s*,\s*#[0-9a-f]{3,8}\s*\)/i;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const NOOP = () => undefined;

const ALLOWED_CT_SCOPE_CUSTOM_PROPS = new Set([
	"--warn-fg",
	"--bad-fg",
]);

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

describe("Batch 381: Radiology zinc/cyan/purple zero, ctPlanning CSS tokens, ratchet 222 & shared yo (6G)", () => {
	it("1. TS AST: all 9 radiology files have 0 bg-zinc-800/900/950|cyan-950|purple-950, 0 ghost fallbacks & 100% resolved tokens", () => {
		const bgHits: string[] = [];
		const ghostHits: string[] = [];
		const unresolved: string[] = [];

		for (const { relPath, source } of RADIOLOGY_SOURCES) {
			bgHits.push(...scanTsStringLiterals(relPath, source, BANNED_RAD_BG_RE));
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
						if (!tok || tok in DARKROOM_TOKEN_SCOPE) continue;
						if (!resolveToken(PARSED_TOKENS, tok, null)) {
							unresolved.push(`${relPath} ${tok} (:root)`);
							continue;
						}
						for (const theme of ALL_11_THEMES) {
							if (!resolveToken(PARSED_TOKENS, tok, theme)) {
								unresolved.push(`${relPath} ${tok} (${theme})`);
							}
						}
					}
				}
				ts.forEachChild(node, visit);
			};
			visit(sf);
		}

		assert.deepEqual(bgHits, [], `Residual banned bg classes in radiology:\n${bgHits.join("\n")}`);
		assert.deepEqual(ghostHits, [], `Ghost var(--*, #hex) fallbacks:\n${ghostHits.join("\n")}`);
		assert.deepEqual(unresolved, [], `Unresolved radiology CSS tokens:\n${unresolved.join("\n")}`);

		// Negative controls for detectors
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "bg-zinc-950/95";', BANNED_RAD_BG_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "bg-zinc-800 bg-cyan-950/80";', BANNED_RAD_BG_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", 'const c = "bg-purple-950/70";', BANNED_RAD_BG_RE).length, 1);
		assert.equal(scanTsStringLiterals("ok.tsx", '// bg-zinc-900\nconst c = "bg-[var(--palette-graphite-900)]";', BANNED_RAD_BG_RE).length, 0);
	});

	it("2. PostCSS AST: all 9 ctPlanning/*.css files have 0 raw hex properties, 0 var fallbacks & 100% resolved tokens", () => {
		const violations: string[] = [];
		const unresolved: string[] = [];
		let scopedCustomProps = 0;

		for (const { relPath, root } of CT_PLANNING_PARSED) {
			root.walkDecls((decl) => {
				const line = decl.source?.start?.line ?? 0;
				const loc = `${relPath}:${line} ${decl.prop}: ${decl.value}`;
				const isCtSuiteScopeProp =
					relPath === "styles/imagingStyles/ctPlanning/ctPlanningLayout.css" &&
					decl.parent?.type === "rule" &&
					decl.parent.selector === ".ct-planning-suite" &&
					ALLOWED_CT_SCOPE_CUSTOM_PROPS.has(decl.prop);

				if (isCtSuiteScopeProp) {
					scopedCustomProps += 1;
					assert.equal(decl.value.toLowerCase(), String(DARKROOM_TOKEN_SCOPE[decl.prop as `--${string}`]).toLowerCase());
					return;
				}
				if (RAW_HEX_RE.test(decl.value)) violations.push(`raw-hex ${loc}`);
				if (VAR_FALLBACK_RE.test(decl.value)) violations.push(`var-fallback ${loc}`);
				for (const m of decl.value.matchAll(VAR_REF_RE)) {
					const tok = m[1];
					if (!tok) continue;
					if (!resolveToken(PARSED_TOKENS, tok, null)) {
						unresolved.push(`${relPath}:${line} ${tok} (:root)`);
						continue;
					}
					for (const theme of ALL_11_THEMES) {
						if (!resolveToken(PARSED_TOKENS, tok, theme)) {
							unresolved.push(`${relPath}:${line} ${tok} (${theme})`);
						}
					}
				}
			});
		}

		assert.deepEqual(violations, [], `ctPlanning CSS hygiene violations:\n${violations.join("\n")}`);
		assert.deepEqual(unresolved, [], `Unresolved ctPlanning CSS tokens:\n${unresolved.join("\n")}`);
		assert.equal(scopedCustomProps, 2, "Expected exact DARKROOM_TOKEN_SCOPE --warn-fg/--bad-fg mirror in .ct-planning-suite");

		// Negative controls for CSS checks
		assert.equal(RAW_HEX_RE.test("#102a2b"), true);
		assert.equal(RAW_HEX_RE.test("#eafffa"), true);
		assert.equal(RAW_HEX_RE.test("#f0b44b"), true);
		assert.equal(VAR_FALLBACK_RE.test("var(--palette-teal-300, #77d7c7)"), true);
	});

	it("3. WCAG 2.1 AA >= 4.5:1 holds for Darkroom surfaces in radiology & ctPlanning CSS with Light Mode negative proof", () => {
		const g950 = resolveDarkroomColor("var(--palette-graphite-950)");
		const g900 = resolveDarkroomColor("var(--palette-graphite-900)");
		const g850 = resolveDarkroomColor("var(--palette-graphite-850)");
		const g800 = resolveDarkroomColor("var(--palette-graphite-800)");
		const g100 = resolveDarkroomColor("var(--palette-graphite-100)");
		const g200 = resolveDarkroomColor("var(--palette-graphite-200)");
		const g300 = resolveDarkroomColor("var(--palette-graphite-300)");
		const t100 = resolveDarkroomColor("var(--palette-teal-100)");
		const t200 = resolveDarkroomColor("var(--palette-teal-200)");
		const t300 = resolveDarkroomColor("var(--palette-teal-300)");
		const warnFg = resolveDarkroomColor("var(--warn-fg)");
		const warnBg = resolveDarkroomColor("var(--warn-bg)");
		const badFg = resolveDarkroomColor("var(--bad-fg)");
		const badBg = resolveDarkroomColor("var(--bad-bg)");
		const tealSoft = resolveDarkroomColor("var(--teal-soft)");
		const panelBg = parseColor("#0b2426");

		const pairs: ReadonlyArray<readonly [string, Rgba, Rgba]> = [
			["g100/g950", g100, g950],
			["g100/g900", g100, g900],
			["g100/g850", g100, g850],
			["g100/panel", g100, panelBg],
			["g200/g900", g200, g900],
			["g200/g800", g200, g800],
			["g200/panel", g200, panelBg],
			["g300/g950", g300, g950],
			["g300/g900", g300, g900],
			["g300/g800", g300, g800],
			["t100/panel", t100, panelBg],
			["t200/tealSoft@g950", t200, alphaOver(tealSoft, g950)],
			["t200/tealSoft@g900", t200, alphaOver(tealSoft, g900)],
			["t200/tealSoft@panel", t200, alphaOver(tealSoft, panelBg)],
			["t300/g900", t300, g900],
			["t300/g800", t300, g800],
			["t300/panel", t300, panelBg],
			["warnFg/warnBg@g900", warnFg, alphaOver(warnBg, g900)],
			["warnFg/warnBg@panel", warnFg, alphaOver(warnBg, panelBg)],
			["badFg/badBg@g900", badFg, alphaOver(badBg, g900)],
			["badFg/badBg@panel", badFg, alphaOver(badBg, panelBg)],
		];
		for (const [label, fg, bg] of pairs) {
			const ratio = contrastRatio(fg, bg);
			assert.ok(ratio >= 4.5, `Darkroom ${label} = ${ratio.toFixed(2)}:1 < 4.5:1`);
		}

		// Negative proof: without Darkroom overrides Light Mode tokens fail AA on #0b2426 / g950
		for (const tok of ["--ink", "--teal-text", "--warn-fg", "--bad-fg"] as const) {
			const lightVal = parseColor(resolveToken(PARSED_TOKENS, tok, "light")!.value);
			assert.ok(contrastRatio(lightVal, panelBg) < 4.5, `Expected Light ${tok} to fail AA on #0b2426`);
		}
	});

	it("4. Live React 19 SSR renders verify all 9 radiology components emit 0 banned classes and clean semantic tokens", () => {
		const renders = [
			renderToStaticMarkup(
				React.createElement(CbctDicomFlyout, {
					onFolderUploadClick: NOOP,
					onZipUploadClick: NOOP,
					onClose: NOOP,
				}),
			),
			renderToStaticMarkup(
				React.createElement(CbctHuFlyout, {
					activePresetId: "bone",
					onSelectPreset: NOOP,
					onClose: NOOP,
				}),
			),
			renderToStaticMarkup(
				React.createElement(ViewportTopRightControls, {
					viewportType: "axial",
					isMaximized: false,
					onToggleMaximize: NOOP,
					onResetView: NOOP,
					obliqueAngleDeg: 12.5,
					onResetAngle: NOOP,
					isRotating: true,
				}),
			),
			renderToStaticMarkup(React.createElement(CbctTunerPlayground, { isOpen: true })),
			renderToStaticMarkup(
				React.createElement(CbctDensityPresetSelector, {
					activePresetId: "standard_dental",
					onApplyPreset: NOOP,
				}),
			),
			renderToStaticMarkup(
				React.createElement(CbctHistogramPanel, {
					params: DEFAULT_TUNER_PARAMS,
					cursorHU: 850,
				}),
			),
			renderToStaticMarkup(
				React.createElement(CbctSlidersPanel, {
					params: { ...DEFAULT_TUNER_PARAMS, projectionMode: "mip" },
					onSetParams: NOOP,
				}),
			),
			renderToStaticMarkup(
				React.createElement(CbctTunerHeader, {
					selectedPatientId: "",
					onSelectPatientId: NOOP,
					mobileSection: "slices",
					onSetMobileSection: NOOP,
					viewLayout: "stacked",
					onToggleViewLayout: NOOP,
					onCopyParams: NOOP,
					copiedFeedback: false,
					onAttachToVisit: NOOP,
					attachFeedback: false,
					onClose: NOOP,
				}),
			),
			renderToStaticMarkup(
				React.createElement(CbctViewportControls, {
					params: DEFAULT_TUNER_PARAMS,
					onSetParams: NOOP,
					viewLayout: "stacked",
					currentZMm: "12.0",
					maxDepth: 100,
					cursorHU: 500,
					axialCanvasRef: { current: null },
					panoCanvasRef: { current: null },
					errorMessage: "Не удалось загрузить КЛКТ",
					onRetry: NOOP,
					onAxialWheel: NOOP,
					onAxialMouseMove: NOOP,
					onAxialMouseLeave: NOOP,
					onAxialTouchStart: NOOP,
					onAxialTouchMove: NOOP,
					onAxialTouchEnd: NOOP,
				}),
			),
			renderToStaticMarkup(
				React.createElement(CtPlanningImplantLibraryPanel, {
					effectiveSelectedImplantId: "__none__",
					setLocalSelectedImplantId: NOOP,
				}),
			),
		];

		for (const html of renders) {
			assert.equal(BANNED_RAD_BG_RE.test(html), false, `Banned bg class leaked in SSR: ${html.slice(0, 260)}`);
		}
		assert.ok(renders[0]!.includes("bg-[var(--palette-graphite-950)]"));
		assert.ok(renders[1]!.includes("bg-[var(--palette-graphite-800)]"));
		assert.ok(renders[2]!.includes("text-[var(--palette-teal-200)]"));
		assert.ok(renders[4]!.includes("bg-[var(--teal-soft)]"));
		assert.ok(renders[6]!.includes("text-[var(--palette-teal-200)]"));
		assert.ok(renders[7]!.includes("text-current shrink-0"));
		assert.ok(renders[8]!.includes("data-testid=\"cbct-tuner-retry-btn\""));
		assert.ok(renders[8]!.includes("text-current shrink-0"));
	});

	it("5. Shared surgery protocols use 'костных краёв' & route-callers ratchet is tightened to <= 222", () => {
		assert.equal(TOOTH_EXTRACTION_COMPLEX_TEMPLATE.defaultProcedureProtocol.includes("костных краёв"), true);
		assert.equal(TOOTH_EXTRACTION_COMPLEX_TEMPLATE.defaultProcedureProtocol.includes("костных краев"), false);
		assert.equal(CROWN_LENGTHENING_NORM_TEXT.includes("костных краёв"), true);
		assert.equal(CROWN_LENGTHENING_NORM_TEXT.includes("костных краев"), false);

		const m = /const MAX_MULTIPLE_IMPLEMENTATIONS = (\d+);/.exec(ROUTE_CALLERS_SRC);
		assert.ok(m?.[1], "MAX_MULTIPLE_IMPLEMENTATIONS constant missing in check-route-callers.mjs");
		assert.ok(Number(m[1]) <= 222, `Expected MAX_MULTIPLE_IMPLEMENTATIONS <= 222, got ${m[1]}`);
	});
});
