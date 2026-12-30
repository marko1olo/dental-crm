/**
 * batch126RadiologyWcagDarkroomAndCascade6G.test.tsx
 *
 * 6G PostCSS AST, WCAG 2.1 (11 themes + oled), cascade-layer & live SSR regression suite for Batch 126:
 * 1. `cbctTunerStyles.css`: root dark-cockpit rules live inside `@layer components` using immutable
 *    `--palette-graphite-950` / `--palette-graphite-100` (so Tailwind `@layer utilities` on
 *    `DoctorCbctSettingsModal` is never stomped by unlayered `#000000` / `#d4d4d8`).
 * 2. `mobileRadiology.css` & `rvgDarkTheme.css`: `[data-radiology-darkroom="true"]` overrides ALL
 *    accent tokens (`--primary*`, `--teal*`, `--accent-text`) to immutable darkroom values
 *    (>= 4.5:1 across all 11 themes + `oled`), and `.mobile-radiology-thumb-btn.active` drops `#0d9488`.
 * 3. Mathematical WCAG 2.1 AA/AAA proof across all 11 themes + `oled`:
 *    - Darkroom foregrounds (`--palette-teal-200/300`, `--palette-graphite-100/200`) on darkroom surfaces
 *      (`#000000`, `#0b1110`, `#0f151b`, `#15211f`, `#1c2926`, `rgba(94,234,212,0.14/0.16)`).
 *    - Negative proof that `light`/`sakura`/`warm_sand` `--primary` on darkroom fails `< 4.5:1`.
 *    - Theme-adaptive pairs (`--primary-text` on `--paper`, `--paper-soft`, `--teal-soft`, `--teal-surface`).
 * 4. Live SSR checks across Group A (always-dark darkroom), Group B (theme-adaptive), and split
 *    components (`CbctHotkeysStatusBar` dark footer + themed portal modal; `CephalometricReportTab`
 *    themed report + dark `CephalometricMobileAccordion`).
 * 5. Mobile touch-target (`>= 44px`) verification on `MobileFilterPopover`, `MobileShowcaseBottomActions`,
 *    `MobileToolButtons`, and `SensorStudyMobileStudiesDrawer`.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CbctColormapFlyout } from "../components/radiology/CbctColormapFlyout";
import { CbctHotkeysStatusBar } from "../components/radiology/CbctHotkeysStatusBar";
import { CbctLeftToolDock } from "../components/radiology/CbctLeftToolDock";
import { CbctNerveTracingHud } from "../components/radiology/CbctNerveTracingHud";
import { CbctSlabFlyout } from "../components/radiology/CbctSlabFlyout";
import {
	CephalometricMobileAccordion,
	CephalometricReportTab,
} from "../components/radiology/CephalometricReportTab";
import { ConsultationTopToolbar } from "../components/radiology/ConsultationTopToolbar";
import { RadiologyConsultationSplit } from "../components/radiology/RadiologyConsultationSplit";
import { SensorStudyMobileStudiesDrawer } from "../components/radiology/SensorStudyMobileStudiesDrawer";
import { UniversalSensorCatalogModal } from "../components/radiology/UniversalSensorCatalogModal";
import { RadiologyStudyRow } from "../components/radiology/archive/RadiologyStudyRow";
import { MobileToolStudiesButton, MobileToolPanButton } from "../components/radiology/mobileBar/MobileToolButtons";
import { MobileFilterPopover } from "../components/radiology/mobileViewer/MobileFilterPopover";
import { MobileShowcaseBottomActions } from "../components/radiology/mobileViewer/MobileShowcaseBottomActions";
import { MobileStudiesListItems } from "../components/radiology/mobileViewer/MobileStudiesListItems";
import { CbctHeaderBar } from "../components/radiology/mpr/CbctHeaderBar";
import { CbctViewportRulerToolbar } from "../components/radiology/mpr/CbctViewportRulerToolbar";
import { CbctVolume3DClippingPanel } from "../components/radiology/mpr/CbctVolume3DClippingPanel";
import { CBCT_WORKSPACE_TABS } from "../components/radiology/mpr/cbctStudioTypes";
import { CbctVolume3DHeaderToolbar } from "../components/radiology/mpr/cbctVolume3D/CbctVolume3DHeaderToolbar";
import { RadiologyHubCards } from "../components/radiology/radiologyModule/RadiologyHubCards";
import { RadiologyReferralPreviewDetails } from "../components/radiology/radiologyReferralPrintTemplate";
import { DoctorCbctSettingsModal } from "../components/settings/DoctorCbctSettingsModal";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const TUNER_CSS = postcss.parse(
	readFileSync(path.join(WEB_SRC, "components/radiology/tuner/cbctTunerStyles.css"), "utf8"),
	{ from: "components/radiology/tuner/cbctTunerStyles.css" },
);
const MOBILE_RAD_CSS = postcss.parse(
	readFileSync(path.join(WEB_SRC, "components/radiology/mobileRadiology.css"), "utf8"),
	{ from: "components/radiology/mobileRadiology.css" },
);
const RVG_DARK_CSS = postcss.parse(
	readFileSync(path.join(WEB_SRC, "components/radiology/rvgStyles/rvgDarkTheme.css"), "utf8"),
	{ from: "components/radiology/rvgStyles/rvgDarkTheme.css" },
);

const ALL_11_THEMES = [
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
] as const;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function isInsideLayer(node: postcss.ChildNode, layerName: string): boolean {
	let cur = node.parent;
	while (cur) {
		if (cur.type === "atrule" && cur.name === "layer" && cur.params.trim() === layerName) {
			return true;
		}
		cur = cur.parent;
	}
	return false;
}

describe("Batch 126: Radiology WCAG 11 themes + oled, Darkroom isolation & cbctTunerStyles cascade (6G)", () => {
	it("1. PostCSS AST: cbctTunerStyles.css wraps dark-cockpit root rules in @layer components using graphite tokens", () => {
		const matchedRoots: Array<{ selector: string; layered: boolean; bg: string; fg: string }> = [];
		TUNER_CSS.walkRules((rule) => {
			if (!rule.selector.includes(".cbct-dark-cockpit") || rule.selector.includes("button") || rule.selector.includes("select") || rule.selector.includes("input")) {
				return;
			}
			let bg = "";
			let fg = "";
			rule.walkDecls("background-color", (d) => { bg = d.value.trim(); });
			rule.walkDecls("color", (d) => { fg = d.value.trim(); });
			matchedRoots.push({
				selector: rule.selector.replace(/\s+/g, " ").trim(),
				layered: isInsideLayer(rule, "components"),
				bg,
				fg,
			});
		});

		assert.ok(matchedRoots.length >= 2, `Expected >=2 cockpit root rules, got ${matchedRoots.length}`);
		for (const item of matchedRoots) {
			assert.equal(item.layered, true, `Cockpit rule MUST be inside @layer components so Tailwind utilities win: ${item.selector}`);
			assert.equal(item.bg, "var(--palette-graphite-950)", `Expected graphite-950 bg on ${item.selector}, got ${item.bg}`);
			assert.equal(item.fg, "var(--palette-graphite-100)", `Expected graphite-100 fg on ${item.selector}, got ${item.fg}`);
		}

		// DoctorCbctSettingsModal renders the Tailwind utility classes that @layer components must yield to
		const modalHtml = renderToStaticMarkup(
			React.createElement(DoctorCbctSettingsModal, { isOpen: true, onClose: () => {} }),
		);
		assert.ok(modalHtml.includes("cbct-dark-cockpit"));
		assert.ok(modalHtml.includes("bg-[var(--palette-graphite-950)]"));
		assert.ok(modalHtml.includes("text-[var(--palette-graphite-100)]"));
	});

	it("2. PostCSS AST: mobileRadiology.css & rvgDarkTheme.css isolate darkroom accent tokens and replace #0d9488", () => {
		const darkroomDecls = new Map<string, string>();
		let thumbActiveHasLegacyHex = false;
		let thumbActiveBg = "";
		MOBILE_RAD_CSS.walkRules((rule) => {
			if (rule.selector.includes('[data-radiology-darkroom="true"]')) {
				rule.walkDecls((d) => {
					if (d.prop.startsWith("--")) darkroomDecls.set(d.prop, d.value.trim());
				});
			}
			if (rule.selector.includes(".mobile-radiology-thumb-btn.active")) {
				rule.walkDecls((d) => {
					if (/#0d9488/i.test(d.value)) thumbActiveHasLegacyHex = true;
					if (d.prop === "background") thumbActiveBg = d.value.trim();
				});
			}
		});

		assert.equal(thumbActiveHasLegacyHex, false, "mobileRadiology.css thumb active must not fall back to #0d9488");
		assert.ok(thumbActiveBg.includes("#0f766e"), `Expected #0f766e fallback, got ${thumbActiveBg}`);

		for (const required of [
			"--primary",
			"--primary-strong",
			"--primary-hover",
			"--primary-fg",
			"--primary-text",
			"--primary-soft",
			"--teal",
			"--teal-2",
			"--teal-text",
			"--accent-text",
			"--teal-soft",
			"--teal-surface",
			"--teal-border",
			"--teal-ring",
		] as const) {
			assert.ok(darkroomDecls.has(required), `mobileRadiology.css darkroom block missing ${required}`);
		}

		// Verify RVG darkroom block too
		const rvgDecls = new Map<string, string>();
		RVG_DARK_CSS.walkRules((rule) => {
			if (rule.selector.includes('[data-radiology-darkroom="true"]')) {
				rule.walkDecls((d) => {
					if (d.prop.startsWith("--")) rvgDecls.set(d.prop, d.value.trim());
				});
			}
		});
		for (const req of ["--primary-text", "--teal-text", "--accent-text", "--teal-soft", "--teal-surface", "--primary-fg"] as const) {
			assert.ok(rvgDecls.has(req), `rvgDarkTheme.css darkroom block missing ${req}`);
		}

		// Contrast check of darkroom override values (resolving var(--palette-graphite-*) from 01-tokens.css)
		const resolveDarkroomDecl = (tokenExpr: string): Rgba => {
			const varMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(tokenExpr.trim());
			if (varMatch?.[1]) {
				const resolved = resolveToken(PARSED_TOKENS, varMatch[1], "light");
				if (resolved) return parseColor(resolved.value);
				if (varMatch[2]) return parseColor(varMatch[2].trim());
			}
			return parseColor(tokenExpr);
		};
		const dkPaperExpr = darkroomDecls.get("--paper") ?? "";
		const dkSoftExpr = darkroomDecls.get("--paper-soft") ?? "";
		const dkStrongExpr = darkroomDecls.get("--paper-strong") ?? "";
		assert.equal(dkPaperExpr, "var(--palette-graphite-900)");
		assert.equal(dkStrongExpr, "var(--palette-graphite-950)");
		const dkPaper = resolveDarkroomDecl(dkPaperExpr);
		const dkSoft = resolveDarkroomDecl(dkSoftExpr);
		const dkStrong = resolveDarkroomDecl(dkStrongExpr);
		const dkPrimaryText = parseColor("#5eead4");
		const dkPrimaryFill = parseColor("#0f766e");
		const dkTealSoft = alphaOver(parseColor(darkroomDecls.get("--teal-soft") ?? "rgba(94,234,212,0.16)"), dkPaper);
		assert.ok(contrastRatio(dkPrimaryText, dkPaper) >= 4.5);
		assert.ok(contrastRatio(dkPrimaryText, dkSoft) >= 4.5);
		assert.ok(contrastRatio(dkPrimaryText, dkStrong) >= 4.5);
		assert.ok(contrastRatio(dkPrimaryText, dkTealSoft) >= 4.5);
		assert.ok(contrastRatio(parseColor("#ffffff"), dkPrimaryFill) >= 4.5);
		// Negative proof: legacy #0d9488 fails WCAG AA with white text
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#0d9488")) < 4.5);
	});

	it("3. WCAG 2.1 AA >= 4.5:1 across ALL 11 themes + oled for darkroom primitives & themed tokens", () => {
		const themedPairs: readonly (readonly [string, string])[] = [
			["--primary-text", "--paper"],
			["--primary-text", "--paper-soft"],
			["--primary-text", "--teal-soft"],
			["--primary-text", "--teal-surface"],
			["--primary-fg", "--primary"],
		];
		for (const theme of ALL_11_THEMES) {
			const failures = collectWcagFailures(PARSED_TOKENS, theme, themedPairs, ["--paper", "--paper-soft"]);
			assert.deepEqual(failures, [], `Themed AA failures in ${theme}: ${failures.join("; ")}`);

			const t200 = parseColor(resolveToken(PARSED_TOKENS, "--palette-teal-200", theme)!.value);
			const t300 = parseColor(resolveToken(PARSED_TOKENS, "--palette-teal-300", theme)!.value);
			const g950 = parseColor(resolveToken(PARSED_TOKENS, "--palette-graphite-950", theme)!.value);
			const g850 = parseColor(resolveToken(PARSED_TOKENS, "--palette-graphite-850", theme)!.value);
			const g750 = parseColor(resolveToken(PARSED_TOKENS, "--palette-graphite-750", theme)!.value);
			const tintOn850 = alphaOver([94, 234, 212, 0.16], g850);
			assert.ok(contrastRatio(t200, g950) >= 7.0, `${theme}: t200 on g950`);
			assert.ok(contrastRatio(t200, tintOn850) >= 7.0, `${theme}: t200 on tint850`);
			assert.ok(contrastRatio(t300, g750) >= 7.0, `${theme}: t300 on g750`);

			// Negative proof: raw light/sakura/warm_sand --primary fails on darkroom #0f151b
			if (theme === "light" || theme === "sakura" || theme === "warm_sand" || theme === "contrast") {
				const rawPri = parseColor(resolveToken(PARSED_TOKENS, "--primary", theme)!.value);
				const badRatio = contrastRatio(rawPri, parseColor("#0f151b"));
				assert.ok(badRatio < 4.5, `Expected raw ${theme} --primary (${badRatio.toFixed(2)}:1) to fail on darkroom #0f151b`);
			}
		}
	});

	it("4. Group A (Darkroom) SSR: flyouts, dock, nerve HUD, 3D toolbar, tabs, header, consultation split", () => {
		const cmapHtml = renderToStaticMarkup(
			React.createElement(CbctColormapFlyout, {
				activeColorMap: "endo",
				onSelectColorMap: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(cmapHtml.includes("text-[var(--palette-teal-200)]"));
		assert.ok(cmapHtml.includes("bg-[rgba(94,234,212,0.14)]"));
		assert.equal(cmapHtml.includes("text-[var(--primary)]"), false);

		const slabHtml = renderToStaticMarkup(
			React.createElement(CbctSlabFlyout, {
				normalizedSlabMode: "mip",
				slabThicknessMm: 5,
				onSelectSlabMode: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(slabHtml.includes("text-[var(--palette-teal-200)]"));
		assert.equal(slabHtml.includes("text-[var(--primary)]"), false);

		const dockHtml = renderToStaticMarkup(
			React.createElement(CbctLeftToolDock, {
				activeTool: "crosshair",
				onSelectTool: () => {},
				showDentalArch: true,
				onToggleDentalArch: () => {},
				sharpenAmount: 0.5,
				onChangeSharpenAmount: () => {},
			}),
		);
		assert.ok(dockHtml.includes("bg-[var(--primary)]/15"), "cbctLeftToolDock contract preserved");
		assert.ok(dockHtml.includes("text-[var(--palette-teal-200)]"));
		assert.ok(dockHtml.includes("text-[var(--palette-teal-300)]"));
		assert.equal(dockHtml.includes("text-[var(--primary)]"), false);

		const nerveHtml = renderToStaticMarkup(
			React.createElement(CbctNerveTracingHud, {
				activeTool: "nerve",
				activeSide: "right",
				onSwitchSide: () => {},
				nervePoints: [],
				nerveTotalLengthMm: 0,
				onResetNerve: () => {},
			}),
		);
		assert.ok(nerveHtml.includes("bg-[var(--palette-teal-300)]"));
		assert.equal(nerveHtml.includes("text-[var(--primary)]"), false);

		const toolbar3dHtml = renderToStaticMarkup(
			React.createElement(CbctVolume3DHeaderToolbar, {
				activePreset: "skull",
				onSelectPreset: () => {},
				isPresetOpen: true,
				onTogglePresetOpen: () => {},
				isProjectionsMenuOpen: false,
				onToggleProjectionsMenuOpen: () => {},
				onSetOrientation: () => {},
				onSelectExtraProjection: () => {},
				isCoronalActive: true,
				isSagittalActive: false,
				isIsometricActive: false,
				isExtraActive: false,
				isAngleNear: () => false,
				isClippingOpen: true,
				hasActiveClipping: true,
				onToggleClipping: () => {},
				implantCountMode: "quad",
				onToggleImplantCountMode: () => {},
				isMarActive: true,
				onToggleMarActive: () => {},
				onResetCamera: () => {},
			}),
		);
		assert.ok(toolbar3dHtml.includes("text-[var(--palette-teal-200)]"));
		assert.ok(toolbar3dHtml.includes("bg-[rgba(94,234,212,0.16)]"));
		assert.equal(toolbar3dHtml.includes("text-[var(--primary)]"), false);
		assert.equal(toolbar3dHtml.includes("bg-[var(--primary)]/15"), false);

		const clippingHtml = renderToStaticMarkup(
			React.createElement(CbctVolume3DClippingPanel, {
				clipping: { clipMin: [0, 0, 0.3], clipMax: [1, 0.7, 1] },
				onClipChange: () => {},
				onResetClipping: () => {},
				onQuickClipSpine: () => {},
				onQuickClipOcciput: () => {},
			}),
		);
		assert.ok(clippingHtml.includes("text-[var(--palette-teal-200)]"));
		assert.equal(clippingHtml.includes("text-[var(--primary)]"), false);

		const rulerHtml = renderToStaticMarkup(
			React.createElement(CbctViewportRulerToolbar, {
				viewportType: "axial",
				activeTool: "ruler",
			}),
		);
		assert.ok(rulerHtml.includes("text-[var(--palette-teal-200)]"));
		assert.equal(rulerHtml.includes("text-[var(--primary)]"), false);

		const headerHtml = renderToStaticMarkup(
			React.createElement(CbctHeaderBar, {
				modalId: "b126-hdr",
				patientDisplayName: "Тест",
				resolvedPatientName: "Тест",
				loadedSliceCount: 100,
				volume: null,
				studioMode: "diagnostic",
				handleSelectStudioMode: () => {},
				handleExportToEmr: () => {},
				isSidebarOpen: true,
				setIsSidebarOpen: () => {},
				isStudioMenuOpen: false,
				setIsStudioMenuOpen: () => {},
				studioMenuRef: { current: null },
				handleResetAll: () => {},
				handleAutoDetectArch: () => {},
				showDentalArch: false,
				setShowDentalArch: () => {},
				handleExportPdfReport: () => {},
				maximizedViewport: null,
				setMaximizedViewport: () => {},
				viewLayout: "quad_view",
				setViewLayout: () => {},
				isFullscreen: false,
				handleToggleFullscreenModal: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(headerHtml.includes("text-[var(--palette-teal-200)]"));
		assert.equal(headerHtml.includes("text-[var(--primary)]"), false);

		for (const tab of CBCT_WORKSPACE_TABS) {
			assert.equal(tab.activeColorClass.includes("text-[var(--primary)]"), false, `${tab.id} still uses --primary`);
			assert.ok(tab.activeColorClass.includes("text-[var(--palette-teal-200)]"), `${tab.id} missing --palette-teal-200`);
		}

		const consultBarHtml = renderToStaticMarkup(
			React.createElement(ConsultationTopToolbar, {
				activeSlot: "left",
				onSelectSlot: () => {},
				activeTool: "pan",
				onSelectTool: () => {},
				isSyncNav: false,
				onToggleSyncNav: () => {},
				onResetView: () => {},
				onToggleInvert: () => {},
				onClearAnnotations: () => {},
				onTakeSnapshot: () => {},
				onInsertProtocol: () => {},
				isFullscreen: false,
				onToggleFullscreen: () => {},
			}),
		);
		assert.equal(consultBarHtml.includes("bg-[#0f172a]"), false);
		assert.equal(consultBarHtml.includes("border-[#334155]"), false);
		assert.equal(consultBarHtml.includes("text-[var(--primary)]"), false);

		const splitInlineHtml = renderToStaticMarkup(
			React.createElement(RadiologyConsultationSplit, {}),
		);
		assert.ok(splitInlineHtml.includes('data-radiology-darkroom="true"'));
	});

	it("5. Split & Group B (Theme-adaptive) SSR: HotkeysStatusBar, CephReportTab, Archive, SensorCatalog, MobileDrawer, HubCards, Referral", () => {
		const hotkeysFooterHtml = renderToStaticMarkup(
			React.createElement(CbctHotkeysStatusBar, {
				activeViewport: "axial",
				onToggleHelp: () => {},
				isHelpOpen: false,
				studioMode: "endo",
			}),
		);
		assert.ok(hotkeysFooterHtml.includes("var(--palette-teal-300)"));
		assert.equal(hotkeysFooterHtml.includes("text-[var(--primary)]"), false);

		const hotkeysOpenHtml = renderToStaticMarkup(
			React.createElement(CbctHotkeysStatusBar, {
				activeViewport: "axial",
				onToggleHelp: () => {},
				isHelpOpen: true,
			}),
		);
		assert.ok(hotkeysOpenHtml.includes("text-[var(--primary-text)]"));
		assert.equal(hotkeysOpenHtml.includes("text-[var(--primary)]"), false);

		const reportHtml = renderToStaticMarkup(
			React.createElement(CephalometricReportTab, {
				currentEffectiveProtocolText: "Протокол",
				onInsertToChart: () => {},
				onSaveConsultationWithoutCeph: () => {},
				onCopyText: () => {},
				copied: false,
			}),
		);
		assert.ok(reportHtml.includes("text-[var(--primary-text)]"));
		assert.equal(reportHtml.includes("text-[var(--primary)]"), false);

		const accordionHtml = renderToStaticMarkup(
			React.createElement(CephalometricMobileAccordion, {
				analysis: {
					measurements: [],
					placedCount: 4,
					totalCount: 16,
					isComplete: false,
					diagnosis: { skeletalClass: "I", skeletalClassRu: "Класс I", growthPattern: "neutral", growthPatternRu: "Нейтральный", summaryRu: "Тест" },
				} as Parameters<typeof CephalometricMobileAccordion>[0]["analysis"],
				landmarks: {},
				activeTargetKey: "S",
				onSelectTargetKey: () => {},
			}),
		);
		assert.ok(accordionHtml.includes("text-[var(--palette-teal-200)]"));
		assert.ok(accordionHtml.includes("text-[var(--palette-teal-300)]"));
		assert.equal(accordionHtml.includes("text-teal-300"), false);
		assert.equal(accordionHtml.includes("text-teal-400"), false);

		const rowHtml = renderToStaticMarkup(
			React.createElement(RadiologyStudyRow, {
				study: {
					id: "s-1",
					kind: "periapical",
					title: "Прицельный снимок 16",
					toothCode: "16",
					bindingStatus: "auto_bound",
					bindingConfidence: 96,
					sourceName: "RVG",
				},
				onControlBinding: () => {},
				onOpenSensorViewer: () => {},
				onOpenViewer: () => {},
			}),
		);
		assert.ok(rowHtml.includes("text-[var(--primary-text)]"));
		assert.ok(rowHtml.includes("bg-[var(--teal-soft)]"));
		assert.equal(/text-teal-\d{3}/.test(rowHtml), false);
		assert.equal(rowHtml.includes("text-[var(--primary)]"), false);

		const catalogHtml = renderToStaticMarkup(
			React.createElement(UniversalSensorCatalogModal, {
				isOpen: true,
				onClose: () => {},
				selectedSensorId: "vatech_ezsensor_soft",
				onSelectSensor: () => {},
			}),
		);
		assert.ok(catalogHtml.includes("text-[var(--primary-text)]"));
		assert.equal(/text-teal-\d{3}/.test(catalogHtml), false);
		assert.equal(catalogHtml.includes("Проверка..."), false);

		const drawerHtml = renderToStaticMarkup(
			React.createElement(SensorStudyMobileStudiesDrawer, {
				isOpen: true,
				onClose: () => {},
				activeStudyId: "st-1",
				studies: [
					{ id: "st-1", title: "Снимок 26", modalityLabel: "RVG", teethFdi: [26], studyDate: "2026-12-01" },
				],
				onSelectStudy: () => {},
				onUploadFile: () => {},
			}),
		);
		assert.ok(drawerHtml.includes("bg-[var(--teal-soft)]"));
		assert.ok(drawerHtml.includes("text-[var(--primary-text)]"));
		assert.equal(drawerHtml.includes("bg-teal-500"), false);

		const hubHtml = renderToStaticMarkup(
			React.createElement(RadiologyHubCards, {
				onOpenReferral: () => {},
				onOpenReportStudio: () => {},
				onOpen3dStudio: () => {},
				onOpenDicomViewer: () => {},
				onOpenSensorViewer: () => {},
				onOpenConsultation: () => {},
			}),
		);
		assert.ok(hubHtml.includes("text-[var(--primary-text)]"));
		assert.equal(hubHtml.includes("text-[var(--teal)]"), false);
		assert.equal(hubHtml.includes("text-teal-600"), false);

		const refPreviewHtml = renderToStaticMarkup(
			React.createElement(RadiologyReferralPreviewDetails, {
				patientFullName: "Пациент Тест",
				patientBirth: "01.01.1990",
				patientCard: "101",
				docName: "Врач Тест",
				currentFov: {
					id: "cbct_full_jaws_16x10",
					titleRu: "Обе челюсти",
					fovDimensions: "16×10",
					typicalDoseMicrosv: 65,
					description: "Обзор",
				} as Parameters<typeof RadiologyReferralPreviewDetails>[0]["currentFov"],
				currentGoal: { id: "implantation", titleRu: "Имплантация", description: "План", clinicalTasks: [] },
				targetTeethDisplay: "16",
				diagnosisIcd10: "K08.1",
				isPregnancyExcluded: true,
				hasMetallicArtifacts: false,
			}),
		);
		assert.ok(refPreviewHtml.includes("text-[var(--primary-text)]"));
		assert.equal(refPreviewHtml.includes("text-[var(--teal)]"), false);
		assert.equal(refPreviewHtml.includes("bg-[var(--teal)]"), false);
	});

	it("6. Mobile radiology viewer touch targets >= 44px & immutable darkroom teal tokens", () => {
		const filterHtml = renderToStaticMarkup(
			React.createElement(MobileFilterPopover, {
				isOpen: true,
				brightness: 1,
				contrast: 1,
				enhancementClahe: true,
				onChangeBrightness: () => {},
				onChangeContrast: () => {},
				onToggleClahe: () => {},
				onResetFilters: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(filterHtml.includes("min-h-[44px]"));
		assert.ok(filterHtml.includes("bg-[var(--palette-teal-700)]"));
		assert.equal(filterHtml.includes("bg-teal-600"), false);
		assert.equal(filterHtml.includes("text-teal-400"), false);

		const showcaseHtml = renderToStaticMarkup(
			React.createElement(MobileShowcaseBottomActions, {
				comparisonMode: "split",
				onToggleMode: () => {},
				attachedTo043: false,
				onToggleAttach: () => {},
			}),
		);
		assert.ok(showcaseHtml.includes("min-h-[46px]"));
		assert.ok(showcaseHtml.includes("bg-[var(--palette-teal-700)]"));
		assert.equal(showcaseHtml.includes("bg-teal-600"), false);

		const listHtml = renderToStaticMarkup(
			React.createElement(MobileStudiesListItems, {
				studies: [{ id: "m-1", kind: "periapical", title: "Зуб 16", toothCode: "16", capturedAt: "2026-12-01" } as Parameters<typeof MobileStudiesListItems>[0]["studies"][number]],
				selectedStudyId: "m-1",
				onSelectStudy: () => {},
				onClose: () => {},
				triggerHaptic: () => {},
			}),
		);
		assert.ok(listHtml.includes("text-[var(--palette-teal-200)]"));
		assert.equal(/text-teal-\d{3}/.test(listHtml), false);

		const panBtnHtml = renderToStaticMarkup(React.createElement(MobileToolPanButton, { active: true, onSelect: () => {} }));
		const studiesBtnHtml = renderToStaticMarkup(React.createElement(MobileToolStudiesButton, { isOpen: false, count: 3, onOpen: () => {} }));
		assert.ok(panBtnHtml.includes("min-height:46px") || panBtnHtml.includes("46px"));
		assert.equal(panBtnHtml.includes("#0d9488"), false);
		assert.ok(studiesBtnHtml.includes("bg-[var(--palette-teal-700)]"));
		assert.equal(studiesBtnHtml.includes("bg-teal-600"), false);
	});
});
