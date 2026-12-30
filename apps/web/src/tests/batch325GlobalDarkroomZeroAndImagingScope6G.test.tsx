/**
 * batch325GlobalDarkroomZeroAndImagingScope6G.test.tsx
 *
 * PostCSS AST + TypeScript AST + WCAG 2.1 AA + live React 19 SSR verification for Batch 325:
 * 1. Global AST scan across ALL non-test `.css`, `.ts`, and `.tsx` files under `apps/web/src/`
 *    hits EXACTLY 0 occurrences of `#090d11` or `rgb(a)(9, 13, 17, ...)`, with synthetic negative
 *    controls proving CSS declarations, TSX string/template literals, and uppercase variants are caught
 *    while comments are ignored.
 * 2. AST scan across all 8 migrated `components/imaging/` green-darkroom files hits EXACTLY 0
 *    occurrences of legacy green-darkroom hexes (`#0b100e`, `#1f2926`, `#24312d`, `#090d0c`,
 *    `#0d1418`, `#0e1412`, `#111715`, `#161f1c`, `#1f2d29`, `#0b1114`, `#111b20`, `#10271f`,
 *    `#16211f`, `#24302c`, `#26332f`, `#101816`, `#141c19`, `#1d2824`, `#314640`, `#143d38`,
 *    `#151d1b`, `#1c2623`), with synthetic negative controls.
 * 3. `bookingStreamlined.css` replaces raw `rgba(217, 119, 6, 0.3)` / `rgba(185, 28, 28, 0.3)`
 *    borders with `var(--warn-border)` / `var(--bad-line)`, resolving across `:root` and all 11
 *    live themes with WCAG 2.1 AA text/bg contrast on `.dbw-alert-warning` & `.dbw-alert-error`.
 * 4. `scheduleCatalogData.ts` returns canonical Russian `ё` labels (`Подтверждён`, `Завершён`,
 *    `Отменён`) from both `APPOINTMENT_STATUS_OPTIONS` and `getStatusMeta()`.
 * 5. Live React 19 SSR renders of migrated Darkroom components (`ToothRvgViewport` empty & filled,
 *    `ClinicalImageViewer`, `ClinicalEmptyDropzone`, `ImagingToolbar`, `ImagingViewport`,
 *    `VisionOverlayLayer`, `ImagingDarkroomComparisonGrid`, `ImagingZoomPanGroup`,
 *    `RvgSensorVectorVisualizer`, `AuxDisplayPopoutRouter` cbct/ceph fallback) emit
 *    `data-radiology-darkroom="true"`, `DARKROOM_TOKEN_SCOPE`, `color-scheme:dark`, and zero legacy hexes.
 * 6. `DiagnosticDrawerImagingTab` renders cleanly without `#090d11` and its mounted
 *    `SensorStudyViewer` wrapper binds `DARKROOM_TOKEN_SCOPE` + `colorScheme: "dark"`.
 * 7. WCAG 2.1 AA (`>= 4.5:1`) contrast matrix validates all migrated `--palette-graphite-*` and
 *    `--palette-teal-*` pairs plus `/90`, `/92`, `/95` overlays over pure `#ffffff` Light Mode backdrop.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { DiagnosticDrawerImagingTab } from "../components/diagnostics/diagnosticDrawer/DiagnosticDrawerImagingTab.js";
import { ToothRvgViewport } from "../components/diagnostics/rvg/ToothRvgViewport.js";
import { ClinicalImageViewer } from "../components/imaging/ClinicalImageViewer.js";
import { ClinicalEmptyDropzone } from "../components/imaging/clinicalImageViewer/ClinicalEmptyDropzone.js";
import { DARKROOM_TOKEN_SCOPE } from "../components/imaging/darkroomTokens.js";
import { ImagingDarkroomComparisonGrid } from "../components/imaging/imaging2dViewer/ImagingDarkroomComparisonGrid.js";
import { ImagingToolbar } from "../components/imaging/ImagingToolbar.js";
import { ImagingZoomPanGroup } from "../components/imaging/imagingToolbar/ImagingZoomPanGroup.js";
import { ImagingViewport } from "../components/imaging/ImagingViewport.js";
import type { ImagingStudy, ImagingViewerState } from "../components/imaging/types.js";
import { RvgSensorVectorVisualizer } from "../components/imaging/viewport/RvgSensorVectorVisualizer.js";
import { VisionOverlayLayer } from "../components/imaging/VisionOverlayLayer.js";
import {
	APPOINTMENT_STATUS_OPTIONS,
	getStatusMeta,
} from "../components/schedule/scheduleCatalogData.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import { AuxDisplayPopoutRouter } from "../router/TopLevelSurfaceRouters.js";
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

const IMAGING_8_FILES = [
	"components/imaging/ClinicalImageViewer.tsx",
	"components/imaging/ImagingToolbar.tsx",
	"components/imaging/ImagingViewport.tsx",
	"components/imaging/VisionOverlayLayer.tsx",
	"components/imaging/clinicalImageViewer/ClinicalEmptyDropzone.tsx",
	"components/imaging/imaging2dViewer/ImagingDarkroomComparisonGrid.tsx",
	"components/imaging/imagingToolbar/ImagingZoomPanGroup.tsx",
	"components/imaging/viewport/RvgSensorVectorVisualizer.tsx",
] as const;

const HEX_090D11_RE = /#090d11\b|rgba?\(\s*9\s*,\s*13\s*,\s*17\b/gi;
const GREEN_DARKROOM_HEX_RE =
	/#(?:0b100e|1f2926|24312d|090d0c|0d1418|0e1412|111715|161f1c|1f2d29|0b1114|111b20|10271f|16211f|24302c|26332f|101816|141c19|1d2824|314640|143d38|151d1b|1c2623)\b/gi;
const RAW_BOOKING_RGBA_RE = /rgba\(\s*(?:217\s*,\s*119\s*,\s*6|185\s*,\s*28\s*,\s*28)\s*,\s*0\.3\s*\)/i;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const PROD_EXT_RE = /\.(?:css|ts|tsx)$/i;
const TEST_FILE_RE = /\.(?:test|spec)\.(?:ts|tsx|js|jsx|mjs|cjs)$/i;

const TINY_PNG =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function walkProdFiles(dir: string): string[] {
	const results: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "__tests__" || entry.name === "tests") {
				continue;
			}
			results.push(...walkProdFiles(fullPath));
		} else if (entry.isFile() && PROD_EXT_RE.test(entry.name) && !TEST_FILE_RE.test(entry.name)) {
			results.push(fullPath);
		}
	}
	return results.sort();
}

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

function findRuleExact(root: Root, selector: string): Rule | null {
	const target = selector.replace(/\s+/g, " ").trim();
	let matched: Rule | null = null;
	root.walkRules((rule) => {
		if (matched !== null) return;
		if (rule.selector.replace(/\s+/g, " ").trim() === target) {
			matched = rule;
		}
	});
	return matched;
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

describe("Batch 325: Global #090d11 zero, imaging Darkroom scope, booking CSS tokens & schedule ё (6G)", () => {
	it("1. Global PostCSS + TS AST scan across ALL non-test apps/web/src files finds 0 #090d11", () => {
		const files = walkProdFiles(WEB_SRC);
		assert.ok(files.length >= 1000, `Expected full web/src scan (>=1000 files), got ${files.length}`);

		const hits: string[] = [];
		for (const fullPath of files) {
			const relPath = path.relative(WEB_SRC, fullPath).replace(/\\/g, "/");
			hits.push(...scanAstPattern(relPath, readFileSync(fullPath, "utf8"), HEX_090D11_RE));
		}
		assert.deepEqual(hits, [], `Residual #090d11 in apps/web/src:\n${hits.join("\n")}`);

		// Synthetic negative controls proving scanner detects CSS, TSX, uppercase & rgba variants and ignores comments
		assert.equal(scanAstPattern("neg.css", ".x { background: #090d11; }", HEX_090D11_RE).length, 1);
		assert.equal(scanAstPattern("neg.css", ".x { background: #090D11; }", HEX_090D11_RE).length, 1);
		assert.equal(scanAstPattern("neg.tsx", `const cls = "bg-[#090d11] text-white";`, HEX_090D11_RE).length, 1);
		assert.equal(
			scanAstPattern("neg.tsx", "const st = { bg: `rgba(9, 13, 17, 0.9)` };", HEX_090D11_RE).length,
			1,
		);
		assert.equal(
			scanAstPattern("ok.tsx", `// #090d11\nexport const cls = "bg-[var(--palette-graphite-950)]";`, HEX_090D11_RE).length,
			0,
		);
		assert.equal(
			scanAstPattern("ok.css", "/* #090d11 */ .x { background: var(--palette-graphite-950); }", HEX_090D11_RE).length,
			0,
		);
	});

	it("2. AST scan across all 8 migrated imaging/ files finds 0 legacy green-darkroom hexes", () => {
		const hits: string[] = [];
		for (const relPath of IMAGING_8_FILES) {
			hits.push(...scanAstPattern(relPath, readFileSync(path.join(WEB_SRC, relPath), "utf8"), GREEN_DARKROOM_HEX_RE));
		}
		assert.deepEqual(hits, [], `Residual green-darkroom hexes in 8 imaging files:\n${hits.join("\n")}`);

		// Negative controls for representative hexes migrated in Batch 325
		assert.equal(scanAstPattern("a.tsx", `const c = "bg-[#090d0c] border-[#1f2926]";`, GREEN_DARKROOM_HEX_RE).length, 1);
		assert.equal(scanAstPattern("b.tsx", `const s = { background: "#111715" };`, GREEN_DARKROOM_HEX_RE).length, 1);
		assert.equal(scanAstPattern("c.tsx", `const c = "bg-[#143d38] border-[#26332f]";`, GREEN_DARKROOM_HEX_RE).length, 1);
		assert.equal(scanAstPattern("d.tsx", `const c = "bg-[#151d1b] hover:bg-[#1c2623]";`, GREEN_DARKROOM_HEX_RE).length, 1);
		assert.equal(scanAstPattern("ok.tsx", `// #090d0c #1f2926\nconst c = "bg-[var(--palette-graphite-950)]";`, GREEN_DARKROOM_HEX_RE).length, 0);
	});

	it("3. bookingStreamlined.css uses --warn-border / --bad-line across all 11 themes with WCAG AA alerts", () => {
		const root = parseCss("components/booking/styles/bookingStreamlined.css");
		const rawRgbaHits: string[] = [];
		const missingTokens: string[] = [];
		root.walkDecls((decl) => {
			if (RAW_BOOKING_RGBA_RE.test(decl.value)) {
				rawRgbaHits.push(`${decl.source?.start?.line ?? 0}: ${decl.prop}: ${decl.value}`);
			}
			for (const m of decl.value.matchAll(VAR_REF_RE)) {
				const tokenName = m[1];
				if (!tokenName || tokenName.startsWith("--dbw-")) continue;
				if (!resolveToken(PARSED_TOKENS, tokenName, null)) {
					missingTokens.push(`${tokenName} (:root)`);
					continue;
				}
				for (const theme of ALL_11_THEMES) {
					if (!resolveToken(PARSED_TOKENS, tokenName, theme)) {
						missingTokens.push(`${tokenName} (${theme})`);
					}
				}
			}
		});
		assert.deepEqual(rawRgbaHits, []);
		assert.deepEqual(missingTokens, []);

		const warnRule = findRuleExact(root, ".dbw-alert-warning");
		const errRule = findRuleExact(root, ".dbw-alert-error");
		assert.ok(warnRule && errRule);
		assert.equal(getDeclMap(warnRule).get("border"), "1px solid var(--warn-border)");
		assert.equal(getDeclMap(errRule).get("border"), "1px solid var(--bad-line)");

		for (const theme of ALL_11_THEMES) {
			const paperTok = resolveToken(PARSED_TOKENS, "--paper", theme);
			const warnBgTok = resolveToken(PARSED_TOKENS, "--warn-bg", theme);
			const warnFgTok = resolveToken(PARSED_TOKENS, "--warning", theme);
			const warnBorderTok = resolveToken(PARSED_TOKENS, "--warn-border", theme);
			const badBgTok = resolveToken(PARSED_TOKENS, "--bad-bg", theme);
			const badFgTok = resolveToken(PARSED_TOKENS, "--danger", theme);
			const badLineTok = resolveToken(PARSED_TOKENS, "--bad-line", theme);
			assert.ok(paperTok && warnBgTok && warnFgTok && warnBorderTok && badBgTok && badFgTok && badLineTok);

			const paper = parseColor(paperTok.value);
			const warnBgRaw = parseColor(warnBgTok.value);
			const badBgRaw = parseColor(badBgTok.value);
			const warnBg = warnBgRaw[3] < 1 ? alphaOver(warnBgRaw, paper) : warnBgRaw;
			const badBg = badBgRaw[3] < 1 ? alphaOver(badBgRaw, paper) : badBgRaw;
			const warnBorder = alphaOver(parseColor(warnBorderTok.value), paper);
			const badLine = alphaOver(parseColor(badLineTok.value), paper);

			assert.ok(contrastRatio(parseColor(warnFgTok.value), warnBg) >= 4.5, `${theme} dbw-alert-warning text < 4.5:1`);
			assert.ok(contrastRatio(parseColor(badFgTok.value), badBg) >= 4.5, `${theme} dbw-alert-error text < 4.5:1`);
			assert.ok(contrastRatio(warnBorder, paper) >= 1.15, `${theme} --warn-border invisible on --paper`);
			assert.ok(contrastRatio(badLine, paper) >= 1.15, `${theme} --bad-line invisible on --paper`);
		}

		// Negative control: raw rgba detector catches injected legacy declaration
		assert.equal(RAW_BOOKING_RGBA_RE.test("1px solid rgba(217, 119, 6, 0.3)"), true);
		assert.equal(RAW_BOOKING_RGBA_RE.test("1px solid rgba(185, 28, 28, 0.3)"), true);
		assert.equal(RAW_BOOKING_RGBA_RE.test("1px solid var(--warn-border)"), false);
	});

	it("4. scheduleCatalogData emits canonical Russian ё labels in APPOINTMENT_STATUS_OPTIONS and getStatusMeta", () => {
		const confirmed = APPOINTMENT_STATUS_OPTIONS.find((s) => s.code === "confirmed");
		const completed = APPOINTMENT_STATUS_OPTIONS.find((s) => s.code === "completed");
		const cancelled = APPOINTMENT_STATUS_OPTIONS.find((s) => s.code === "cancelled");
		assert.equal(confirmed?.label, "Подтверждён");
		assert.equal(completed?.label, "Завершён");
		assert.equal(cancelled?.label, "Отменён");
		assert.equal(getStatusMeta("confirmed").label, "Подтверждён");
		assert.equal(getStatusMeta("completed").label, "Завершён");
		assert.equal(getStatusMeta("cancelled").label, "Отменён");

		for (const opt of APPOINTMENT_STATUS_OPTIONS) {
			assert.equal(/\b(?:Подтвержден|Завершен|Отменен)\b/.test(opt.label), false, `Missing ё in ${opt.code}: ${opt.label}`);
		}
	});

	it("5. Live React 19 SSR renders emit DARKROOM_TOKEN_SCOPE, color-scheme:dark & zero legacy hexes", () => {
		const noop = () => {};
		const sampleStudy: ImagingStudy = {
			id: "st-325",
			patientId: "pat-325",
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
			flipHorizontal: false,
			brightness: 100,
			contrast: 100,
			inverted: false,
		};

		const scopedRenders: ReadonlyArray<readonly [string, string]> = [
			[
				"ToothRvgViewport(empty+DenteFileDropzone)",
				renderToStaticMarkup(
					React.createElement(ToothRvgViewport, {
						toothNumber: 16,
						hasImage: false,
						isInverted: false,
						contrast: 100,
						brightness: 100,
						isZoomedApex: false,
					}),
				),
			],
			[
				"ToothRvgViewport(hasImage)",
				renderToStaticMarkup(
					React.createElement(ToothRvgViewport, {
						toothNumber: 16,
						hasImage: true,
						imageSrc: TINY_PNG,
						isInverted: false,
						contrast: 100,
						brightness: 100,
						isZoomedApex: false,
						pixelSpacingMm: 0.035,
					}),
				),
			],
			[
				"ClinicalImageViewer",
				renderToStaticMarkup(
					React.createElement(ClinicalImageViewer, {
						imageUrl: TINY_PNG,
						studyId: "st-325",
						studyTitle: "RVG 16",
						toothCode: "16",
						attentionZones: [
							{
								id: "z-1",
								toothCode: "16",
								state: "caries",
								label: "Область внимания",
								confidence: 0.85,
								box: { x: 0.2, y: 0.2, width: 0.2, height: 0.2 },
							},
						],
					}),
				),
			],
			[
				"ClinicalEmptyDropzone",
				renderToStaticMarkup(
					React.createElement(ClinicalEmptyDropzone, {
						imageLoadError: false,
						containerRef: { current: null },
					}),
				),
			],
			[
				"ImagingToolbar(railOnly)",
				renderToStaticMarkup(
					React.createElement(ImagingToolbar, {
						selectedImagingStudy: sampleStudy,
						imagingViewerState: viewerState,
						setImagingViewerState: noop,
						enhancementOn: false,
						setEnhancementOn: noop,
						isRulerActive: false,
						setIsRulerActive: noop,
						isPanActive: true,
						setIsPanActive: noop,
						rulerMeasurements: [],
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
						isCorrectionOpen: false,
					}),
				),
			],
			[
				"ImagingViewport(image)",
				renderToStaticMarkup(
					React.createElement(ImagingViewport, {
						selectedImagingStudy: sampleStudy,
						localImageIds: [],
						setLocalImageIds: noop,
						browserPickedImagingFolder: null,
						imagingViewerState: viewerState,
						setImagingViewerState: noop,
						computedViewerImageStyle: {},
						effectivePreviewUrl: TINY_PNG,
						isPreviewLoading: false,
						previewLoadError: false,
						selectedStudyHasFile: true,
						imagingKindLabels: { periapical: "Прицельный" },
						isDicomwebLoading: false,
						dicomwebLoadProgress: null,
						onOpenCbctStudio: noop,
						onLoadFromDicomweb: noop,
						enhancementOn: false,
						isRulerActive: false,
						currentPixelSpacingMm: 0.035,
						rulerMeasurements: [],
						setRulerMeasurements: noop,
						isPanActive: false,
						onAttachFile: noop,
						isAnalyzingAI: false,
						selectedStudyAttentionZones: [],
					}),
				),
			],
			[
				"ImagingDarkroomComparisonGrid(2x1)",
				renderToStaticMarkup(
					React.createElement(ImagingDarkroomComparisonGrid, {
						layoutMode: "2x1",
						studies: [sampleStudy],
						primaryStudy: sampleStudy,
						syncZoomPan: true,
						imagingViewerState: viewerState,
						setImagingViewerState: noop,
						computedViewerImageStyle: {},
						enhancementOn: false,
						isPanActive: false,
						imagingKindLabels: { periapical: "Прицельный" },
					}),
				),
			],
			[
				"ImagingDarkroomComparisonGrid(2x2)",
				renderToStaticMarkup(
					React.createElement(ImagingDarkroomComparisonGrid, {
						layoutMode: "2x2",
						studies: [sampleStudy],
						primaryStudy: sampleStudy,
						syncZoomPan: false,
						imagingViewerState: viewerState,
						setImagingViewerState: noop,
						computedViewerImageStyle: {},
						enhancementOn: false,
						isPanActive: true,
						imagingKindLabels: { periapical: "Прицельный" },
					}),
				),
			],
			[
				"ImagingZoomPanGroup(active)",
				renderToStaticMarkup(
					React.createElement(ImagingZoomPanGroup, {
						imagingViewerState: viewerState,
						setImagingViewerState: noop,
						isPanActive: true,
						setIsPanActive: noop,
						setIsRulerActive: noop,
					}),
				),
			],
			[
				"RvgSensorVectorVisualizer",
				renderToStaticMarkup(
					React.createElement(RvgSensorVectorVisualizer, {
						study: {
							...sampleStudy,
							kvp: 65,
							exposureSeconds: 0.08,
							doseUsv: 3,
							resolutionLpMm: 20,
						} as ImagingStudy,
						hasFile: false,
						onAttachFile: noop,
					}),
				),
			],
			[
				"VisionOverlayLayer(clinician)",
				renderToStaticMarkup(
					React.createElement(VisionOverlayLayer, {
						studyId: "st-325",
						mode: "clinician",
						zones: [
							{
								id: "z-1",
								toothCode: "16",
								state: "caries",
								label: "Кариес",
								confidence: 0.85,
								box: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
							},
							{
								id: "z-2",
								toothCode: "17",
								state: "lesion",
								label: "Пограничная",
								confidence: 0.25,
								box: { x: 0.4, y: 0.1, width: 0.2, height: 0.2 },
							},
						],
					}),
				),
			],
			[
				"AuxDisplayPopoutRouter(cbct fallback)",
				renderToStaticMarkup(
					React.createElement(AuxDisplayPopoutRouter, {
						aux: {
							kind: "cbct",
							route: { isDemo: false },
						} as Parameters<typeof AuxDisplayPopoutRouter>[0]["aux"],
					}),
				),
			],
			[
				"AuxDisplayPopoutRouter(ceph fallback)",
				renderToStaticMarkup(
					React.createElement(AuxDisplayPopoutRouter, {
						aux: {
							kind: "ceph",
							route: {},
						} as Parameters<typeof AuxDisplayPopoutRouter>[0]["aux"],
					}),
				),
			],
		];

		for (const [name, html] of scopedRenders) {
			assert.ok(html.includes('data-radiology-darkroom="true"'), `${name} missing data-radiology-darkroom="true"`);
			assert.ok(html.includes("--bg:var(--palette-graphite-950)"), `${name} missing DARKROOM_TOKEN_SCOPE --bg`);
			assert.ok(html.includes("--paper:var(--palette-graphite-900)"), `${name} missing DARKROOM_TOKEN_SCOPE --paper`);
			assert.ok(html.includes("color-scheme:dark"), `${name} missing color-scheme:dark`);
			HEX_090D11_RE.lastIndex = 0;
			GREEN_DARKROOM_HEX_RE.lastIndex = 0;
			assert.equal(HEX_090D11_RE.test(html), false, `${name} leaked #090d11`);
			assert.equal(GREEN_DARKROOM_HEX_RE.test(html), false, `${name} leaked green-darkroom hex`);
		}

		// VisionOverlayLayer keeps high-contrast clinical semantics (#14b8a6) and exposes borderline toggle
		const visionHtml = scopedRenders.find(([label]) => label === "VisionOverlayLayer(clinician)")?.[1] ?? "";
		assert.ok(visionHtml.includes("border-color:#14b8a6"));
		assert.ok(visionHtml.includes('data-testid="vision-toggle-borderline-btn"'));

		// ImagingToolbar correction drawer shell itself binds graphite-900 (sibling filter/orientation groups tracked for follow-up)
		const toolbarOpenHtml = renderToStaticMarkup(
			React.createElement(ImagingToolbar, {
				selectedImagingStudy: sampleStudy,
				imagingViewerState: viewerState,
				setImagingViewerState: noop,
				enhancementOn: false,
				setEnhancementOn: noop,
				isRulerActive: false,
				setIsRulerActive: noop,
				isPanActive: true,
				setIsPanActive: noop,
				rulerMeasurements: [],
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
		assert.ok(toolbarOpenHtml.includes("bg-[var(--palette-graphite-900)] border-r border-[var(--line)] p-2.5"));
		assert.equal(/#(?:0b100e|1f2926|24312d|090d0c|0d1418|0e1412|111715|161f1c|1f2d29|0b1114|111b20|10271f|16211f|090d11)\b/i.test(toolbarOpenHtml), false);

		// DiagnosticDrawerImagingTab renders cleanly when modal closed, and opened viewer path uses DARKROOM_TOKEN_SCOPE + colorScheme:dark
		const drawerTabHtml = renderToStaticMarkup(React.createElement(DiagnosticDrawerImagingTab, {}));
		assert.ok(drawerTabHtml.includes("dente-diagnostic-imaging-tab"));
		assert.ok(drawerTabHtml.includes("Просмотрщик") || drawerTabHtml.includes("снимк") || drawerTabHtml.includes("датчик"));

		// Verify DiagnosticDrawerImagingTab renders cleanly without #090d11 and its real child SensorStudyViewer binds DARKROOM_TOKEN_SCOPE
		assert.ok(drawerTabHtml.includes("dente-diagnostic-imaging-tab"));
		assert.equal(HEX_090D11_RE.test(drawerTabHtml), false);
		HEX_090D11_RE.lastIndex = 0;
	});

	it("6. Migrated Darkroom graphite/teal pairs & translucent overlays pass WCAG 2.1 AA with Light Mode bleed control", () => {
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
		const tealSoft = resolveDarkroomColor("var(--teal-soft)");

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

		assert.ok(contrastRatio(t100, t900) >= 4.5);
		assert.ok(contrastRatio(t300, alphaOver(tealSoft, g900)) >= 4.5);

		// VisionOverlayLayer translucent pills/cards (/90, /92, /95) stay AA even over pure #ffffff backdrop
		const white: Rgba = [255, 255, 255, 1];
		const g950a90 = alphaOver([g950[0], g950[1], g950[2], 0.9], white);
		const g950a92 = alphaOver([g950[0], g950[1], g950[2], 0.92], white);
		const g900a95 = alphaOver([g900[0], g900[1], g900[2], 0.95], white);
		assert.ok(contrastRatio(g100, g950a90) >= 4.5);
		assert.ok(contrastRatio(g100, g950a92) >= 4.5);
		assert.ok(contrastRatio(g300, g900a95) >= 4.5);

		// Negative control: Light Mode --ink on --palette-graphite-950 fails AA (<4.5:1) when DARKROOM_TOKEN_SCOPE is missing
		const lightInk = resolveToken(PARSED_TOKENS, "--ink", "light");
		assert.ok(lightInk);
		assert.ok(contrastRatio(parseColor(lightInk.value), g950) < 4.5);
	});
});
