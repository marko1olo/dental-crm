/**
 * batch344DarkroomLeftDockAndRemainingHex6G.test.tsx
 *
 * TypeScript AST + 11-theme token resolver + WCAG 2.1 AA + live React 19 SSR suite for Batch 344:
 * 1. TS AST scan across all 5 migrated darkroom files (CbctLeftToolDock, ImagingView,
 *    MobileRadiologyTopBar, CbctContrastPopover, DenteSelect) finds EXACTLY 0 raw hex literals
 *    and 0 ghost `var(--token, #hex)` fallbacks, with synthetic negative controls.
 * 2. Every `var(--...)` token referenced across the 5 migrated files resolves cleanly in
 *    `01-tokens.css` (or `DARKROOM_TOKEN_SCOPE`) across `:root` and all 11 live themes.
 * 3. Mathematical WCAG 2.1 AA (>= 4.5:1) contrast matrix validates all migrated pairs for
 *    CbctLeftToolDock, CbctDesktopWlFlyout, ImagingMobileAiAnalyzeButton (/95 over #ffffff),
 *    MobileRadiologyTopBar, CbctContrastPopover, and DenteSelect darkroom portal, plus negative
 *    control proving Light Mode --ink fails AA on --palette-graphite-900 without darkroom scope.
 * 4. Live React 19 SSR renders verify DARKROOM_TOKEN_SCOPE, color-scheme:dark, palette tokens,
 *    and zero raw hex leakage; verifies DenteSelect default trigger emits zero darkroom styles
 *    and its TS AST non-darkroom branch remains strictly theme-adaptive.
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
import { ImagingMobileAiAnalyzeButton } from "../ImagingView.js";
import { DARKROOM_TOKEN_SCOPE } from "../components/imaging/darkroomTokens.js";
import {
	CbctDesktopWlFlyout,
	CbctLeftToolDock,
	CbctWlScopeToggle,
} from "../components/radiology/CbctLeftToolDock.js";
import { MobileRadiologyTopBar } from "../components/radiology/mobileViewer/MobileRadiologyTopBar.js";
import { CbctContrastPopover } from "../components/radiology/mpr/CbctContrastPopover.js";
import { DenteSelect } from "../components/ui/DenteSelect.js";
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

const MIGRATED_5_FILES = [
	"components/radiology/CbctLeftToolDock.tsx",
	"ImagingView.tsx",
	"components/radiology/mobileViewer/MobileRadiologyTopBar.tsx",
	"components/radiology/mpr/CbctContrastPopover.tsx",
	"components/ui/DenteSelect.tsx",
] as const;

const RAW_HEX_RE = /#[0-9a-f]{3,8}\b/gi;
const LEGACY_DARKROOM_HEX_TEST_RE =
	/#(?:0b100e|1f2926|24312d|090d0c|0d1418|0e1412|111715|161f1c|1f2d29|0b1114|111b20|10271f|16211f|24302c|26332f|101816|141c19|1d2824|314640|143d38|151d1b|1c2623|0f1614|090d11|293732|1b2b27|142925|22453e|1a2421|1a2622|334b44|16211e|f1f5f9|cbd5e1|e2e8f0|94a3b8|99f6e4|5eead4|14b8a6|64748b|134e4a)\b/i;
const GHOST_VAR_HEX_RE = /var\(\s*(--[\w-]+)\s*,\s*#[0-9a-f]{3,8}\s*\)/gi;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;

function extractClassValues(html: string): string {
	return [...html.matchAll(/\bclass="([^"]*)"/gi)].map((m) => m[1] ?? "").join(" ");
}

function assertZeroRawHexInClasses(html: string, label: string): void {
	const classes = extractClassValues(html);
	const match = /#[0-9a-f]{3,8}\b/i.exec(classes);
	assert.equal(match, null, `${label} emitted raw hex in class attribute: ${match?.[0] ?? ""}`);
}

function assertZeroLegacyDarkroomHex(html: string, label: string): void {
	const match = LEGACY_DARKROOM_HEX_TEST_RE.exec(html);
	assert.equal(match, null, `${label} emitted legacy darkroom hex: ${match?.[0] ?? ""}`);
}

function scanTsStringLiterals(relPath: string, source: string, pattern: RegExp): string[] {
	const re = new RegExp(pattern.source, pattern.flags);
	if (!re.test(source)) return [];
	const hits: string[] = [];
	const scriptKind = relPath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
	const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, scriptKind);
	const visit = (node: ts.Node): void => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			re.lastIndex = 0;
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

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveDarkroomColor(expr: string, depth = 0): Rgba {
	assert.ok(depth <= 6, `Cyclic Darkroom token reference for ${expr}`);
	const varMatch = /^var\(\s*(--[\w-]+)\s*\)$/.exec(expr.trim());
	if (varMatch?.[1]) {
		const tokenName = varMatch[1];
		const local = DARKROOM_TOKEN_SCOPE[tokenName as `--${string}`];
		if (local) return resolveDarkroomColor(local, depth + 1);
		const rootTok = resolveToken(PARSED_TOKENS, tokenName, "light");
		assert.ok(rootTok, `Missing token ${tokenName} in DARKROOM_TOKEN_SCOPE / 01-tokens.css`);
		return parseColor(rootTok.value);
	}
	return parseColor(expr);
}

function assertDenteSelectDarkroomBranches(selectSrc: string): number {
	const sf = ts.createSourceFile("DenteSelect.tsx", selectSrc, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	let verifiedDarkroomBranches = 0;
	const leakedPaletteRe = /palette-(?:graphite|teal)/;
	const visit = (node: ts.Node): void => {
		if (ts.isConditionalExpression(node) && /isRadiologyDarkroom/.test(node.condition.getText(sf))) {
			verifiedDarkroomBranches += 1;
			const whenFalse = node.whenFalse.getText(sf);
			assert.equal(
				leakedPaletteRe.test(whenFalse),
				false,
				`Non-darkroom branch leaked darkroom palette token: ${whenFalse}`,
			);
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return verifiedDarkroomBranches;
}

const DENTE_SELECT_SRC = readFileSync(path.join(WEB_SRC, "components/ui/DenteSelect.tsx"), "utf8");

describe("Batch 344: Darkroom left dock, remaining hex zero & DenteSelect darkroom portal (6G)", () => {
	it("1. TS AST scan across all 5 migrated files finds 0 raw hex literals & 0 ghost var(--*, #hex) fallbacks", () => {
		const hexHits: string[] = [];
		const ghostHits: string[] = [];
		for (const relPath of MIGRATED_5_FILES) {
			const src = readFileSync(path.join(WEB_SRC, relPath), "utf8");
			hexHits.push(...scanTsStringLiterals(relPath, src, RAW_HEX_RE));
			ghostHits.push(...scanTsStringLiterals(relPath, src, GHOST_VAR_HEX_RE));
		}
		assert.deepEqual(hexHits, [], `Residual raw hex literals:\n${hexHits.join("\n")}`);
		assert.deepEqual(ghostHits, [], `Residual ghost var(--*, #hex) fallbacks:\n${ghostHits.join("\n")}`);

		// Synthetic negative controls proving scanner catches hexes, template literals, uppercase & ghost fallbacks
		assert.equal(scanTsStringLiterals("neg.tsx", `const c = "bg-[#0f1614] border-[#24312d]";`, RAW_HEX_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", "const c = `bg-[#141C19] text-[#5EEAD4]`;", RAW_HEX_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", `const s = { backgroundColor: "#334b44" };`, RAW_HEX_RE).length, 1);
		assert.equal(scanTsStringLiterals("neg.tsx", `const c = "bg-[var(--ghost-tok,#0f1614)]";`, GHOST_VAR_HEX_RE).length, 1);
		assert.equal(scanTsStringLiterals("ok.tsx", `// #0f1614 #24312d\nexport const c = "bg-[var(--palette-graphite-900)]";`, RAW_HEX_RE).length, 0);

		const verifiedDarkroomBranches = assertDenteSelectDarkroomBranches(DENTE_SELECT_SRC);
		assert.equal(verifiedDarkroomBranches >= 10, true, `Expected >=10 isRadiologyDarkroom branches, got ${verifiedDarkroomBranches}`);
	});

	it("2. Every var(--*) referenced across the 5 migrated files resolves across :root and all 11 live themes", () => {
		const missing: string[] = [];
		for (const relPath of MIGRATED_5_FILES) {
			const src = readFileSync(path.join(WEB_SRC, relPath), "utf8");
			const sf = ts.createSourceFile(relPath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
			const visit = (node: ts.Node): void => {
				if (
					ts.isStringLiteral(node) ||
					ts.isNoSubstitutionTemplateLiteral(node) ||
					ts.isTemplateHead(node) ||
					ts.isTemplateMiddle(node) ||
					ts.isTemplateTail(node)
				) {
					for (const match of node.text.matchAll(VAR_REF_RE)) {
						const tokenName = match[1];
						if (!tokenName) continue;
						const inScope = tokenName in DARKROOM_TOKEN_SCOPE;
						if (!inScope && !resolveToken(PARSED_TOKENS, tokenName, null)) {
							missing.push(`${relPath} ${tokenName} (:root)`);
							continue;
						}
						for (const theme of ALL_11_THEMES) {
							if (!inScope && !resolveToken(PARSED_TOKENS, tokenName, theme)) {
								missing.push(`${relPath} ${tokenName} (${theme})`);
							}
						}
					}
				}
				ts.forEachChild(node, visit);
			};
			visit(sf);
		}
		assert.deepEqual(missing, [], `Unresolved CSS tokens:\n${missing.join("\n")}`);
	});

	it("3. Migrated Darkroom pairs & overlays satisfy WCAG 2.1 AA >= 4.5:1 across all surfaces with negative proof", () => {
		const g950 = resolveDarkroomColor("var(--palette-graphite-950)");
		const g900 = resolveDarkroomColor("var(--palette-graphite-900)");
		const g800 = resolveDarkroomColor("var(--palette-graphite-800)");
		const g750 = resolveDarkroomColor("var(--palette-graphite-750)");
		const g100 = resolveDarkroomColor("var(--palette-graphite-100)");
		const g200 = resolveDarkroomColor("var(--palette-graphite-200)");
		const g300 = resolveDarkroomColor("var(--palette-graphite-300)");
		const t200 = resolveDarkroomColor("var(--palette-teal-200)");
		const t300 = resolveDarkroomColor("var(--palette-teal-300)");
		const t900 = resolveDarkroomColor("var(--palette-teal-900)");

		const white: Rgba = [255, 255, 255, 1];
		const g900a95 = alphaOver([g900[0], g900[1], g900[2], 0.95], white);
		const activeTintOn900 = alphaOver([94, 234, 212, 0.16], g900);
		const idleTintOn900 = alphaOver([255, 255, 255, 0.06], g900);
		const selectActiveOn900 = alphaOver([t900[0], t900[1], t900[2], 0.45], g900);

		const checks: ReadonlyArray<readonly [string, Rgba, Rgba]> = [
			["dock g100/g950", g100, g950],
			["dock g200/g950", g200, g950],
			["dock g300/g950", g300, g950],
			["dock t300/g950", t300, g950],
			["flyout g100/g900", g100, g900],
			["flyout g200/g900", g200, g900],
			["flyout g300/g900", g300, g900],
			["flyout t200/g900", t200, g900],
			["flyout t300/g900", t300, g900],
			["active btn g100/tealTint900", g100, activeTintOn900],
			["idle btn g100/whiteTint900", g100, idleTintOn900],
			["imaging mobile g100/g900@95%", g100, g900a95],
			["imaging mobile t300/g900@95%", t300, g900a95],
			["mobile topbar badge t200/g800", t200, g800],
			["mobile topbar tooth t200/t900", t200, t900],
			["mobile topbar hover g100/g750", g100, g750],
			["mobile topbar icon g200/g900", g200, g900],
			["select focused g200/g750", g200, g750],
			["select selected g100/t900@45%", g100, selectActiveOn900],
		];

		for (const [label, fg, bg] of checks) {
			const ratio = contrastRatio(fg, bg);
			assert.ok(ratio >= 4.5, `${label} contrast ${ratio.toFixed(2)}:1 < 4.5:1`);
		}

		// Negative control: Light Mode --ink fails catastrophically on --palette-graphite-900 without Darkroom scope
		const lightInk = resolveToken(PARSED_TOKENS, "--ink", "light");
		assert.ok(lightInk);
		assert.ok(contrastRatio(parseColor(lightInk.value), g900) < 4.5);
	});

	it("4. Live React 19 SSR renders emit canonical tokens and preserve DenteSelect non-darkroom theme branches", () => {
		const noop = () => {};

		const dockHtml = renderToStaticMarkup(
			React.createElement(CbctLeftToolDock, {
				activeTool: "crosshair",
				onSelectTool: noop,
				onOpenSettings: noop,
				onResetView: noop,
			}),
		);
		assert.ok(dockHtml.includes('data-radiology-darkroom="true"'));
		assert.ok(dockHtml.includes("--bg:var(--palette-graphite-950)"));
		assert.ok(dockHtml.includes("bg-[var(--palette-graphite-950)]"));
		assert.ok(dockHtml.includes("bg-[var(--palette-graphite-750)]"));
		assertZeroLegacyDarkroomHex(dockHtml, "CbctLeftToolDock");
		const dockRootTag = /^<aside\b[^>]*>/.exec(dockHtml)?.[0] ?? "";
		assert.ok(dockRootTag.length > 0);
		assertZeroRawHexInClasses(dockRootTag, "CbctLeftToolDock root");

		const toggleHtml = renderToStaticMarkup(
			React.createElement(CbctWlScopeToggle, {
				windowScope: "active",
				onChangeWindowScope: noop,
			}),
		);
		assert.ok(toggleHtml.includes("var(--palette-teal-500)"));
		assert.ok(toggleHtml.includes("var(--palette-graphite-100)"));
		assert.ok(toggleHtml.includes("var(--palette-graphite-200)"));
		assertZeroRawHexInClasses(toggleHtml, "CbctWlScopeToggle");
		assertZeroLegacyDarkroomHex(toggleHtml, "CbctWlScopeToggle");

		const flyoutHtml = renderToStaticMarkup(
			React.createElement(CbctDesktopWlFlyout, {
				windowWidth: 2600,
				windowLevel: 720,
				windowScope: "active",
				onChangeWindowScope: noop,
				activeViewportLabel: "Аксиальный",
				hasActiveViewportWindowOverride: true,
				onResetViewportWindow: noop,
				sharpenAmount: 0.25,
				onChangeSharpenAmount: noop,
				gamma: 1.0,
				denoiseAmount: 0,
				colorMap: "grayscale",
				metalArtifactReduction: false,
				invertColors: true,
				onToggleInvertColors: noop,
				onOpenSettings: noop,
				onClose: noop,
			}),
		);
		assert.ok(flyoutHtml.includes('data-radiology-darkroom="true"'));
		assert.ok(flyoutHtml.includes("--paper:var(--palette-graphite-900)"));
		assert.ok(flyoutHtml.includes("bg-[var(--palette-graphite-900)]"));
		assert.ok(flyoutHtml.includes("border-[rgba(150,180,172,0.22)]"));
		assert.ok(flyoutHtml.includes("text-[var(--palette-graphite-300)]"));
		assert.ok(flyoutHtml.includes("text-[var(--palette-teal-300)]"));
		assertZeroRawHexInClasses(flyoutHtml, "CbctDesktopWlFlyout");
		assertZeroLegacyDarkroomHex(flyoutHtml, "CbctDesktopWlFlyout");

		const aiBtnHtml = renderToStaticMarkup(
			React.createElement(ImagingMobileAiAnalyzeButton, {
				isAnalyzingAI: false,
				onAnalyzeAI: noop,
			}),
		);
		assert.ok(aiBtnHtml.includes("bg-[var(--palette-graphite-900)]/95"));
		assert.ok(aiBtnHtml.includes("border-[var(--palette-graphite-750)]"));
		assert.ok(aiBtnHtml.includes("text-[var(--palette-graphite-100)]"));
		assert.ok(aiBtnHtml.includes("text-[var(--palette-teal-300)]"));
		assertZeroRawHexInClasses(aiBtnHtml, "ImagingMobileAiAnalyzeButton");
		assertZeroLegacyDarkroomHex(aiBtnHtml, "ImagingMobileAiAnalyzeButton");

		const topBarActiveHtml = renderToStaticMarkup(
			React.createElement(MobileRadiologyTopBar, {
				activeStudiesCount: 3,
				toothBadge: "Зуб 16",
				studyDateStr: "31.12.2026",
				modalityTitle: "RVG",
				onOpenStudiesSheet: noop,
				onOpenShowcase: noop,
				onResetTransform: noop,
				onCaptureCamera: noop,
			}),
		);
		assert.ok(topBarActiveHtml.includes("bg-[var(--palette-teal-500)]"));
		assert.ok(topBarActiveHtml.includes("bg-[var(--palette-graphite-800)]"));
		assert.ok(topBarActiveHtml.includes("bg-[var(--palette-teal-900)]"));
		assert.ok(topBarActiveHtml.includes("text-[var(--palette-teal-200)]"));
		assert.ok(topBarActiveHtml.includes("border-[var(--palette-teal-700)]"));
		const topBarButtons = [...topBarActiveHtml.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)];
		assert.equal(topBarButtons.length, 5, "MobileRadiologyTopBar(active) must render all 5 buttons");
		for (const [, attrs = "", inner = ""] of topBarButtons) {
			assert.ok(attrs.includes("min-h-[44px]"), `Button missing min-h-[44px]: ${attrs}`);
			assert.ok(attrs.includes("h-11"), `Button missing h-11: ${attrs}`);
			const text = inner.replace(/<[^>]+>/g, " ").trim();
			assert.equal(text.includes("...") || text.includes("…"), false, `Ellipsis in button text: ${text}`);
			if (attrs.includes("mobile-radiology-icon-btn")) {
				assert.ok(attrs.includes("min-w-[44px]"), `Icon button missing min-w-[44px]: ${attrs}`);
				assert.ok(attrs.includes("w-11"), `Icon button missing w-11: ${attrs}`);
				assert.ok(inner.includes("text-current shrink-0"), `Icon button SVG missing text-current shrink-0: ${attrs}`);
			}
		}
		assertZeroRawHexInClasses(topBarActiveHtml, "MobileRadiologyTopBar(active)");
		assertZeroLegacyDarkroomHex(topBarActiveHtml, "MobileRadiologyTopBar(active)");

		const topBarEmptyHtml = renderToStaticMarkup(
			React.createElement(MobileRadiologyTopBar, {
				activeStudiesCount: 0,
				toothBadge: "",
				studyDateStr: "",
				modalityTitle: "",
				onOpenStudiesSheet: noop,
				onOpenShowcase: noop,
				onResetTransform: noop,
				onCaptureCamera: noop,
			}),
		);
		assert.ok(topBarEmptyHtml.includes("bg-[var(--palette-graphite-300)]"));
		assert.equal(topBarEmptyHtml.includes("bg-[var(--palette-teal-500)]"), false);
		assertZeroRawHexInClasses(topBarEmptyHtml, "MobileRadiologyTopBar(empty)");
		assertZeroLegacyDarkroomHex(topBarEmptyHtml, "MobileRadiologyTopBar(empty)");

		const contrastHtml = renderToStaticMarkup(
			React.createElement(CbctContrastPopover, {
				isOpen: true,
				windowWidth: 2500,
				windowLevel: 500,
				activePresetId: "bone",
				slabThicknessMm: 1.0,
				onChangeSlabThicknessMm: noop,
				slabMode: "single",
				onChangeSlabMode: noop,
				onChangeWindowWidth: noop,
				onChangeWindowLevel: noop,
				onChangeSharpenAmount: noop,
			}),
		);
		assert.ok(contrastHtml.includes('data-radiology-darkroom="true"'));
		assert.ok(contrastHtml.includes("--paper:var(--palette-graphite-900)"));
		assert.ok(contrastHtml.includes("bg-[var(--palette-graphite-900)]"));
		assert.ok(contrastHtml.includes("text-[var(--palette-graphite-200)]"));
		assert.ok(contrastHtml.includes("text-[var(--palette-teal-200)]"));
		assert.ok(contrastHtml.includes("text-[var(--palette-teal-300)]"));
		assertZeroRawHexInClasses(contrastHtml, "CbctContrastPopover");
		assertZeroLegacyDarkroomHex(contrastHtml, "CbctContrastPopover");

		// DenteSelect default trigger stays strictly theme-adaptive (0 darkroom tokens leaked)
		const selectHtml = renderToStaticMarkup(
			React.createElement(DenteSelect, {
				options: [{ value: "a", label: "Опция А" }],
				value: "a",
				onChange: noop,
				ariaLabel: "Выбор",
			}),
		);
		assert.ok(selectHtml.includes("bg-[var(--paper-soft)]"));
		assert.ok(selectHtml.includes("text-[var(--ink)]"));
		assert.equal(selectHtml.includes("palette-graphite"), false);
		assert.equal(selectHtml.includes("data-radiology-darkroom"), false);
		assertZeroRawHexInClasses(selectHtml, "DenteSelect");
		assertZeroLegacyDarkroomHex(selectHtml, "DenteSelect");
	});

	it("5. All 11 themes in 01-tokens.css preserve AA >= 4.5:1 contrast for DenteSelect non-darkroom branch", () => {
		const nonDarkroomPairs: readonly (readonly [string, string])[] = [
			["--ink", "--paper-strong"],
			["--ink", "--paper-soft"],
			["--ink-2", "--paper-strong"],
			["--ink-2", "--paper-soft"],
			["--ink-muted", "--paper-strong"],
			["--ink-muted", "--paper-soft"],
			["--bad-fg", "--paper-strong"],
			["--primary-text", "--paper-strong"],
		];
		for (const theme of ALL_11_THEMES) {
			for (const [fgTok, bgTok] of nonDarkroomPairs) {
				const fg = resolveToken(PARSED_TOKENS, fgTok, theme);
				const bg = resolveToken(PARSED_TOKENS, bgTok, theme);
				assert.ok(fg && bg, `Missing ${fgTok}/${bgTok} in ${theme}`);
				const ratio = contrastRatio(parseColor(fg.value), parseColor(bg.value));
				assert.ok(
					ratio >= 4.5,
					`DenteSelect non-darkroom ${theme}: ${fgTok} (${fg.value}) on ${bgTok} (${bg.value}) = ${ratio.toFixed(2)}:1 < 4.5:1`,
				);
			}
		}
	});
});
