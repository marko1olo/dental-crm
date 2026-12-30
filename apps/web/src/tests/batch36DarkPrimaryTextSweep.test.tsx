/**
 * batch36DarkPrimaryTextSweep.test.tsx
 *
 * Real behavioral & WCAG 2.1 AA verification across all 11 live themes for Batch 36:
 * 1. Confirms all 40 migrated CSS files parse cleanly (balanced braces, zero `color: var(--primary)`,
 *    `color: var(--primary-strong)`, `color: var(--primary-hover)`, or `color: var(--teal-dark)`).
 * 2. Extracts actual `(color, background)` declarations from representative selectors across
 *    every domain (cashier, lab, patients, cabinet, self-checkin, radiology, darkroom badges,
 *    recalls, schedule, treatment-plans, chairside, warranty, analytics, marketing, inventory,
 *    leads, comms, ops, contrast-fixes) and asserts WCAG 2.1 AA >= 4.5:1 across all 11 themes.
 * 3. Proves the evaluator catches exact pre-Batch36 regressions:
 *    - `--primary` / `--primary-strong` / `--primary-hover` text on dark `--paper` surfaces;
 *    - `--primary-hover` (`#115e59`) on light-theme permanent darkroom `#0f172a` badge (`<2:1`);
 *    - `color-mix(in srgb, var(--primary) 15%, transparent)` over light `--paper` (`4.43:1`);
 *    - `--teal-dark` border-only files remain untouched for borders while `color: var(--teal-dark)` = 0;
 *    - lab files migrated in B98 (`dentalLabShades.css`, `dentalLabTeeth.css`) use `--primary` / `--primary-fg` /
 *      `--primary-strong` with zero `!important` and pass WCAG 2.1 AA across all 11 themes.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Rule } from "postcss";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS);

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

const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;

const MIGRATED_40_CSS_FILES = [
	"styles/contrast-fixes.css",
	"components/finance/cashier.css",
	"components/lab/mobile/styles/mobileLabContact.css",
	"components/lab/mobile/styles/mobileLabProgress.css",
	"components/lab/mobile/styles/mobileLabSheetBody.css",
	"components/patients/styles/patientStudio.css",
	"components/photography/clinicalPhotography.css",
	"components/photography/styles/photoHeader.css",
	"components/portal/patientCabinet/cabinetStyles/cabinetAppointments.css",
	"components/portal/patientCabinet/cabinetStyles/cabinetDarkTheme.css",
	"components/portal/patientCabinet/cabinetStyles/cabinetPlansThreeTier.css",
	"components/portal/selfCheckin/selfCheckinStyles/selfCheckinConsents.css",
	"components/portal/selfCheckin/selfCheckinStyles/selfCheckinHeader.css",
	"components/radiology/cephModal/CephalometricAnalysisModal.css",
	"components/radiology/mobileRadiology.css",
	"components/radiology/reportStyles/reportA4Paper.css",
	"components/radiology/reportStyles/reportFindingsTable.css",
	"components/radiology/reportStyles/reportModal.css",
	"components/recalls/styles/recallTaskCalls.css",
	"components/schedule/mobile/agendaStyles/agendaMonthNav.css",
	"components/schedule/scheduleStyles/scheduleToolbarAndChips.css",
	"components/treatment-plans/styles/mobileTierSwitcher.css",
	"components/visit/chairsideStyles/chairsideBottomBar.css",
	"components/visit/chairsideStyles/chairsideDiagnosisSelect.css",
	"components/visit/chairsideStyles/chairsideObjectiveGrid.css",
	"components/warranty/warrantyPassport.css",
	"pages/analyticsStyles/analyticsHeader.css",
	"pages/marketingStyles/marketingDashboardButtons.css",
	"pages/marketingStyles/marketingDashboardCohorts.css",
	"pages/marketingStyles/marketingDashboardFunnelAndIntake.css",
	"pages/marketingStyles/marketingDashboardKpis.css",
	"pages/marketingStyles/marketingDashboardRomi.css",
	"styles/inventoryStyles/inventoryCategoryChips.css",
	"styles/modules/leads.css",
	"styles/modules/patient-communications.css",
	"styles/onboardingStyles/onboardingHeader.css",
	"styles/operationsStyles/operationsEditorAndTemplates.css",
	"styles/patientsRedesignStyles/patientsRedesignHeader.css",
	"styles/premiumStyles/premiumNavFinishes.css",
	"styles/VisitView.css",
] as const;

const BORDER_ONLY_TEAL_DARK_FILES = [
	"components/audio/CanvasWaveform.css",
	"components/workspaceActions/workspaceActionStyles/controls.css",
	"styles/chips.css",
] as const;

const MIGRATED_PRIMARY_STRONG_BORDER_FILES = [
	"components/lab/styles/dentalLabShades.css",
	"components/lab/styles/dentalLabTeeth.css",
] as const;

function stripComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function readCss(relPath: string): string {
	return stripComments(readFileSync(path.join(WEB_SRC, relPath), "utf8"));
}

function normalizeSelector(selector: string): string {
	return selector.replace(/\s+/g, " ").trim();
}

function splitSelectorList(selector: string): string[] {
	const parts: string[] = [];
	let current = "";
	let parenDepth = 0;
	let bracketDepth = 0;
	for (const ch of selector) {
		if (ch === "(") parenDepth += 1;
		else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
		else if (ch === "[") bracketDepth += 1;
		else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;
		if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
			parts.push(normalizeSelector(current));
			current = "";
			continue;
		}
		current += ch;
	}
	if (current.trim().length > 0) {
		parts.push(normalizeSelector(current));
	}
	return parts;
}

function ruleToBody(rule: Rule): string {
	const decls: string[] = [];
	rule.each((node) => {
		if (node.type === "decl") {
			decls.push(`${node.prop.trim()}: ${node.value.trim()};`);
		}
	});
	return decls.join(" ");
}

function extractRuleBody(css: string, selector: string): string {
	const root = postcss.parse(css, { from: "inline.css" });
	const target = normalizeSelector(selector);
	let matchedBody: string | null = null;
	root.walkRules((rule) => {
		if (matchedBody !== null) return;
		const normalized = normalizeSelector(rule.selector);
		if (normalized === target || splitSelectorList(rule.selector).includes(target)) {
			matchedBody = ruleToBody(rule);
		}
	});
	assert.ok(matchedBody, `Expected CSS rule body for selector "${selector}"`);
	return matchedBody;
}

function extractVar(ruleBody: string, prop: "color" | "background" | "background-color"): string {
	const re = new RegExp(`(?:^|;|\\s)${prop}\\s*:\\s*var\\(\\s*(--[\\w-]+)`, "m");
	const match = re.exec(ruleBody);
	assert.ok(match?.[1], `Expected "${prop}: var(--...)" inside rule:\n${ruleBody}`);
	return match[1];
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function assertBalancedBraces(css: string, relPath: string): void {
	let depth = 0;
	for (const ch of css) {
		if (ch === "{") depth += 1;
		else if (ch === "}") depth -= 1;
		assert.ok(depth >= 0, `Unmatched '}' in ${relPath}`);
	}
	assert.equal(depth, 0, `Unbalanced braces (depth=${depth}) in ${relPath}`);
}

describe("Batch 36: Complete 11-theme --primary-text contrast sweep", () => {
	it("1. All 40 migrated CSS files have balanced braces and zero non-text --primary/--teal-dark color tokens", () => {
		const forbiddenPatterns: ReadonlyArray<readonly [string, RegExp]> = [
			["color: var(--primary)", /(?:^|[^-\w])color\s*:\s*var\(\s*--primary(?:\s*[,)])/m],
			["color: var(--primary-strong)", /(?:^|[^-\w])color\s*:\s*var\(\s*--primary-strong\b/m],
			["color: var(--primary-hover)", /(?:^|[^-\w])color\s*:\s*var\(\s*--primary-hover\b/m],
			["color: var(--teal-dark)", /(?:^|[^-\w])color\s*:\s*var\(\s*--teal-dark\b/m],
		];

		for (const relPath of MIGRATED_40_CSS_FILES) {
			const clean = readCss(relPath);
			assertBalancedBraces(clean, relPath);
			for (const [label, re] of forbiddenPatterns) {
				assert.equal(re.test(clean), false, `Forbidden ${label} remains in ${relPath}`);
			}
		}

		// Verify the 3 remaining border-only --teal-dark files really have zero `color: var(--teal-dark)`
		for (const relPath of BORDER_ONLY_TEAL_DARK_FILES) {
			const clean = readCss(relPath);
			assert.equal(
				/(?:^|[^-\w])color\s*:\s*var\(\s*--teal-dark\b/m.test(clean),
				false,
				`Unexpected color: var(--teal-dark) in ${relPath}`,
			);
			assert.equal(
				/border-color\s*:\s*var\(\s*--teal-dark\b/m.test(clean),
				true,
				`Expected border-color: var(--teal-dark) to remain intact in ${relPath}`,
			);
		}

		// Verify lab shade/tooth files migrated in B98 use semantic --primary/--primary-fg/--primary-strong (zero !important)
		for (const relPath of MIGRATED_PRIMARY_STRONG_BORDER_FILES) {
			const clean = readCss(relPath);
			assertBalancedBraces(clean, relPath);
			assert.equal(
				/(?:^|[^-\w])color\s*:\s*var\(\s*--teal-dark\b/m.test(clean),
				false,
				`Unexpected color: var(--teal-dark) in ${relPath}`,
			);
			assert.equal(
				/background\s*:\s*var\(\s*--primary\s*\)/m.test(clean),
				true,
				`Expected background: var(--primary) in ${relPath}`,
			);
			assert.equal(
				/(?:^|[^-\w])color\s*:\s*var\(\s*--primary-fg\s*\)/m.test(clean),
				true,
				`Expected color: var(--primary-fg) in ${relPath}`,
			);
			assert.equal(
				/border-color\s*:\s*var\(\s*--primary-strong\s*\)/m.test(clean),
				true,
				`Expected border-color: var(--primary-strong) in ${relPath}`,
			);
			assert.equal(
				clean.includes("!important"),
				false,
				`Expected zero !important after B98 migration in ${relPath}`,
			);
		}

		// Exercise live token resolver & WCAG evaluator across all 11 themes
		for (const theme of ALL_11_THEMES) {
			const resolved = resolveToken(PARSED_TOKENS, "--primary-text", theme);
			assert.ok(resolved, `Missing --primary-text for ${theme}`);
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--primary-text", "--paper"],
					["--primary-fg", "--primary"],
					["--primary-fg", "--primary-strong"],
				],
				SOLID_BACKDROPS,
			);
			assert.deepEqual(fails, [], `--primary-text/--primary-fg failed in ${theme}: ${fails.join("; ")}`);
		}
	});

	it("2. Extracted domain selector token pairs satisfy WCAG 2.1 AA (>= 4.5:1) across all 11 themes", () => {
		const selectors: ReadonlyArray<readonly [string, string, "background" | "background-color"]> = [
			["styles/contrast-fixes.css", ".dente-pill-active", "background-color"],
			["components/lab/mobile/styles/mobileLabContact.css", ".mobile-lab-call-btn", "background"],
			["components/lab/mobile/styles/mobileLabProgress.css", ".mobile-lab-stage-item.is-current .mobile-lab-stage-circle", "background"],
			["components/lab/mobile/styles/mobileLabSheetBody.css", ".mobile-lab-status-action-btn.is-active", "background"],
			["components/patients/styles/patientStudio.css", ".patient-studio-tab-btn.active", "background-color"],
			["components/patients/styles/patientStudio.css", ".patient-studio-badge-regular", "background-color"],
			["components/photography/styles/photoHeader.css", ".photo-protocol-badge-icon", "background"],
			["components/radiology/cephModal/CephalometricAnalysisModal.css", ".ceph-voice-bar", "background"],
			["components/radiology/reportStyles/reportModal.css", ".radiology-report-icon-box", "background"],
			["components/radiology/reportStyles/reportModal.css", ".radiology-segment-btn.active", "background"],
			["components/recalls/styles/recallTaskCalls.css", ".recall-badge--task-type", "background-color"],
			["components/warranty/warrantyPassport.css", ".warranty-unified-card .card-tag.highlight", "background"],
			["components/warranty/warrantyPassport.css", ".rem-card-tooth", "background"],
			["pages/marketingStyles/marketingDashboardFunnelAndIntake.css", ".marketing-funnel-num", "background"],
			["pages/marketingStyles/marketingDashboardFunnelAndIntake.css", ".marketing-funnel-cr", "background"],
			["pages/marketingStyles/marketingDashboardRomi.css", ".marketing-best-channel-box", "background"],
			["styles/inventoryStyles/inventoryCategoryChips.css", ".mobile-inventory-chip.active", "background"],
			["styles/modules/leads.css", ".leads-viewmode-badge", "background"],
			["styles/modules/patient-communications.css", ".communication-task-saving", "background"],
			["styles/operationsStyles/operationsEditorAndTemplates.css", ".ops-preview__title", "background"],
		];

		// Verify operationsEditorAndTemplates separately for its container background (.ops-preview)
		const pairs: Array<readonly [string, string]> = [];
		for (const [relPath, selector, bgProp] of selectors) {
			const css = readCss(relPath);
			if (relPath.endsWith("operationsEditorAndTemplates.css")) {
				const fg = extractVar(extractRuleBody(css, ".ops-preview__title"), "color");
				const bg = extractVar(extractRuleBody(css, ".ops-preview"), "background");
				pairs.push([fg, bg]);
				continue;
			}
			const rule = extractRuleBody(css, selector);
			const fg = extractVar(rule, "color");
			const bg = extractVar(rule, bgProp);
			pairs.push([fg, bg]);
		}

		// Screen preview radiology report A4 title & conclusion box use themed --paper-strong/--paper
		pairs.push([
			extractVar(extractRuleBody(readCss("components/radiology/reportStyles/reportA4Paper.css"), ".radiology-report-doc-title"), "color"),
			extractVar(extractRuleBody(readCss("components/radiology/reportStyles/reportA4Paper.css"), ".radiology-report-a4-sheet"), "background"),
		]);
		pairs.push([
			extractVar(extractRuleBody(readCss("components/radiology/reportStyles/reportFindingsTable.css"), ".radiology-report-conclusion-title"), "color"),
			extractVar(extractRuleBody(readCss("components/radiology/reportStyles/reportFindingsTable.css"), ".radiology-report-conclusion-box"), "background"),
		]);

		// Also explicitly cover all 5 solid surfaces for --primary-text
		for (const backdrop of SOLID_BACKDROPS) {
			pairs.push(["--primary-text", backdrop]);
		}

		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			failures.push(...collectWcagFailures(PARSED_TOKENS, theme, pairs, SOLID_BACKDROPS));
		}
		assert.deepEqual(failures, [], `WCAG 2.1 AA failures across 11 themes:\n${failures.join("\n")}`);
	});

	it("3. Permanent darkroom badges and color-mix translucent pills pass >= 4.5:1 across all 11 themes", () => {
		const mobRadCss = readCss("components/radiology/mobileRadiology.css");
		const scaleFgTok = extractVar(extractRuleBody(mobRadCss, ".mobile-radiology-scale-badge"), "color");
		const carouselFgTok = extractVar(extractRuleBody(mobRadCss, ".mobile-radiology-carousel-badge"), "color");
		assert.equal(scaleFgTok, "--palette-teal-300");
		assert.equal(carouselFgTok, "--palette-teal-300");

		const cashierCss = readCss("components/finance/cashier.css");
		const cashierTabFgTok = extractVar(extractRuleBody(cashierCss, ".cashier-tab-btn-active"), "color");
		assert.equal(cashierTabFgTok, "--primary-text");

		const stageCtaCss = readCss("components/visit/chairsideStyles/chairsideBottomBar.css");
		const stageCtaRule = extractRuleBody(stageCtaCss, ".mobile-chairside-stage-cta");
		assert.equal(extractVar(stageCtaRule, "color"), "--primary-text");
		assert.match(stageCtaRule, /color-mix\(in srgb, var\(--primary\) 12%, var\(--paper\)\)/);

		for (const theme of ALL_11_THEMES) {
			const scaleFg = parseColor(resolveToken(PARSED_TOKENS, scaleFgTok, theme)?.value ?? "");
			const darkBadgeBg = alphaOver([15, 23, 42, 0.82], [0, 0, 0, 1]);
			const carouselBg = alphaOver([0, 0, 0, 0.75], [0, 0, 0, 1]);
			const rScale = contrastRatio(scaleFg, darkBadgeBg);
			const rCarousel = contrastRatio(scaleFg, carouselBg);
			assert.ok(rScale >= 4.5, `${theme} darkroom scale badge contrast ${rScale.toFixed(2)}:1 < 4.5:1`);
			assert.ok(rCarousel >= 4.5, `${theme} darkroom carousel badge contrast ${rCarousel.toFixed(2)}:1 < 4.5:1`);

			const paper = parseColor(resolveToken(PARSED_TOKENS, "--paper", theme)?.value ?? "");
			const primary = parseColor(resolveToken(PARSED_TOKENS, "--primary", theme)?.value ?? "");
			const primaryText = parseColor(resolveToken(PARSED_TOKENS, "--primary-text", theme)?.value ?? "");

			// Cashier active tab background: rgba(13, 148, 136, 0.12) over --paper
			const cashierBg = alphaOver([13, 148, 136, 0.12], paper);
			const rCashier = contrastRatio(primaryText, cashierBg);
			assert.ok(rCashier >= 4.5, `${theme} cashier-tab-btn-active contrast ${rCashier.toFixed(2)}:1 < 4.5:1`);

			// Chairside stage CTA: color-mix(in srgb, var(--primary) 12%, var(--paper))
			const mix12Bg = alphaOver([primary[0], primary[1], primary[2], 0.12], paper);
			const rMix12 = contrastRatio(primaryText, mix12Bg);
			assert.ok(rMix12 >= 4.5, `${theme} chairside-stage-cta 12% mix contrast ${rMix12.toFixed(2)}:1 < 4.5:1`);
		}
	});

	it("4. Evaluator catches exact pre-Batch36 regressions (darkroom light-theme, 15% color-mix, --primary-strong/-hover)", () => {
		// Regression A: old --primary-hover (#115e59) in light theme on permanent darkroom badge (#0f172a over #000)
		const lightHover = parseColor(resolveToken(PARSED_TOKENS, "--primary-hover", "light")?.value ?? "");
		const darkBadge = alphaOver([15, 23, 42, 0.82], [0, 0, 0, 1]);
		const oldDarkroomRatio = contrastRatio(lightHover, darkBadge);
		assert.ok(oldDarkroomRatio < 2.5, `Expected old light darkroom badge < 2.5:1, got ${oldDarkroomRatio.toFixed(2)}:1`);

		// Regression B: old mobileLabContact.css 15% color-mix over light --paper
		const lightPaper = parseColor(resolveToken(PARSED_TOKENS, "--paper", "light")?.value ?? "");
		const lightPrimary = parseColor(resolveToken(PARSED_TOKENS, "--primary", "light")?.value ?? "");
		const lightPrimaryText = parseColor(resolveToken(PARSED_TOKENS, "--primary-text", "light")?.value ?? "");
		const oldMix15Bg = alphaOver([lightPrimary[0], lightPrimary[1], lightPrimary[2], 0.15], lightPaper);
		const oldMix15Ratio = contrastRatio(lightPrimaryText, oldMix15Bg);
		assert.ok(oldMix15Ratio < 4.5, `Expected old 15% color-mix < 4.5:1 in light theme, got ${oldMix15Ratio.toFixed(2)}:1`);

		// Regression C: --primary, --primary-strong, --primary-hover fail on dark --paper
		const darkFailures = collectWcagFailures(
			PARSED_TOKENS,
			"dark",
			[
				["--primary", "--paper"],
				["--primary-strong", "--paper"],
				["--primary-hover", "--paper"],
			],
			["--paper"],
		);
		assert.equal(darkFailures.length, 3, `Expected 3 dark-theme failures, got: ${darkFailures.join("; ")}`);

		// Regression D: radiology report A4 screen preview is NOT forced white (uses --paper-strong / --paper)
		assert.match(readCss("components/radiology/reportStyles/reportA4Paper.css"), /background:\s*var\(--paper-strong\)/);
		assert.match(readCss("components/radiology/reportStyles/reportFindingsTable.css"), /background:\s*var\(--paper\)/);
	});
});
