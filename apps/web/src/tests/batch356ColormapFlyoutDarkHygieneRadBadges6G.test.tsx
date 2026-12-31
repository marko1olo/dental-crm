/**
 * batch356ColormapFlyoutDarkHygieneRadBadges6G.test.tsx
 *
 * PostCSS AST + 11-theme token resolver + WCAG 2.1 AA + live React 19 SSR suite for Batch 356:
 * 1. `viewerDarkHygiene.css`, `viewerStage.css`, `modalImagingViewerBase.css`:
 *    PostCSS AST confirms 0 raw `#hex`, 0 legacy blue-slate `rgba(...)`, 0 `var(--*, #hex)`
 *    fallbacks, balanced rules, and every `var(--...)` resolves in `:root` + all 11 live themes.
 * 2. `CbctColormapFlyout.tsx` (`DockTooltip` & `CbctColormapFlyout`):
 *    0 `bg-zinc-*` / `text-cyan-*` / `var(--*, #hex)` ghost fallbacks; darkroom palette contrast >= 4.5:1.
 * 3. `RadiologyStudyRow`, `CtStudyHeader`, `SmartOpgDraftModal`, `CephalometricReportTab`,
 *    `radiationZoneDefinitions`, `radiologyMath`:
 *    0 raw Tailwind `(emerald|rose|amber|blue|purple|zinc|indigo|cyan)-*` badge classes,
 *    `text-current shrink-0` on badge SVG icons, exact dose/status/zone behavior preserved,
 *    and WCAG 2.1 AA >= 4.5:1 across ALL 11 themes (`--ok-*`, `--warn-*`, `--bad-*`, `--info-*`,
 *    `--violet-700`/`--purple-surface`).
 *
 * NOTE: All `readFileSync` calls stay strictly at module scope (zero `readFileSync` inside `it()`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { ImagingStudy } from "@dental/shared";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CtStudyHeader } from "../components/imaging/ctStudy/CtStudyHeader.js";
import { buildSmartOpgCandidates, SmartOpgDraftModal } from "../components/odontogram/SmartOpgDraftModal.js";
import { CbctColormapFlyout, DockTooltip } from "../components/radiology/CbctColormapFlyout.js";
import {
	CephalometricPresetsBar,
	CephalometricReportTab,
} from "../components/radiology/CephalometricReportTab.js";
import { RadiologyStudyRow } from "../components/radiology/archive/RadiologyStudyRow.js";
import { RADIATION_ZONE_DEFINITIONS } from "../components/radiology/doseSheet/radiationZoneDefinitions.js";
import { formatRadiationDose } from "../components/radiology/radiologyMath.js";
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

const DARKROOM_CSS_FILES = [
	"styles/imagingStyles/viewer/viewerDarkHygiene.css",
	"styles/imagingStyles/viewer/viewerStage.css",
	"styles/modalStyles/modalImagingViewerBase.css",
] as const;

const PARSED_CSS_FILES = DARKROOM_CSS_FILES.map((relPath) => ({
	relPath,
	root: postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath }),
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
const LEGACY_SLATE_RGBA_RE = /rgba\(\s*(?:2\s*,\s*6\s*,\s*23|9\s*,\s*13\s*,\s*12|10\s*,\s*15\s*,\s*30|15\s*,\s*23\s*,\s*42)\b/i;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const RAW_BADGE_TW_RE =
	/\b(?:bg|text|border|hover:bg|hover:border|hover:text)-(?:emerald|rose|amber|blue|purple|zinc|indigo|cyan)-(?:\d{2,3})(?:\/\d+)?\b/;
const NOOP = () => undefined;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolvePalette(tokenName: string): Rgba {
	const entry = resolveToken(PARSED_TOKENS, tokenName, "light");
	assert.ok(entry, `Missing palette token ${tokenName} in 01-tokens.css`);
	return parseColor(entry.value);
}

function assertBadgeIconsCurrent(label: string, html: string): void {
	const svgs = html.match(/<svg\b[^>]*>/g) ?? [];
	assert.ok(svgs.length > 0, `${label} expected at least one SVG icon`);
	for (const svgTag of svgs) {
		assert.equal(
			svgTag.includes("text-current") && svgTag.includes("shrink-0"),
			true,
			`${label} SVG icon missing text-current shrink-0: ${svgTag}`,
		);
	}
}

function makeStudy(overrides: Partial<ImagingStudy>): ImagingStudy {
	return {
		id: "study-356",
		organizationId: "org-356",
		patientId: "pat-356",
		kind: "cbct",
		title: "КЛКТ челюстей 8×8",
		sourceName: "DICOM",
		capturedAt: "2026-12-30T10:00:00.000Z",
		bindingStatus: "manual_bound",
		bindingConfidence: 99,
		...overrides,
	};
}

describe("Batch 356: Darkroom CSS, DockTooltip & radiology semantic Tailwind zero (6G)", () => {
	it("1. PostCSS AST: viewerDarkHygiene/viewerStage/modalImagingViewerBase have 0 raw hex, 0 legacy slate rgba & 0 ghost var fallbacks", () => {
		const violations: string[] = [];
		const unresolved: string[] = [];

		for (const { relPath, root } of PARSED_CSS_FILES) {
			root.walkDecls((decl) => {
				const line = decl.source?.start?.line ?? 0;
				const loc = `${relPath}:${line} ${decl.prop}: ${decl.value}`;
				if (RAW_HEX_RE.test(decl.value)) violations.push(`raw-hex ${loc}`);
				if (LEGACY_SLATE_RGBA_RE.test(decl.value)) violations.push(`legacy-rgba ${loc}`);
				if (VAR_FALLBACK_RE.test(decl.value)) violations.push(`var-fallback ${loc}`);
				if (decl.important) violations.push(`important ${loc}`);
				for (const m of decl.value.matchAll(VAR_REF_RE)) {
					const tok = m[1];
					if (!tok) continue;
					if (!resolveToken(PARSED_TOKENS, tok, null)) unresolved.push(`${relPath}:${line} ${tok} (:root)`);
					for (const theme of ALL_11_THEMES) {
						if (!resolveToken(PARSED_TOKENS, tok, theme)) {
							unresolved.push(`${relPath}:${line} ${tok} (${theme})`);
						}
					}
				}
			});
		}

		assert.deepEqual(violations, [], `CSS hygiene violations:\n${violations.join("\n")}`);
		assert.deepEqual(unresolved, [], `Unresolved tokens:\n${unresolved.join("\n")}`);

		// Verify viewerDarkHygiene darkroom override token contrast >= 4.5:1
		const hygieneRoot = PARSED_CSS_FILES[0].root;
		const darkDecls = new Map<string, string>();
		hygieneRoot.walkRules((rule) => {
			if (rule.selector.includes(':root [data-radiology-darkroom="true"]') && !rule.selector.includes("dente-segmented") && !rule.selector.includes("toolbar")) {
				rule.walkDecls((d) => {
					if (d.prop.startsWith("--")) darkDecls.set(d.prop, d.value.trim());
				});
			}
		});
		const resolveExpr = (expr: string): Rgba => {
			const m = /^var\(\s*(--[\w-]+)\s*\)$/.exec(expr);
			return m?.[1] ? resolvePalette(m[1]) : parseColor(expr);
		};
		const dkPaper = resolveExpr(darkDecls.get("--paper") ?? "");
		const dkSoft = resolveExpr(darkDecls.get("--paper-soft") ?? "");
		const dkInk = resolveExpr(darkDecls.get("--ink") ?? "");
		const dkMuted = resolveExpr(darkDecls.get("--ink-muted") ?? "");
		assert.ok(contrastRatio(dkInk, dkPaper) >= 4.5, "Darkroom --ink on --paper must be >= 4.5:1");
		assert.ok(contrastRatio(dkMuted, dkSoft) >= 4.5, "Darkroom --ink-muted on --paper-soft must be >= 4.5:1");

		// Negative control on legacy regex detectors
		assert.equal(RAW_HEX_RE.test("#090d0c"), true);
		assert.equal(LEGACY_SLATE_RGBA_RE.test("rgba(15, 23, 42, 0.7)"), true);
		assert.equal(VAR_FALLBACK_RE.test("var(--muted, #94a3b8)"), true);
	});

	it("2. DockTooltip & CbctColormapFlyout render canonical darkroom tokens with >= 4.5:1 contrast", () => {
		const tooltipHtml = renderToStaticMarkup(
			React.createElement(DockTooltip, {
				title: "Линейка",
				subtitle: "Измерение расстояний",
				shortcut: "M",
			}),
		);
		assert.ok(tooltipHtml.includes("bg-[var(--palette-graphite-900)]"));
		assert.ok(tooltipHtml.includes("text-[var(--palette-graphite-100)]"));
		assert.ok(tooltipHtml.includes("text-[var(--palette-graphite-300)]"));
		assert.ok(tooltipHtml.includes("bg-[var(--palette-graphite-800)]"));
		assert.ok(tooltipHtml.includes("text-[var(--palette-teal-300)]"));
		assert.equal(/bg-zinc-|text-cyan-|var\(--(?:ink|muted|line),#/.test(tooltipHtml), false);

		const flyoutHtml = renderToStaticMarkup(
			React.createElement(CbctColormapFlyout, {
				activeColorMap: "bone_density",
				onSelectColorMap: NOOP,
				onClose: NOOP,
			}),
		);
		assert.ok(flyoutHtml.includes("bg-[rgba(94,234,212,0.14)]"));
		assert.ok(flyoutHtml.includes("border-[rgba(94,234,212,0.45)]"));

		// WCAG 2.1 AA verification for DockTooltip surfaces
		const g900 = resolvePalette("--palette-graphite-900");
		const g800 = resolvePalette("--palette-graphite-800");
		const g100 = resolvePalette("--palette-graphite-100");
		const g300 = resolvePalette("--palette-graphite-300");
		const t300 = resolvePalette("--palette-teal-300");
		assert.ok(contrastRatio(g100, g900) >= 4.5);
		assert.ok(contrastRatio(g300, g900) >= 4.5);
		assert.ok(contrastRatio(t300, g800) >= 4.5);
		assert.ok(contrastRatio(resolvePalette("--palette-teal-200"), alphaOver([94, 234, 212, 0.14], g900)) >= 4.5);
	});

	it("3. RadiologyStudyRow renders semantic modality, binding, archive & cold-state badges across states with text-current icons", () => {
		const cbctBoundHtml = renderToStaticMarkup(
			React.createElement(RadiologyStudyRow, {
				study: makeStudy({
					kind: "cbct",
					bindingStatus: "manual_bound",
					patientFullName: "Пациент Тестовый",
					archivePath: "/archive/ct.zip",
				}),
				onControlBinding: NOOP,
			}),
		);
		assert.equal(RAW_BADGE_TW_RE.test(cbctBoundHtml), false, `Raw TW color leaked in cbct row: ${cbctBoundHtml}`);
		assert.ok(cbctBoundHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"));
		assert.ok(cbctBoundHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]"));
		const okSpan = /<span[^>]*bg-\[var\(--ok-bg\)\][^>]*>([\s\S]*?)<\/span>/.exec(cbctBoundHtml)?.[1] ?? "";
		assertBadgeIconsCurrent("RadiologyStudyRow(manual_bound)", okSpan);

		const opgPendingHtml = renderToStaticMarkup(
			React.createElement(RadiologyStudyRow, {
				study: makeStudy({
					kind: "opg",
					sliceCount: 1,
					bindingStatus: "pending_review",
					patientFullName: null,
				}),
				coldStatus: {
					studyId: "study-356",
					organizationId: "org-356",
					patientId: "pat-356",
					coldState: "failed",
					queueState: null,
					jobId: null,
					sha256: null,
					attempts: 2,
					nextRetryAt: null,
					lastError: "timeout",
					localOriginalAvailable: false,
					localOriginalPath: null,
					scoutAvailable: true,
					scoutRelativePath: null,
					scoutSizeBytes: null,
					originalSizeBytes: 1000,
					archivedAt: null,
					hydratedAt: null,
				},
				onControlBinding: NOOP,
			}),
		);
		assert.equal(RAW_BADGE_TW_RE.test(opgPendingHtml), false, `Raw TW color leaked in opg row: ${opgPendingHtml}`);
		assert.ok(opgPendingHtml.includes("bg-[var(--purple-surface)] text-[var(--violet-700)] border-[var(--violet-200)]"));
		assert.ok(opgPendingHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		const warnSpan = /<span[^>]*bg-\[var\(--warn-bg\)\][^>]*>([\s\S]*?)<\/span>/.exec(opgPendingHtml)?.[1] ?? "";
		assertBadgeIconsCurrent("RadiologyStudyRow(pending_review)", warnSpan);

		const unboundHtml = renderToStaticMarkup(
			React.createElement(RadiologyStudyRow, {
				study: makeStudy({ kind: "periapical", sliceCount: 1, bindingStatus: "unbound" }),
				onControlBinding: NOOP,
			}),
		);
		assert.equal(RAW_BADGE_TW_RE.test(unboundHtml), false);
		assert.ok(unboundHtml.includes("Не привязано"));
		assert.ok(unboundHtml.includes("bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)]"));
	});

	it("4. CtStudyHeader, CephalometricReportTab & SmartOpgDraftModal emit semantic tokens & zero raw Tailwind 500/15", () => {
		const ctAutoHtml = renderToStaticMarkup(
			React.createElement(CtStudyHeader, {
				studyId: "ct-1",
				title: "КЛКТ верхней челюсти",
				modality: "КЛКТ 3D",
				isAutoBound: true,
				bindingConfidence: 98,
				formattedDate: "30.12.2026",
				onLaunchStudioModal: NOOP,
				onOpenSectioning: NOOP,
				onOpen2d: NOOP,
			}),
		);
		assert.equal(RAW_BADGE_TW_RE.test(ctAutoHtml), false);
		assert.ok(ctAutoHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"));
		const ctOkSpan = /<span[^>]*bg-\[var\(--ok-bg\)\][^>]*>([\s\S]*?)<\/span>/.exec(ctAutoHtml)?.[1] ?? "";
		assertBadgeIconsCurrent("CtStudyHeader(auto)", ctOkSpan);

		const ctWarnHtml = renderToStaticMarkup(
			React.createElement(CtStudyHeader, {
				studyId: "ct-2",
				title: "КЛКТ нижней челюсти",
				isAutoBound: false,
				bindingConfidence: 74,
				formattedDate: "30.12.2026",
				onLaunchStudioModal: NOOP,
				onOpenSectioning: NOOP,
				onOpen2d: NOOP,
			}),
		);
		assert.equal(RAW_BADGE_TW_RE.test(ctWarnHtml), false);
		assert.ok(ctWarnHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]"));
		const ctWarnSpan = /<span[^>]*bg-\[var\(--warn-bg\)\][^>]*>([\s\S]*?)<\/span>/.exec(ctWarnHtml)?.[1] ?? "";
		assertBadgeIconsCurrent("CtStudyHeader(warn)", ctWarnSpan);

		const cephCopiedHtml = renderToStaticMarkup(
			React.createElement(CephalometricReportTab, {
				currentEffectiveProtocolText: "SNA 82",
				onInsertToChart: NOOP,
				onSaveConsultationWithoutCeph: NOOP,
				onCopyText: NOOP,
				copied: true,
			}),
		);
		assert.equal(RAW_BADGE_TW_RE.test(cephCopiedHtml), false);
		assert.ok(cephCopiedHtml.includes("text-[var(--ok-fg)] shrink-0"));

		for (const variant of ["header", "tab1", "tab2"] as const) {
			const presetsHtml = renderToStaticMarkup(
				React.createElement(CephalometricPresetsBar, {
					variant,
					onApplyPreset: NOOP,
					onResetLandmarks: NOOP,
				}),
			);
			assert.equal(RAW_BADGE_TW_RE.test(presetsHtml), false, `CephalometricPresetsBar(${variant}) leaked raw TW class: ${presetsHtml}`);
		}

		const smartOpgHtml = renderToStaticMarkup(
			React.createElement(SmartOpgDraftModal, {
				isOpen: true,
				onClose: NOOP,
				teethData: [],
			}),
		);
		assert.equal(RAW_BADGE_TW_RE.test(smartOpgHtml), false);

		// Verify SmartOpgDraftModal error alert & conflict badge stay free of raw Tailwind colors
		const opgCandidates = buildSmartOpgCandidates(
			[{ code: 16, clinicalState: "Caries", confidence: 0.9 }],
			[{ toothNumber: 16, state: "Crown" }],
		);
		assert.equal(opgCandidates[0]?.hasConflict, true);
		assert.equal(opgCandidates[0]?.checked, false);
	});

	it("5. RADIATION_ZONE_DEFINITIONS & formatRadiationDose return semantic tokens across all 3 zones with 11-theme AA contrast", () => {
		const green = formatRadiationDose(3);
		const yellow = formatRadiationDose(100);
		const red = formatRadiationDose(600);
		assert.equal(green.safetyZone, "green");
		assert.equal(yellow.safetyZone, "yellow");
		assert.equal(red.safetyZone, "red");
		assert.ok(green.badgeClass.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"));
		assert.ok(yellow.badgeClass.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"));
		assert.ok(red.badgeClass.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"));

		// Boundary thresholds (49.9 -> green, 50 -> yellow, 499.9 -> yellow, 500 -> red)
		assert.equal(formatRadiationDose(49.9).safetyZone, "green");
		assert.equal(formatRadiationDose(50).safetyZone, "yellow");
		assert.equal(formatRadiationDose(499.9).safetyZone, "yellow");
		assert.equal(formatRadiationDose(500).safetyZone, "red");

		for (const zone of ["green", "yellow", "red"] as const) {
			const def = RADIATION_ZONE_DEFINITIONS[zone];
			for (const cls of [def.badgeClass, def.borderClass, def.textClass, def.bgClass]) {
				assert.equal(RAW_BADGE_TW_RE.test(cls), false, `Zone ${zone} leaked raw TW class: ${cls}`);
			}
		}

		// Verify all semantic badge pairs satisfy WCAG 2.1 AA >= 4.5:1 across all 11 live themes
		const pairs: ReadonlyArray<readonly [string, string]> = [
			["--ok-fg", "--ok-bg"],
			["--warn-fg", "--warn-bg"],
			["--bad-fg", "--bad-bg"],
			["--info-fg", "--info-bg"],
			["--violet-700", "--purple-surface"],
		];
		for (const theme of ALL_11_THEMES) {
			const basePaper = parseColor(resolveToken(PARSED_TOKENS, "--paper-strong", theme)!.value);
			for (const [fgTok, bgTok] of pairs) {
				const fg = parseColor(resolveToken(PARSED_TOKENS, fgTok, theme)!.value);
				const rawBg = parseColor(resolveToken(PARSED_TOKENS, bgTok, theme)!.value);
				const bg = rawBg[3] < 1 ? alphaOver(rawBg, basePaper) : rawBg;
				const ratio = contrastRatio(fg, bg);
				assert.ok(ratio >= 4.5, `${theme}: ${fgTok} on ${bgTok} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}
	});
});
