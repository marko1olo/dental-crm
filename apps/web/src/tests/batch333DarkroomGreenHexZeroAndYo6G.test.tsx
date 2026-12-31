/**
 * batch333DarkroomGreenHexZeroAndYo6G.test.tsx
 *
 * PostCSS AST + TypeScript AST + WCAG 2.1 AA + live React 19 SSR + behavioral verification for Batch 333:
 * 1. AST scan across all 11 migrated darkroom files (4 imaging/ + 7 radiology/) finds 0 legacy
 *    green-darkroom hexes and 0 rgba(11, 17, 20, ...) literals in rvgToolbar.css, with synthetic
 *    negative controls verifying CSS, TSX string/template literals, uppercase & rgba detection.
 * 2. PostCSS AST verifies all var(--...) tokens across the 5 migrated CSS files resolve in
 *    01-tokens.css across :root and all 11 live themes; rvgDarkTheme.css maps --paper* strictly
 *    to --palette-graphite-*; mobileRadiology.css preserves --bad-line: rgba(248, 113, 113, 0.5).
 * 3. WCAG 2.1 AA (>= 4.5:1) contrast matrix validates migrated --palette-graphite-* and
 *    --palette-teal-* pairs plus color-mix(92%/94%) overlays over pure #ffffff Light Mode backdrop,
 *    with negative control proving Light Mode --ink fails AA on --palette-graphite-950 without scope.
 * 4. Live React 19 SSR renders of DicomQuickAccessTools (ribbon/dock), ImagingFilterRulerGroup,
 *    ImagingOrientationGroup, ImagingToolbarRightActions, ImagingToolbar(isCorrectionOpen: true),
 *    CbctMprImplantStudioModal, and CbctVolume3DViewport emit DARKROOM_TOKEN_SCOPE/graphite tokens
 *    and zero legacy green-darkroom hexes.
 * 5. Behavioral Russian ё checks on LabOrderCardItem, labOrderActions (transitionLabOrderStatus &
 *    deleteLabOrder OK/409), exportAnalyticsToCsv, and neuter grammar check on buildManagerReportsRows.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import {
	createEmptyAnalyticsState,
	exportAnalyticsToCsv,
} from "../components/analytics/analyticsCatalogData.js";
import { buildManagerReportsRows } from "../components/analytics/analyticsCsvUtils.js";
import type { ToastEventDetail } from "../components/GlobalToast.js";
import { DARKROOM_TOKEN_SCOPE } from "../components/imaging/darkroomTokens.js";
import { DicomQuickAccessTools } from "../components/imaging/dicomToolboxRibbonModules/DicomQuickAccessTools.js";
import { ImagingFilterRulerGroup } from "../components/imaging/imagingToolbar/ImagingFilterRulerGroup.js";
import { ImagingOrientationGroup } from "../components/imaging/imagingToolbar/ImagingOrientationGroup.js";
import { ImagingToolbarRightActions } from "../components/imaging/imagingToolbar/ImagingToolbarRightActions.js";
import { ImagingToolbar } from "../components/imaging/ImagingToolbar.js";
import type { ImagingStudy, ImagingViewerState } from "../components/imaging/types.js";
import { LabOrderCardItem } from "../components/patients/LabOrderCardItem.js";
import {
	deleteLabOrder,
	transitionLabOrderStatus,
} from "../components/patients/labOrders/labOrderActions.js";
import { CbctMprImplantStudioModal } from "../components/radiology/CbctMprImplantStudioModal.js";
import { CbctVolume3DViewport } from "../components/radiology/mpr/CbctVolume3DViewport.js";
import { onClinicEvent } from "../lib/clinicEventBus.js";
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

const MIGRATED_11_DARKROOM_FILES = [
	"components/imaging/dicomToolboxRibbonModules/DicomQuickAccessTools.tsx",
	"components/imaging/imagingToolbar/ImagingFilterRulerGroup.tsx",
	"components/imaging/imagingToolbar/ImagingOrientationGroup.tsx",
	"components/imaging/imagingToolbar/ImagingToolbarRightActions.tsx",
	"components/radiology/CbctMprImplantStudioModal.tsx",
	"components/radiology/mobileRadiology.css",
	"components/radiology/mpr/CbctVolume3DViewport.tsx",
	"components/radiology/rvgStyles/rvgDarkTheme.css",
	"components/radiology/rvgStyles/rvgLayout.css",
	"components/radiology/rvgStyles/rvgMobile.css",
	"components/radiology/rvgStyles/rvgToolbar.css",
] as const;

const MIGRATED_5_CSS_FILES = [
	"components/radiology/mobileRadiology.css",
	"components/radiology/rvgStyles/rvgDarkTheme.css",
	"components/radiology/rvgStyles/rvgLayout.css",
	"components/radiology/rvgStyles/rvgMobile.css",
	"components/radiology/rvgStyles/rvgToolbar.css",
] as const;

const GREEN_DARKROOM_HEX_RE =
	/#(?:0b100e|1f2926|24312d|090d0c|0d1418|0e1412|111715|161f1c|1f2d29|0b1114|111b20|10271f|16211f|24302c|26332f|101816|141c19|1d2824|314640|143d38|151d1b|1c2623|0f1614|090d11)\b/gi;
const RVG_RGBA_0B1114_RE = /rgba?\(\s*11\s*,\s*17\s*,\s*20\b/gi;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const TINY_PNG =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function scanAstPattern(relPath: string, source: string, pattern: RegExp): string[] {
	const re = new RegExp(pattern.source, pattern.flags);
	if (!re.test(source)) return [];
	const hits: string[] = [];
	if (relPath.endsWith(".css")) {
		const root = postcss.parse(source, { from: relPath });
		root.walkDecls((decl) => {
			re.lastIndex = 0;
			if (re.test(decl.value)) {
				hits.push(`${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
			}
		});
		return hits;
	}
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

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function getDeclMap(rule: Rule): Map<string, string> {
	const map = new Map<string, string>();
	rule.each((node) => {
		if (node.type === "decl") {
			map.set(node.prop.trim().toLowerCase(), node.value.trim());
		}
	});
	return map;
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
		assert.ok(rootTok, `Missing token ${tokenName} in Darkroom scope / :root`);
		return parseColor(rootTok.value);
	}
	return parseColor(expr);
}

describe("Batch 333: Darkroom green-hex zero (imaging/4 + radiology/7) & Russian ё fixes (6G)", () => {
	it("1. PostCSS + TS AST scan across all 11 migrated darkroom files finds 0 legacy hexes & 0 rgba(11,17,20)", () => {
		const hits: string[] = [];
		for (const relPath of MIGRATED_11_DARKROOM_FILES) {
			const src = readFileSync(path.join(WEB_SRC, relPath), "utf8");
			hits.push(...scanAstPattern(relPath, src, GREEN_DARKROOM_HEX_RE));
			if (relPath.endsWith("rvgToolbar.css")) {
				hits.push(...scanAstPattern(relPath, src, RVG_RGBA_0B1114_RE));
			}
		}
		assert.deepEqual(hits, [], `Residual green-darkroom hex/rgba hits:\n${hits.join("\n")}`);

		// Synthetic negative controls verifying scanner catches CSS, TSX, uppercase & rgba literals and ignores comments
		assert.equal(scanAstPattern("neg.css", ".x { background: #0d1418; }", GREEN_DARKROOM_HEX_RE).length, 1);
		assert.equal(scanAstPattern("neg.css", ".x { background: #0B1114; }", GREEN_DARKROOM_HEX_RE).length, 1);
		assert.equal(scanAstPattern("neg.css", ".x { background: rgba(11, 17, 20, 0.92); }", RVG_RGBA_0B1114_RE).length, 1);
		assert.equal(scanAstPattern("neg.tsx", `const cls = "bg-[#143d38] border-[#26332f]";`, GREEN_DARKROOM_HEX_RE).length, 1);
		assert.equal(scanAstPattern("neg.tsx", "const cls = `bg-[#141c19] hover:bg-[#1d2824]`;", GREEN_DARKROOM_HEX_RE).length, 1);
		assert.equal(scanAstPattern("ok.css", "/* #0d1418 #0b1114 */ .x { background: var(--palette-graphite-900); }", GREEN_DARKROOM_HEX_RE).length, 0);
		assert.equal(scanAstPattern("ok.tsx", `// #143d38 #0b100e\nexport const c = "bg-[var(--palette-graphite-950)]";`, GREEN_DARKROOM_HEX_RE).length, 0);
	});

	it("2. PostCSS AST verifies all 5 migrated CSS files bind valid --palette-graphite-* tokens across all 11 themes", () => {
		const missing: string[] = [];
		for (const relPath of MIGRATED_5_CSS_FILES) {
			const root = parseCss(relPath);
			root.walkDecls((decl) => {
				for (const match of decl.value.matchAll(VAR_REF_RE)) {
					const tokenName = match[1];
					if (!tokenName) continue;
					if (tokenName === "--font-mono" && /var\(\s*--font-mono\s*,\s*monospace\s*\)/.test(decl.value)) {
						continue;
					}
					if (!resolveToken(PARSED_TOKENS, tokenName, null)) {
						missing.push(`${relPath}:${decl.source?.start?.line ?? 0} ${tokenName} (:root)`);
						continue;
					}
					for (const theme of ALL_11_THEMES) {
						if (!resolveToken(PARSED_TOKENS, tokenName, theme)) {
							missing.push(`${relPath}:${decl.source?.start?.line ?? 0} ${tokenName} (${theme})`);
						}
					}
				}
			});
		}
		assert.deepEqual(missing, [], `Undefined var(--...) references:\n${missing.join("\n")}`);

		const rvgDarkRoot = parseCss("components/radiology/rvgStyles/rvgDarkTheme.css");
		let rvgPaper = "";
		let rvgPaperSoft = "";
		let rvgPaperStrong = "";
		let rvgPaperDeep = "";
		rvgDarkRoot.walkRules((rule) => {
			if (!rule.selector.includes('[data-radiology-darkroom="true"]')) return;
			const decls = getDeclMap(rule);
			rvgPaper = decls.get("--paper") ?? rvgPaper;
			rvgPaperSoft = decls.get("--paper-soft") ?? rvgPaperSoft;
			rvgPaperStrong = decls.get("--paper-strong") ?? rvgPaperStrong;
			rvgPaperDeep = decls.get("--paper-deep") ?? rvgPaperDeep;
		});
		assert.equal(rvgPaper, "var(--palette-graphite-900)");
		assert.equal(rvgPaperSoft, "var(--palette-graphite-800)");
		assert.equal(rvgPaperStrong, "var(--palette-graphite-950)");
		assert.equal(rvgPaperDeep, "var(--palette-graphite-950)");

		const mobRoot = parseCss("components/radiology/mobileRadiology.css");
		let badLine = "";
		let lightThumbBarBg = "";
		mobRoot.walkRules((rule) => {
			const decls = getDeclMap(rule);
			if (rule.selector.includes('[data-radiology-darkroom="true"]')) {
				badLine = decls.get("--bad-line") ?? badLine;
			}
			if (rule.selector.trim() === ".mobile-radiology-thumb-bar") {
				lightThumbBarBg = decls.get("background") ?? lightThumbBarBg;
			}
		});
		assert.equal(badLine, "rgba(248, 113, 113, 0.5)");
		assert.equal(lightThumbBarBg, "color-mix(in srgb, var(--palette-graphite-950) 94%, transparent)");

		const rvgToolbarRoot = parseCss("components/radiology/rvgStyles/rvgToolbar.css");
		let acqBg = "";
		let dropBg = "";
		rvgToolbarRoot.walkRules((rule) => {
			const sel = rule.selector.trim();
			const decls = getDeclMap(rule);
			if (sel === ".rvg-acquiring-overlay") acqBg = decls.get("background") ?? acqBg;
			if (sel === ".rvg-drop-overlay") dropBg = decls.get("background") ?? dropBg;
		});
		assert.equal(acqBg, "color-mix(in srgb, var(--palette-graphite-950) 92%, transparent)");
		assert.equal(dropBg, "color-mix(in srgb, var(--palette-graphite-950) 94%, transparent)");
	});

	it("3. Migrated Darkroom graphite/teal pairs & color-mix overlays satisfy WCAG 2.1 AA with Light Mode bleed control", () => {
		const g950 = resolveDarkroomColor("var(--palette-graphite-950)");
		const g900 = resolveDarkroomColor("var(--palette-graphite-900)");
		const g850 = resolveDarkroomColor("var(--palette-graphite-850)");
		const g800 = resolveDarkroomColor("var(--palette-graphite-800)");
		const g750 = resolveDarkroomColor("var(--palette-graphite-750)");
		const g100 = resolveDarkroomColor("var(--palette-graphite-100)");
		const g200 = resolveDarkroomColor("var(--palette-graphite-200)");
		const g300 = resolveDarkroomColor("var(--palette-graphite-300)");
		const t100 = resolveDarkroomColor("var(--palette-teal-100)");
		const t300 = resolveDarkroomColor("var(--palette-teal-300)");
		const t900 = resolveDarkroomColor("var(--palette-teal-900)");

		for (const [fgName, fg] of [
			["g100", g100],
			["g200", g200],
			["g300", g300],
			["t300", t300],
		] as const) {
			for (const [bgName, bg] of [
				["g950", g950],
				["g900", g900],
				["g850", g850],
				["g800", g800],
				["g750", g750],
			] as const) {
				const ratio = contrastRatio(fg, bg);
				assert.ok(ratio >= 4.5, `${fgName} on ${bgName} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}

		// Active button states in DicomQuickAccessTools, ImagingFilterRulerGroup & ImagingOrientationGroup
		assert.ok(contrastRatio(t100, t900) >= 8.0);
		assert.ok(contrastRatio(t300, t900) >= 6.0);

		// RVG button tints on migrated graphite-900 / graphite-800
		const rvgActiveBg900 = alphaOver([13, 148, 136, 0.22], g900);
		const rvgActiveBg800 = alphaOver([13, 148, 136, 0.22], g800);
		assert.ok(contrastRatio(t300, rvgActiveBg900) >= 4.5);
		assert.ok(contrastRatio(t300, rvgActiveBg800) >= 4.5);
		assert.ok(contrastRatio(parseColor("#f8fafc"), alphaOver([13, 148, 136, 0.2], g900)) >= 4.5);

		// Translucent color-mix overlays (92%, 94%) stay WCAG AA even over pure #ffffff Light Mode backdrop
		const white: Rgba = [255, 255, 255, 1];
		const g950a92 = alphaOver([g950[0], g950[1], g950[2], 0.92], white);
		const g950a94 = alphaOver([g950[0], g950[1], g950[2], 0.94], white);
		assert.ok(contrastRatio(t300, g950a92) >= 4.5);
		assert.ok(contrastRatio(g100, g950a94) >= 4.5);

		// Negative control: Light Mode --ink on --palette-graphite-950 fails AA (<4.5:1)
		const lightInk = resolveToken(PARSED_TOKENS, "--ink", "light");
		assert.ok(lightInk);
		assert.ok(contrastRatio(parseColor(lightInk.value), g950) < 4.5);
	});

	it("4. Live React 19 SSR of migrated imaging/ & radiology/ components emits graphite tokens & zero legacy hexes", () => {
		const noop = () => {};
		const ref = { current: null as HTMLDivElement | null };
		const sampleStudy: ImagingStudy = {
			id: "st-333",
			patientId: "pat-333",
			title: "Прицельный снимок зуба 16",
			kind: "periapical",
			fileName: "rvg16.png",
			previewUrl: TINY_PNG,
			toothCode: "16",
		};
		const viewerState: ImagingViewerState = {
			zoom: 1,
			pan: { x: 0, y: 0 },
			rotationDeg: 0,
			flipHorizontal: true,
			brightness: 100,
			contrast: 100,
			inverted: true,
		};

		const quickRibbonHtml = renderToStaticMarkup(
			React.createElement(DicomQuickAccessTools, {
				layout: "ribbon",
				activeTool: "ruler",
				onSelectTool: noop,
				isMeasureMenuOpen: false,
				onToggleMeasureMenu: noop,
				onCloseMeasureMenu: noop,
				measureMenuRef: ref,
				onOpenHuProfile: noop,
				onInstantScreenCapture: noop,
			}),
		);
		const quickDockHtml = renderToStaticMarkup(
			React.createElement(DicomQuickAccessTools, {
				layout: "dock",
				activeTool: "pan",
				onSelectTool: noop,
				isMeasureMenuOpen: false,
				onToggleMeasureMenu: noop,
				onCloseMeasureMenu: noop,
				measureMenuRef: ref,
				onOpenHuProfile: noop,
				onInstantScreenCapture: noop,
			}),
		);
		assert.ok(quickRibbonHtml.includes("bg-[var(--palette-teal-900)] text-[var(--palette-teal-100)]"));
		assert.ok(quickDockHtml.includes("border-[var(--palette-teal-500)]"));

		const filterHtml = renderToStaticMarkup(
			React.createElement(ImagingFilterRulerGroup, {
				imagingViewerState: viewerState,
				setImagingViewerState: noop,
				enhancementOn: true,
				setEnhancementOn: noop,
				isRulerActive: true,
				setIsRulerActive: noop,
				setIsPanActive: noop,
				rulerMeasurements: [{ id: "r1", x1: 0, y1: 0, x2: 10, y2: 10, mm: 5 }],
				setRulerMeasurements: noop,
			}),
		);
		const orientHtml = renderToStaticMarkup(
			React.createElement(ImagingOrientationGroup, {
				imagingViewerState: viewerState,
				setImagingViewerState: noop,
			}),
		);
		const rightHtml = renderToStaticMarkup(
			React.createElement(ImagingToolbarRightActions, {
				selectedImagingStudy: sampleStudy,
				previewSrc: TINY_PNG,
				rulerMeasurementsCount: 1,
				onReset: noop,
			}),
		);
		const toolbarOpenHtml = renderToStaticMarkup(
			React.createElement(ImagingToolbar, {
				selectedImagingStudy: sampleStudy,
				imagingViewerState: viewerState,
				setImagingViewerState: noop,
				enhancementOn: true,
				setEnhancementOn: noop,
				isRulerActive: true,
				setIsRulerActive: noop,
				isPanActive: true,
				setIsPanActive: noop,
				rulerMeasurements: [{ id: "r1", x1: 0, y1: 0, x2: 10, y2: 10, mm: 5 }],
				setRulerMeasurements: noop,
				onReset: noop,
				imagingViewerNote: "",
				setImagingViewerNote: noop,
				imagingViewerSaveState: "saved",
				imagingViewerSaveTitle: {},
				imagingViewerSaveDetail: "",
				imagingViewerNoteReady: false,
				imagingViewerSessionReady: false,
				showNotes: false,
				isCorrectionOpen: true,
			}),
		);
		const modalHtml = renderToStaticMarkup(
			React.createElement(CbctMprImplantStudioModal, {
				isOpen: true,
				onClose: noop,
				patientName: "Тестовый Пациент",
			}),
		);
		const vp3dHtml = renderToStaticMarkup(
			React.createElement(CbctVolume3DViewport, { volume: null }),
		);

		for (const [name, html] of [
			["ImagingFilterRulerGroup", filterHtml],
			["ImagingOrientationGroup", orientHtml],
			["ImagingToolbarRightActions", rightHtml],
			["ImagingToolbar(correctionOpen)", toolbarOpenHtml],
			["CbctMprImplantStudioModal", modalHtml],
		] as const) {
			assert.ok(html.includes('data-radiology-darkroom="true"'), `${name} missing data-radiology-darkroom`);
			assert.ok(html.includes("--bg:var(--palette-graphite-950)"), `${name} missing DARKROOM_TOKEN_SCOPE --bg`);
			assert.ok(html.includes("color-scheme:dark"), `${name} missing color-scheme:dark`);
		}

		assert.ok(filterHtml.includes("bg-[var(--palette-teal-700)]"));
		assert.ok(orientHtml.includes("border-[var(--palette-teal-500)]"));
		assert.ok(modalHtml.includes("bg-[var(--palette-graphite-950)]"));

		const modalHtmlWithoutDock = modalHtml.replace(
			/<aside\b[^>]*data-testid="cbct-left-tool-dock"[^>]*>[\s\S]*?<\/aside>/,
			"",
		);
		for (const [name, html] of [
			["DicomQuickAccessTools(ribbon)", quickRibbonHtml],
			["DicomQuickAccessTools(dock)", quickDockHtml],
			["ImagingFilterRulerGroup", filterHtml],
			["ImagingOrientationGroup", orientHtml],
			["ImagingToolbarRightActions", rightHtml],
			["ImagingToolbar(correctionOpen)", toolbarOpenHtml],
			["CbctMprImplantStudioModal(excl. CbctLeftToolDock)", modalHtmlWithoutDock],
			["CbctVolume3DViewport", vp3dHtml],
		] as const) {
			GREEN_DARKROOM_HEX_RE.lastIndex = 0;
			assert.equal(GREEN_DARKROOM_HEX_RE.test(html), false, `${name} leaked legacy green-darkroom hex`);
		}
	});

	it("5. Russian ё fixes in LabOrderCardItem, labOrderActions & analyticsCatalogData; neuter participles preserved in analyticsCsvUtils", async () => {
		const cancelledHtml = renderToStaticMarkup(
			React.createElement(LabOrderCardItem, {
				order: {
					id: "ord-333",
					patientId: "pat-333",
					secureToken: "tok-333",
					status: "cancelled",
					createdAt: "2026-12-30T10:00:00.000Z",
				},
			}),
		);
		assert.ok(cancelledHtml.includes("Отменён"));
		assert.equal(cancelledHtml.includes("Отменен"), false);

		const toasts: ToastEventDetail[] = [];
		const off = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail);
		});
		const prevFetch = globalThis.fetch;
		const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		const prevCreateObjectUrl = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
		const prevRevokeObjectUrl = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");

		try {
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			let doneCount = 0;
			await transitionLabOrderStatus("ord-333", "cancelled", () => {
				doneCount += 1;
			});
			assert.equal(doneCount, 1);
			assert.equal(toasts[0]?.text, "Статус наряда изменён: Отменён");

			await deleteLabOrder("ord-333", () => {
				doneCount += 1;
			});
			assert.equal(doneCount, 2);
			assert.equal(toasts[1]?.text, "Заказ ЗТЛ удалён");

			globalThis.fetch = async () =>
				new Response(JSON.stringify({}), {
					status: 409,
					headers: { "content-type": "application/json" },
				});
			await deleteLabOrder("ord-333", () => {
				doneCount += 1;
			});
			assert.equal(doneCount, 2);
			assert.equal(toasts[2]?.text, "Невозможно удалить завершённый или заблокированный наряд");

			globalThis.fetch = async () =>
				new Response(JSON.stringify({ message: "Наряд уже передан в работу" }), {
					status: 409,
					headers: { "content-type": "application/json" },
				});
			await deleteLabOrder("ord-333", () => {
				doneCount += 1;
			});
			assert.equal(doneCount, 2);
			assert.equal(toasts[3]?.text, "Наряд уже передан в работу");

			// Capture CSV emitted by exportAnalyticsToCsv
			const capturedBlobs: Blob[] = [];
			Object.defineProperty(globalThis, "document", {
				configurable: true,
				value: {
					body: { appendChild: () => {}, removeChild: () => {} },
					createElement: () => ({
						setAttribute: () => {},
						click: () => {},
					}),
				},
			});
			Object.defineProperty(URL, "createObjectURL", {
				configurable: true,
				value: (blob: Blob) => {
					capturedBlobs.push(blob);
					return "blob:test-333";
				},
			});
			Object.defineProperty(URL, "revokeObjectURL", {
				configurable: true,
				value: () => {},
			});
			exportAnalyticsToCsv(createEmptyAnalyticsState("month"), "Клиника", "Europe/Moscow");
			const capturedBlob = capturedBlobs[0];
			assert.ok(capturedBlob !== undefined);
			const csvText = await capturedBlob.text();
			assert.ok(csvText.includes("финансовый отчёт"));
			assert.ok(csvText.includes("Завершённых приёмов:"));
			assert.equal(csvText.includes("финансовый отчет"), false);
			assert.equal(csvText.includes("Завершенных приёмов:"), false);
		} finally {
			off();
			globalThis.fetch = prevFetch;
			if (prevDocument) {
				Object.defineProperty(globalThis, "document", prevDocument);
			} else {
				Reflect.deleteProperty(globalThis, "document");
			}
			if (prevCreateObjectUrl) {
				Object.defineProperty(URL, "createObjectURL", prevCreateObjectUrl);
			} else {
				Reflect.deleteProperty(URL, "createObjectURL");
			}
			if (prevRevokeObjectUrl) {
				Object.defineProperty(URL, "revokeObjectURL", prevRevokeObjectUrl);
			} else {
				Reflect.deleteProperty(URL, "revokeObjectURL");
			}
		}

		// Grammatically correct neuter short participles in analyticsCsvUtils.ts must stay without ё
		const rows = buildManagerReportsRows({
			period: { from: "2026-12-01", to: "2026-12-31" },
			summary: {
				doctors: {
					rows: [
						{
							doctorName: "Врач Тест",
							revenueRub: 10000,
							appointmentsTotal: 2,
							appointmentsCompleted: 1,
							appointmentsCancelled: 1,
							appointmentsNoShow: 0,
						},
					],
				},
			},
			services: null,
			receivables: null,
			scheduleLoad: null,
		});
		const doctorHeader = rows.find((r) => r[0] === "Врач");
		assert.ok(doctorHeader);
		assert.ok(doctorHeader.includes("Завершено"));
		assert.ok(doctorHeader.includes("Отменено"));
		assert.equal(doctorHeader.includes("Завершёно"), false);
		assert.equal(doctorHeader.includes("Отменёно"), false);
	});
});
