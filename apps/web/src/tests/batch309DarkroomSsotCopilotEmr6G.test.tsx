/**
 * batch309DarkroomSsotCopilotEmr6G.test.tsx
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA + live React 19 SSR verification for Batch 309:
 * 1. Canonical `DARKROOM_TOKEN_SCOPE` & `DARKROOM_CLEAR_COLOR_HEX` SSOT in `imaging/darkroomTokens.ts`:
 *    - matches `--palette-graphite-950` (`#0b1110`) from `01-tokens.css`
 *    - passes WCAG 2.1 AA (>= 4.5:1) for all semantic foreground/background pairs on Darkroom surfaces
 *    - SSR markup of all migrated imaging viewers/modals/bars emits `data-radiology-darkroom="true"`,
 *      canonical `--palette-graphite-*` tokens, and zero `#0f151b` / `#1e2933` / `#090d11`.
 * 2. `CopilotVoiceStenographer.css` & `copilotStudio.css`:
 *    - zero `color: #fff|#ffffff|white` literals
 *    - active/recording mic buttons (including `:hover`) pass WCAG 2.1 AA (>= 4.5:1) across all 11 themes
 *    - negative controls prove legacy `#ffffff` on dark/night/cyber_xray `--danger`/`--rose` fails AA.
 * 3. `apps/web/src/components/emr/emrStyles/*.css` (all 8 files):
 *    - 100% of `[data-theme="dark"]` selectors cover all 6 dark themes + `html.dark` + `.dark`
 *    - `emrDiagnosisAndBlack.css` eliminates raw status/link hexes (`#059669`, `#d97706`, `#dc2626`, `#0284c7`, etc.)
 *    - approved button, CMO pills, trigger link, rejected badge, allergy warning, norm pill & SOAP badge
 *      pass WCAG 2.1 AA (>= 4.5:1) across all 11 themes (with negative controls on legacy hex pairs).
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DARKROOM_CLEAR_COLOR_HEX,
	DARKROOM_TOKEN_SCOPE,
} from "../components/imaging/darkroomTokens.js";
import { DentalUniversal3DViewer } from "../components/imaging/DentalUniversal3DViewer.js";
import { DicomAiFindingsDrawer } from "../components/imaging/DicomAiFindingsDrawer.js";
import { DicomQuickAccessBar } from "../components/imaging/dicomToolboxRibbonModules/DicomQuickAccessBar.js";
import { DicomWindowLevelFilters } from "../components/imaging/dicomToolboxRibbonModules/DicomWindowLevelFilters.js";
import { DicomViewerModal } from "../components/imaging/DicomViewerModal.js";
import { DicomViewerModalDropzone } from "../components/imaging/dicomViewerModal/DicomViewerModalDropzone.js";
import { DicomViewerModalHeader } from "../components/imaging/dicomViewerModal/DicomViewerModalHeader.js";
import { Imaging2dViewerSection } from "../components/imaging/Imaging2dViewerSection.js";
import { ImagingStudyThumbnail } from "../components/imaging/ImagingStudyThumbnail.js";
import { DEFAULT_PATIENT_SCANS, PlanScanViewerModal } from "../components/imaging/PlanScanViewerModal.js";
import { defaultImagingViewerState } from "../constants/imagingConstants.js";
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

const DARK_6_THEMES = [
	"dark",
	"night",
	"oled",
	"ocean",
	"emerald",
	"cyber_xray",
] as const;

const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;
const LEGACY_DARKROOM_HEXES = ["#0f151b", "#1e2933", "#090d11", "#151e26", "#16202a", "#1b2631", "#23303d", "#243242", "#2d3c4a"] as const;
const WHITE_LITERAL_RE = /^(?:#fff|#ffffff|white)$/i;
const BANNED_EMR_DIAG_HEX_RE = /#(?:059669|047857|10b981|d97706|f59e0b|dc2626|ef4444|0284c7|b91c1c|fca5a5)\b/i;

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function listEmrStyleFiles(): string[] {
	const emrStylesDir = path.join(WEB_SRC, "components/emr/emrStyles");
	return readdirSync(emrStylesDir).filter((f) => f.endsWith(".css")).sort();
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

function normalizeSelector(selector: string): string {
	return selector.replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").trim();
}

function findRule(root: Root, selector: string): Rule | null {
	const target = normalizeSelector(selector);
	let matched: Rule | null = null;
	root.walkRules((rule) => {
		if (matched !== null) return;
		if (normalizeSelector(rule.selector) === target) {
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

function resolveThemeColor(expr: string, theme: Exclude<ThemeMode, "auto">): Rgba {
	const varMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(expr.trim());
	if (varMatch?.[1]) {
		const tok = resolveToken(PARSED_TOKENS, varMatch[1], theme);
		if (tok) return parseColor(tok.value);
		if (varMatch[2]) return parseColor(varMatch[2].trim());
		throw new Error(`Missing token ${varMatch[1]} in theme ${theme}`);
	}
	return parseColor(expr);
}

function resolveDarkroomColor(expr: string, depth = 0): Rgba {
	assert.ok(depth <= 6, `Cyclic Darkroom token reference for ${expr}`);
	const varMatch = /^var\(\s*(--[\w-]+)\s*\)$/.exec(expr.trim());
	if (varMatch?.[1]) {
		const name = varMatch[1];
		const local = DARKROOM_TOKEN_SCOPE[name as `--${string}`];
		if (local) return resolveDarkroomColor(local, depth + 1);
		const tok = resolveToken(PARSED_TOKENS, name, "light");
		assert.ok(tok, `Missing token ${name} in Darkroom scope / :root`);
		return parseColor(tok.value);
	}
	return parseColor(expr);
}

function assertRuleAaAll11Themes(
	label: string,
	fgExpr: string,
	bgExpr: string | null,
	minRatio = 4.5,
): void {
	assert.ok(fgExpr.length > 0, `${label} missing foreground color`);
	assert.equal(WHITE_LITERAL_RE.test(fgExpr.trim()), false, `${label} must not hardcode white foreground`);
	for (const theme of ALL_11_THEMES) {
		const rawFg = resolveThemeColor(fgExpr, theme);
		const backdrops = bgExpr === null ? SOLID_BACKDROPS : (["--paper", "--paper-soft", "--paper-strong"] as const);
		for (const bdTok of backdrops) {
			const backdrop = resolveThemeColor(`var(${bdTok})`, theme);
			const rawBg = bgExpr === null ? backdrop : resolveThemeColor(bgExpr, theme);
			const bg = rawBg[3] < 1 ? alphaOver(rawBg, backdrop) : rawBg;
			const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
			const ratio = contrastRatio(fg, bg);
			assert.ok(
				ratio >= minRatio,
				`${theme} ${label}: ${fgExpr} on ${bgExpr ?? bdTok} (over ${bdTok}) = ${ratio.toFixed(2)}:1 < ${minRatio}:1`,
			);
		}
	}
}

describe("Batch 309: Darkroom token SSOT, Copilot white fix & EMR 6-dark WCAG AA (6G)", () => {
	it("1. DARKROOM_TOKEN_SCOPE & DARKROOM_CLEAR_COLOR_HEX match 01-tokens.css and pass WCAG 2.1 AA", () => {
		const graphite950 = resolveToken(PARSED_TOKENS, "--palette-graphite-950", "light");
		assert.ok(graphite950);
		assert.equal(
			`#${DARKROOM_CLEAR_COLOR_HEX.toString(16).padStart(6, "0")}`,
			graphite950.value.toLowerCase(),
			"DARKROOM_CLEAR_COLOR_HEX must match --palette-graphite-950",
		);

		const bg = resolveDarkroomColor("var(--bg)");
		const paper = resolveDarkroomColor("var(--paper)");
		const paperSoft = resolveDarkroomColor("var(--paper-soft)");
		const paperStrong = resolveDarkroomColor("var(--paper-strong)");
		const surfaces: ReadonlyArray<readonly [string, Rgba]> = [
			["--bg", bg],
			["--paper", paper],
			["--paper-soft", paperSoft],
			["--paper-strong", paperStrong],
		];

		for (const [name, surface] of surfaces) {
			assert.ok(surface[0] < 35 && surface[1] < 45 && surface[2] < 45, `${name} must stay dark graphite`);
		}

		for (const fgTok of ["--ink", "--ink-2", "--ink-muted", "--muted", "--primary-text", "--teal-text"] as const) {
			const fg = resolveDarkroomColor(`var(${fgTok})`);
			for (const [surfName, surf] of surfaces) {
				const ratio = contrastRatio(fg, surf);
				assert.ok(ratio >= 4.5, `Darkroom ${fgTok} on ${surfName} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}

		const primaryPairs: ReadonlyArray<readonly [string, string, string]> = [
			["--primary-fg", "var(--primary)", "primary CTA"],
			["--warning", "var(--warning-soft)", "warning"],
			["--warn-fg", "var(--warn-bg)", "warn"],
			["--danger", "var(--danger-soft)", "danger"],
			["--bad-fg", "var(--bad-bg)", "bad"],
			["--ok-fg", "var(--ok-bg)", "ok"],
			["--primary-text", "var(--teal-soft)", "teal-soft"],
			["--primary-text", "var(--teal-surface)", "teal-surface"],
			["--palette-teal-100", "var(--palette-teal-900)", "active correction toggle"],
			["--palette-teal-300", "var(--palette-teal-900)", "active protocol/norma"],
		];
		for (const [fgExpr, bgExpr, label] of primaryPairs) {
			const rawFg = resolveDarkroomColor(fgExpr.startsWith("--") ? `var(${fgExpr})` : fgExpr);
			const rawBg = resolveDarkroomColor(bgExpr);
			for (const [surfName, surf] of surfaces) {
				const composedBg = rawBg[3] < 1 ? alphaOver(rawBg, surf) : rawBg;
				const ratio = contrastRatio(rawFg, composedBg);
				assert.ok(ratio >= 4.5, `Darkroom ${label} over ${surfName} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}
	});

	it("2. All migrated imaging viewers, modals, drawers & bars emit Darkroom SSOT and zero legacy blue-slate hexes", () => {
		const noop = () => {};
		const measureRef = { current: null as HTMLDivElement | null };
		const protocolsRef = { current: null as HTMLDivElement | null };
		const dummyStudy = {
			id: "st-1",
			patientId: "p-1",
			title: "Прицельный снимок зуба 36",
			kind: "rvg" as const,
			fileName: "rvg36.png",
			previewUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
			toothCode: "36",
		};
		const extendedVp = {
			...defaultImagingViewerState,
			zoom: 1,
			panX: 0,
			panY: 0,
			activeTool: "pan" as const,
			windowWidth: 2000,
			windowCenter: 500,
			brightness: 100,
			contrast: 100,
			sharpen: 0,
			invert: false,
			emboss: false,
			pseudoColor: "none" as const,
			smooth: false,
			mip: false,
			maxRes: false,
			vr: false,
			opacity: 1,
			rotationDeg: 0,
			flipHorizontal: false,
		};

		const renders: ReadonlyArray<readonly [string, string, boolean]> = [
			[
				"DicomAiFindingsDrawer",
				renderToStaticMarkup(
					React.createElement(DicomAiFindingsDrawer, {
						isOpen: true,
						onClose: noop,
						plan: null,
						selectedFindingCodes: new Set<string>(),
						setSelectedFindingCodes: noop,
						appliedToothCodes: [],
						formulaFailure: null,
						aiReport: null,
						isApplyingToChart: false,
						onApplyFindingsToChart: noop,
					}),
				),
				true,
			],
			[
				"DentalUniversal3DViewer",
				renderToStaticMarkup(
					React.createElement(DentalUniversal3DViewer, { patientName: "Тестов", toothCode: "36" }),
				),
				true,
			],
			[
				"DicomViewerModal",
				renderToStaticMarkup(
					React.createElement(DicomViewerModal, {
						isOpen: true,
						onClose: noop,
						patientName: "Тестов",
						toothFdiCode: "36",
					}),
				),
				true,
			],
			[
				"Imaging2dViewerSection",
				renderToStaticMarkup(
					React.createElement(Imaging2dViewerSection, {
						selectedImagingStudy: dummyStudy,
						localImageIds: [],
						setLocalImageIds: noop,
						browserPickedImagingFolder: null,
						imagingViewerState: defaultImagingViewerState,
						setImagingViewerState: noop,
						computedViewerImageStyle: {},
						effectivePreviewUrl: dummyStudy.previewUrl,
						isPreviewLoading: false,
						previewLoadError: false,
						selectedStudyHasFile: true,
						imagingKindLabels: { rvg: "RVG" },
						isDicomwebLoading: false,
						dicomwebLoadProgress: null,
						onOpenCbctStudio: noop,
						onLoadFromDicomweb: noop,
						enhancementOn: false,
						setEnhancementOn: noop,
						isRulerActive: false,
						setIsRulerActive: noop,
						currentPixelSpacingMm: 0.035,
						rulerMeasurements: [],
						setRulerMeasurements: noop,
						isPanActive: false,
						setIsPanActive: noop,
						pickBrowserImagingFiles: noop,
						isAnalyzingAI: false,
						onAnalyzeAI: noop,
						selectedStudySummary: null,
						selectedStudyToothUpdates: [],
						selectedStudyAttentionZones: [],
						pendingAiProposal: null,
						setPendingAiProposal: noop,
						activeAppointment: null,
						activePatient: null,
						visibleImagingStudies: [dummyStudy],
						activeImagingStudies: [dummyStudy],
						imagingPreviewSource: () => dummyStudy.previewUrl,
						auth: {},
					}),
				),
				true,
			],
			[
				"PlanScanViewerModal",
				renderToStaticMarkup(
					React.createElement(PlanScanViewerModal, {
						scan: DEFAULT_PATIENT_SCANS[0]!,
						scans: DEFAULT_PATIENT_SCANS,
						onClose: noop,
					}),
				),
				true,
			],
			[
				"DicomQuickAccessBar(dock)",
				renderToStaticMarkup(
					React.createElement(DicomQuickAccessBar, {
						layout: "dock",
						activeTool: "pan",
						onSelectTool: noop,
						activeTab: "2D",
						onTabChange: noop,
						viewportState: extendedVp,
						onViewportChange: noop,
						isMeasureMenuOpen: false,
						onToggleMeasureMenu: noop,
						onCloseMeasureMenu: noop,
						measureMenuRef: measureRef,
						onOpenHuProfile: noop,
						onInstantScreenCapture: noop,
						isWindowPanelOpen: false,
						onToggleWindowPanel: noop,
						isClippingPanelOpen: false,
						onToggleClippingPanel: noop,
						isClippingApplied: false,
						onToggleFullscreen: noop,
					}),
				),
				true,
			],
			[
				"DicomQuickAccessBar(ribbon)",
				renderToStaticMarkup(
					React.createElement(DicomQuickAccessBar, {
						layout: "ribbon",
						activeTool: "pan",
						onSelectTool: noop,
						activeTab: "2D",
						onTabChange: noop,
						viewportState: extendedVp,
						onViewportChange: noop,
						isMeasureMenuOpen: false,
						onToggleMeasureMenu: noop,
						onCloseMeasureMenu: noop,
						measureMenuRef: measureRef,
						onOpenHuProfile: noop,
						onInstantScreenCapture: noop,
						isWindowPanelOpen: false,
						onToggleWindowPanel: noop,
						isClippingPanelOpen: false,
						onToggleClippingPanel: noop,
						isClippingApplied: false,
						onToggleFullscreen: noop,
					}),
				),
				true,
			],
			[
				"DicomWindowLevelFilters",
				renderToStaticMarkup(
					React.createElement(DicomWindowLevelFilters, {
						viewportState: extendedVp,
						onViewportChange: noop,
					}),
				),
				true,
			],
			[
				"DicomViewerModalHeader",
				renderToStaticMarkup(
					React.createElement(DicomViewerModalHeader, {
						title: "Снимок",
						viewMode: "2d",
						onSwitchViewMode: noop,
						isNormaApplied: true,
						isProtocolsDropdownOpen: false,
						setIsProtocolsDropdownOpen: noop,
						appliedProtocolId: null,
						onApplyProtocol: noop,
						protocolsDropdownRef: protocolsRef,
						isAnalyzing: false,
						aiReport: null,
						onRunAiAnalysis: noop,
						hasAiFindings: false,
						selectedFindingCodesCount: 0,
						onToggleFindingsDrawer: noop,
						quickFilterState: { sharpness: false, maxSharpness: false, invert: false, pseudoRelief: false },
						onQuickFilterChange: noop,
						onReset: noop,
						onClose: noop,
					}),
				),
				true,
			],
			[
				"DicomViewerModalDropzone",
				renderToStaticMarkup(
					React.createElement(DicomViewerModalDropzone, {
						isDragOver: true,
						setIsDragOver: noop,
						onDrop: noop,
						onFileInputClick: noop,
					}),
				),
				false,
			],
			[
				"ImagingStudyThumbnail(card)",
				renderToStaticMarkup(
					React.createElement(ImagingStudyThumbnail, {
						study: dummyStudy,
						previewSrc: dummyStudy.previewUrl,
					}),
				),
				false,
			],
			[
				"ImagingStudyThumbnail(fill)",
				renderToStaticMarkup(
					React.createElement(ImagingStudyThumbnail, {
						study: dummyStudy,
						previewSrc: dummyStudy.previewUrl,
						fillContainer: true,
					}),
				),
				false,
			],
		];

		for (const [name, html, expectsScope] of renders) {
			if (expectsScope) {
				assert.ok(html.includes('data-radiology-darkroom="true"'), `${name} missing data-radiology-darkroom`);
				assert.ok(html.includes("--paper:var(--palette-graphite-900)"), `${name} missing canonical --paper token`);
			}
			for (const hex of LEGACY_DARKROOM_HEXES) {
				assert.equal(html.toLowerCase().includes(hex), false, `${name} leaked legacy blue-slate hex ${hex}`);
			}
			assert.equal(html.includes("text-slate-100"), false, `${name} leaked text-slate-100`);
		}
	});

	it("3. CopilotVoiceStenographer.css & copilotStudio.css remove white text literals and pass WCAG 2.1 AA across all 11 themes", () => {
		const stenoRoot = parseCss("components/copilot/CopilotVoiceStenographer.css");
		const studioRoot = parseCss("components/copilot/styles/copilotStudio.css");

		for (const [fileName, root] of [
			["CopilotVoiceStenographer.css", stenoRoot],
			["copilotStudio.css", studioRoot],
		] as const) {
			root.walkDecls("color", (decl) => {
				assert.equal(
					WHITE_LITERAL_RE.test(decl.value.trim()),
					false,
					`${fileName}:${decl.source?.start?.line ?? 0} contains hardcoded white text color`,
				);
			});
		}

		// Negative controls: legacy white on dark/night/cyber_xray --danger & --rose failed AA (<4.5:1)
		for (const [theme, tok] of [
			["dark", "--danger"],
			["dark", "--rose"],
			["night", "--danger"],
			["cyber_xray", "--danger"],
		] as const) {
			const bg = resolveToken(PARSED_TOKENS, tok, theme);
			assert.ok(bg);
			const badRatio = contrastRatio(parseColor("#ffffff"), parseColor(bg.value));
			assert.ok(badRatio < 4.5, `Expected legacy #ffffff on ${theme} ${tok} (${bg.value}) < 4.5:1, got ${badRatio.toFixed(2)}`);
		}

		const activeMic = findRule(stenoRoot, ".copilot-stenographer-mic-btn--active");
		const activeMicHover = findRule(stenoRoot, ".copilot-stenographer-mic-btn--active:hover");
		const recordingBtn = findRule(studioRoot, ".copilot-icon-btn.recording");
		assert.ok(activeMic && activeMicHover && recordingBtn);

		const activeMicDecls = getDeclMap(activeMic);
		assert.equal(activeMicDecls.get("border-color"), "var(--bad-fg)");
		assertRuleAaAll11Themes("mic-btn--active", activeMicDecls.get("color") ?? "", activeMicDecls.get("background") ?? null);

		const activeMicHoverDecls = getDeclMap(activeMicHover);
		assertRuleAaAll11Themes(
			"mic-btn--active:hover",
			activeMicHoverDecls.get("color") ?? "",
			activeMicHoverDecls.get("background") ?? null,
		);

		const recordingDecls = getDeclMap(recordingBtn);
		assert.equal(recordingDecls.get("border-color"), "var(--bad-fg)");
		assertRuleAaAll11Themes("icon-btn.recording", recordingDecls.get("color") ?? "", recordingDecls.get("background-color") ?? null);
	});

	it("4. All 8 emrStyles CSS files cover all 6 dark themes and fix raw hex & WCAG AA regressions", () => {
		const cssFiles = listEmrStyleFiles();
		assert.equal(cssFiles.length, 8);

		for (const fileName of cssFiles) {
			const root = parseCss(`components/emr/emrStyles/${fileName}`);
			root.walkRules((rule) => {
				if (!rule.selector.includes('[data-theme="dark"]')) return;
				for (const theme of DARK_6_THEMES) {
					assert.ok(
						rule.selector.includes(`[data-theme="${theme}"]`),
						`${fileName}:${rule.source?.start?.line ?? 0} selector misses ${theme}: ${rule.selector}`,
					);
				}
				assert.ok(
					rule.selector.includes("html.dark") && rule.selector.includes(".dark"),
					`${fileName}:${rule.source?.start?.line ?? 0} selector misses html.dark/.dark: ${rule.selector}`,
				);
			});
		}

		// Negative controls proving legacy EMR raw hexes failed WCAG 2.1 AA
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#059669")) < 4.5);
		assert.ok(contrastRatio(parseColor("#059669"), alphaOver([16, 185, 129, 0.15], parseColor("#ffffff"))) < 4.5);
		assert.ok(contrastRatio(parseColor("#d97706"), alphaOver([245, 158, 11, 0.15], parseColor("#ffffff"))) < 4.5);
		assert.ok(contrastRatio(parseColor("#dc2626"), alphaOver([239, 68, 68, 0.15], parseColor("#ffffff"))) < 4.5);
		assert.ok(contrastRatio(parseColor("#0284c7"), parseColor("#ffffff")) < 4.5);
		assert.ok(contrastRatio(parseColor("#38bdf8"), parseColor("#0c4a6e")) < 4.5);

		const diagRoot = parseCss("components/emr/emrStyles/emrDiagnosisAndBlack.css");
		diagRoot.walkDecls((decl) => {
			assert.equal(
				BANNED_EMR_DIAG_HEX_RE.test(decl.value),
				false,
				`emrDiagnosisAndBlack.css:${decl.source?.start?.line ?? 0} leaked raw hex in ${decl.prop}: ${decl.value}`,
			);
		});

		const layoutRoot = parseCss("components/emr/emrStyles/emrLayoutAndHeader.css");
		const darkSecBtn = findRule(
			layoutRoot,
			':is([data-theme="dark"], [data-theme="night"], [data-theme="oled"], [data-theme="ocean"], [data-theme="emerald"], [data-theme="cyber_xray"], html.dark, .dark) .emr-studio-btn-secondary',
		);
		assert.ok(darkSecBtn);
		darkSecBtn.walkDecls((decl) => {
			assert.equal(Boolean(decl.important), false, `Unexpected !important on dark .emr-studio-btn-secondary ${decl.prop}`);
		});
		const darkSecHover = findRule(
			layoutRoot,
			':is([data-theme="dark"], [data-theme="night"], [data-theme="oled"], [data-theme="ocean"], [data-theme="emerald"], [data-theme="cyber_xray"], html.dark, .dark) .emr-studio-btn-secondary:hover:not(:disabled)',
		);
		assert.ok(darkSecHover);
		darkSecHover.walkDecls((decl) => {
			assert.equal(Boolean(decl.important), false, `Unexpected !important on dark .emr-studio-btn-secondary:hover ${decl.prop}`);
		});
		const hoverColor = getDeclMap(darkSecHover).get("color") ?? "";
		assert.equal(WHITE_LITERAL_RE.test(hoverColor), false);
		assert.equal(hoverColor, "var(--ink)");
		for (const theme of DARK_6_THEMES) {
			const fg = resolveThemeColor(hoverColor, theme);
			const bg = alphaOver([255, 255, 255, 0.09], resolveThemeColor("var(--paper)", theme));
			assert.ok(contrastRatio(fg, bg) >= 4.5, `${theme} dark secondary hover < 4.5:1`);
		}

		const somaticRoot = parseCss("components/emr/emrStyles/emrSomaticNormQuickBar.css");
		const protoRoot = parseCss("components/emr/emrStyles/emrTreatmentProtocol.css");

		const ruleChecks: ReadonlyArray<readonly [string, Rule | null, string]> = [
			["emr-studio-btn-approved", findRule(diagRoot, ".emr-studio-btn-approved"), "background"],
			["emr-studio-cmo-pill.green", findRule(diagRoot, ".emr-studio-cmo-pill.green"), "background"],
			["emr-studio-cmo-pill.yellow", findRule(diagRoot, ".emr-studio-cmo-pill.yellow"), "background"],
			["emr-studio-cmo-pill.red", findRule(diagRoot, ".emr-studio-cmo-pill.red"), "background"],
			["emr-studio-cmo-trigger-link", findRule(diagRoot, ".emr-studio-cmo-trigger-link"), "none"],
			["emr-studio-status-badge.rejected_with_remarks", findRule(diagRoot, ".emr-studio-status-badge.rejected_with_remarks"), "background"],
			["emr-studio-allergy-warning-inline", findRule(somaticRoot, ".emr-studio-allergy-warning-inline"), "background"],
			["emr-studio-norm-active-pill", findRule(somaticRoot, ".emr-studio-norm-active-pill"), "background"],
			["emr-studio-diary-badge", findRule(protoRoot, ".emr-studio-diary-badge"), "background"],
		];
		for (const [label, rule, bgProp] of ruleChecks) {
			assert.ok(rule, `Missing CSS rule ${label}`);
			const decls = getDeclMap(rule);
			assertRuleAaAll11Themes(label, decls.get("color") ?? "", bgProp === "none" ? null : (decls.get(bgProp) ?? null));
		}

		const triggerHover = findRule(diagRoot, ".emr-studio-cmo-trigger-link:hover");
		assert.ok(triggerHover);
		assertRuleAaAll11Themes(
			"emr-studio-cmo-trigger-link:hover",
			"var(--info-fg)",
			getDeclMap(triggerHover).get("background") ?? null,
		);
	});
});
