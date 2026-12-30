/**
 * batch39DarkSlateTokensContrast.test.tsx
 *
 * Real behavioral & WCAG 2.1 AA verification for Batch 39:
 * 1. Verifies all 42 migrated pure-CSS files parse cleanly (balanced braces, zero unlayered
 *    legacy `#1e293b` / `#0f172a` / `#334155` tokens outside intentional A4 print sheet
 *    isolation in `emrTreatmentProtocol.css`, and zero regressions in `bookingThemes.css`).
 * 2. Evaluates real `(color, background)` token pairs used across the migrated SanPiN, Booking,
 *    SelfCheckin, PWA, Schedule, Prices, Modal, EMR, Odontogram, Radiology Hot-Folder &
 *    ViewerDarkHygiene selectors across `light` + all 6 dark themes (`dark`, `night`, `oled`,
 *    `ocean`, `emerald`, `cyber_xray`) via `parseTokensCss` + `collectWcagFailures` (>= 4.5:1).
 * 3. Proves the evaluator catches regressions (legacy `#1e293b`/`#0f172a`/`#334155` tokens,
 *    low-contrast dark text on dark surfaces, broken badge pairs) and distinguishes legitimate
 *    A4 paper ink (`#0f172a` on `#ffffff` inside `.emr-studio-a4-sheet`).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_CSS);

const ALL_CHECKED_THEMES = [
	"light",
	"dark",
	"night",
	"oled",
	"ocean",
	"emerald",
	"cyber_xray",
] as const;

const SURFACE_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;

const LEGACY_DARK_SLATE_RE = /#(?:1e293b|0f172a|334155)\b/gi;

const ZERO_SLATE_CSS_FILES = [
	"components/sanpin/styles/sanpinTableThemes.css",
	"components/sanpin/styles/sanpinNavigation.css",
	"components/sanpin/styles/sanpinLayout.css",
	"components/sanpin/styles/sanpinButtons.css",
	"components/sanpin/styles/sanpinDropdown.css",
	"components/sanpin/styles/sanpinModals.css",
	"components/sanpin/styles/sanpinTables.css",
	"components/booking/styles/bookingThemes.css",
	"components/portal/selfCheckin/selfCheckinStyles/selfCheckinThemesDarkBase.css",
	"components/portal/selfCheckin/selfCheckinStyles/selfCheckinThemesDarkModules.css",
	"pwa/pwaModal.css",
	"styles/scheduleStyles/scheduleDarkTheme.css",
	"components/settings/pricesTab/styles/catalogStyles/pricesCategoriesNav.css",
	"components/settings/pricesTab/styles/catalogStyles/pricesItemActions.css",
	"components/settings/pricesTab/styles/catalogStyles/pricesModalEditor.css",
	"components/settings/pricesTab/styles/catalogStyles/pricesServiceRows.css",
	"components/settings/pricesTab/styles/catalogStyles/pricesTechnologicalMap.css",
	"styles/modalStyles/modalAlertConfirm.css",
	"styles/modalStyles/modalBody.css",
	"styles/modalStyles/modalClinicalRules.css",
	"styles/modalStyles/modalDialogBase.css",
	"styles/modalStyles/modalDrawer.css",
	"styles/modalStyles/modalFooter.css",
	"styles/modalStyles/modalHeader.css",
	"styles/modalStyles/modalImagingViewerBase.css",
	"components/emr/emrStyles/emrComplaintsAndAnamnesis.css",
	"components/emr/emrStyles/emrLayoutAndHeader.css",
	"components/emr/emrStyles/emrMobileSheet.css",
	"components/emr/emrStyles/emrObjectiveExam.css",
	"components/emr/emrStyles/emrSomaticNormQuickBar.css",
	"components/odontogram/odontogramStyles/odontogramEstimator.css",
	"components/odontogram/odontogramStyles/odontogramInteractive.css",
	"components/odontogram/odontogramStyles/odontogramMobileQuadrants.css",
	"components/odontogram/odontogramStyles/odontogramPediatric.css",
	"components/odontogram/odontogramStyles/odontogramRestorations.css",
	"components/odontogram/odontogramStyles/odontogramThemeTokens.css",
	"components/odontogram/odontogramStyles/odontogramToolbar.css",
	"components/odontogram/odontogramStyles/odontogramToolbarStamps.css",
	"components/radiology/hotFolderIntake.css",
	"components/radiology/hotFolderIntakeDock.css",
	"styles/imagingStyles/viewer/viewerDarkHygiene.css",
] as const;

const A4_ISOLATED_CSS_FILE = "components/emr/emrStyles/emrTreatmentProtocol.css";

function stripComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function readCss(relPath: string): string {
	return stripComments(readFileSync(path.join(WEB_SRC, relPath), "utf8"));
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

function extractRuleBody(css: string, selector: string): string {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const re = new RegExp(`(?:^|[}\\s,])${escaped}(?:\\s*,[^\\{]*)?\\s*\\{([^}]*)\\}`, "m");
	const match = re.exec(css);
	assert.ok(match?.[1], `Expected CSS rule body for selector "${selector}"`);
	return match[1];
}

function extractVarFromDecl(
	ruleBody: string,
	prop: "color" | "background" | "background-color",
): string {
	const re = new RegExp(`(?:^|;|\\s)${prop}\\s*:\\s*var\\(\\s*(--[\\w-]+)`, "m");
	const match = re.exec(ruleBody);
	assert.ok(match?.[1], `Expected "${prop}: var(--...)" inside rule:\n${ruleBody}`);
	return match[1];
}

function findNonA4SlateHexes(css: string): string[] {
	const hits: string[] = [];
	for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		const selector = match[1]?.trim() ?? "";
		const body = match[2] ?? "";
		if (selector.includes(".emr-studio-a4-sheet")) continue;
		const matched = body.match(LEGACY_DARK_SLATE_RE);
		if (matched) hits.push(`${selector}: ${matched.join(",")}`);
	}
	return hits;
}

describe("Batch 39: Dark slate hex sweep (#1e293b/#0f172a/#334155) & 7-theme WCAG AA contrast", () => {
	it("1. All 41 non-A4 CSS files have balanced braces and zero #1e293b/#0f172a/#334155 tokens", () => {
		for (const relPath of ZERO_SLATE_CSS_FILES) {
			const clean = readCss(relPath);
			assertBalancedBraces(clean, relPath);
			const hits = clean.match(LEGACY_DARK_SLATE_RE) ?? [];
			assert.deepEqual(
				hits,
				[],
				`Unexpected legacy dark slate hex(es) in ${relPath}: ${hits.join(", ")}`,
			);
		}
		// Smoke-check real token resolver across all 7 themes alongside zero-slate file check
		for (const theme of ALL_CHECKED_THEMES) {
			const paper = resolveToken(PARSED_TOKENS, "--paper", theme);
			assert.ok(paper && !LEGACY_DARK_SLATE_RE.test(paper.value), `Invalid --paper for ${theme}`);
			LEGACY_DARK_SLATE_RE.lastIndex = 0;
		}
	});

	it("2. emrTreatmentProtocol.css removes dark-card #1e293b while keeping intentional A4 #0f172a ink on white", () => {
		const clean = readCss(A4_ISOLATED_CSS_FILE);
		assertBalancedBraces(clean, A4_ISOLATED_CSS_FILE);
		assert.deepEqual(
			findNonA4SlateHexes(clean),
			[],
			"Unexpected dark-slate hex outside .emr-studio-a4-sheet in emrTreatmentProtocol.css",
		);
		const a4Body = extractRuleBody(clean, ".emr-studio-a4-sheet");
		assert.match(a4Body, /background\s*:\s*#ffffff/i);
		assert.match(a4Body, /color\s*:\s*#0f172a/i);
		const a4Contrast = contrastRatio(parseColor("#0f172a"), parseColor("#ffffff"));
		assert.ok(a4Contrast >= 15, `Expected A4 sheet ink contrast >= 15:1, got ${a4Contrast.toFixed(2)}:1`);
	});

	it("3. Migrated semantic token pairs satisfy WCAG 2.1 AA (>= 4.5:1) in light + all 6 dark themes", () => {
		const sanpinTables = readCss("components/sanpin/styles/sanpinTableThemes.css");
		const sanpinButtons = readCss("components/sanpin/styles/sanpinButtons.css");
		const sanpinDropdown = readCss("components/sanpin/styles/sanpinDropdown.css");
		const sanpinLayout = readCss("components/sanpin/styles/sanpinLayout.css");
		const pricesRows = readCss("components/settings/pricesTab/styles/catalogStyles/pricesServiceRows.css");
		const emrHeader = readCss("components/emr/emrStyles/emrLayoutAndHeader.css");
		const emrComplaints = readCss("components/emr/emrStyles/emrComplaintsAndAnamnesis.css");
		const selfCheckinMods = readCss(
			"components/portal/selfCheckin/selfCheckinStyles/selfCheckinThemesDarkModules.css",
		);
		const viewerDark = readCss("styles/imagingStyles/viewer/viewerDarkHygiene.css");

		const extractedPairs: ReadonlyArray<readonly [string, string, string]> = [
			[
				".sanpin-tag-success (dark)",
				extractVarFromDecl(extractRuleBody(sanpinTables, ".dark .sanpin-tag-success"), "color"),
				extractVarFromDecl(extractRuleBody(sanpinTables, ".dark .sanpin-tag-success"), "background"),
			],
			[
				".sanpin-tag-danger (dark)",
				extractVarFromDecl(extractRuleBody(sanpinTables, ".dark .sanpin-tag-danger"), "color"),
				extractVarFromDecl(extractRuleBody(sanpinTables, ".dark .sanpin-tag-danger"), "background"),
			],
			[
				".sanpin-tag-warning (dark)",
				extractVarFromDecl(extractRuleBody(sanpinTables, ".dark .sanpin-tag-warning"), "color"),
				extractVarFromDecl(extractRuleBody(sanpinTables, ".dark .sanpin-tag-warning"), "background"),
			],
			[
				".sanpin-tag-neutral (dark)",
				extractVarFromDecl(extractRuleBody(sanpinTables, ".dark .sanpin-tag-neutral"), "color"),
				extractVarFromDecl(extractRuleBody(sanpinTables, ".dark .sanpin-tag-neutral"), "background"),
			],
			[
				".sanpin-btn-options",
				extractVarFromDecl(extractRuleBody(sanpinButtons, ".sanpin-btn-options"), "color"),
				extractVarFromDecl(extractRuleBody(sanpinButtons, ".sanpin-btn-options"), "background"),
			],
			[
				".sanpin-dropdown-period-btn.active",
				extractVarFromDecl(extractRuleBody(sanpinDropdown, ".sanpin-dropdown-period-btn.active"), "color"),
				extractVarFromDecl(extractRuleBody(sanpinDropdown, ".sanpin-dropdown-period-btn.active"), "background"),
			],
			[
				".sanpin-kpi-summary-chip",
				extractVarFromDecl(extractRuleBody(sanpinLayout, ".sanpin-kpi-summary-chip"), "color"),
				extractVarFromDecl(extractRuleBody(sanpinLayout, ".sanpin-kpi-summary-chip"), "background"),
			],
			[
				".badge-tax",
				extractVarFromDecl(extractRuleBody(pricesRows, ".catalog-item-badges .badge-tax"), "color"),
				extractVarFromDecl(extractRuleBody(pricesRows, ".catalog-item-badges .badge-tax"), "background"),
			],
			[
				".badge-inactive",
				extractVarFromDecl(extractRuleBody(pricesRows, ".catalog-item-badges .badge-inactive"), "color"),
				extractVarFromDecl(extractRuleBody(pricesRows, ".catalog-item-badges .badge-inactive"), "background"),
			],
			[
				".emr-studio-tab-btn.active",
				extractVarFromDecl(extractRuleBody(emrHeader, ".emr-studio-tab-btn.active"), "color"),
				extractVarFromDecl(extractRuleBody(emrHeader, ".emr-studio-tab-btn.active"), "background"),
			],
			[
				".emr-highlight-chip",
				extractVarFromDecl(extractRuleBody(emrComplaints, ".emr-studio-field-value .emr-highlight-chip"), "color"),
				extractVarFromDecl(extractRuleBody(emrComplaints, ".emr-studio-field-value .emr-highlight-chip"), "background"),
			],
			[
				".selfcheckin-ticket-number-display (dark)",
				extractVarFromDecl(extractRuleBody(selfCheckinMods, ".dark .selfcheckin-ticket-number-display"), "color"),
				extractVarFromDecl(extractRuleBody(selfCheckinMods, ".dark .selfcheckin-ticket-number-display"), "background"),
			],
			[
				".selfcheckin-allergy-chip.active (dark)",
				extractVarFromDecl(extractRuleBody(selfCheckinMods, ".dark .selfcheckin-allergy-chip.active"), "color"),
				extractVarFromDecl(extractRuleBody(selfCheckinMods, ".dark .selfcheckin-allergy-chip.active"), "background"),
			],
			[
				".viewer-tool-button (dark)",
				extractVarFromDecl(extractRuleBody(viewerDark, "[data-theme=\"dark\"] .viewer-tool-button"), "color"),
				extractVarFromDecl(extractRuleBody(viewerDark, "[data-theme=\"dark\"] .viewer-tool-button"), "background"),
			],
			[
				".viewer-tool-button.active (dark)",
				extractVarFromDecl(extractRuleBody(viewerDark, "[data-theme=\"dark\"] .viewer-tool-button.active"), "color"),
				extractVarFromDecl(extractRuleBody(viewerDark, "[data-theme=\"dark\"] .viewer-tool-button.active"), "background"),
			],
		];

		const pairs = [
			...extractedPairs.map(([, fg, bg]) => [fg, bg] as const),
			["--ink", "--paper"] as const,
			["--ink", "--paper-soft"] as const,
			["--ink", "--paper-strong"] as const,
			["--ink-2", "--paper-soft"] as const,
			["--muted", "--paper"] as const,
			["--muted", "--paper-soft"] as const,
			["--primary-text", "--teal-soft"] as const,
			["--primary-fg", "--primary"] as const,
		];

		const failures: string[] = [];
		for (const theme of ALL_CHECKED_THEMES) {
			failures.push(...collectWcagFailures(PARSED_TOKENS, theme, pairs, SURFACE_BACKDROPS));
		}
		assert.deepEqual(
			failures,
			[],
			`WCAG 2.1 AA failures across light + 6 dark themes:\n${failures.join("\n")}`,
		);
	});

	it("4. Evaluator detects legacy blue-slate dark overrides and low-contrast token regressions", () => {
		const bookingThemes = readCss("components/booking/styles/bookingThemes.css");
		assert.equal(bookingThemes.includes("rgba(15, 23, 42"), false, "Legacy rgba(15,23,42) glass-panel left in bookingThemes");
		assert.equal(bookingThemes.includes("rgba(51, 65, 85"), false, "Legacy rgba(51,65,85) glass-border left in bookingThemes");
		const bookingDarkBody = extractRuleBody(bookingThemes, "[data-theme=\"dark\"] .dente-booking-widget");
		assert.match(bookingDarkBody, /--dbw-primary\s*:\s*var\(\s*--primary\s*\)/);
		assert.match(bookingDarkBody, /--dbw-primary-text\s*:\s*var\(\s*--primary-text\s*\)/);
		assert.match(bookingDarkBody, /--dbw-surface\s*:\s*var\(\s*--paper-soft\s*\)/);
		assert.match(bookingDarkBody, /--dbw-border\s*:\s*var\(\s*--line\s*\)/);
		assert.equal(/--glass-panel\s*:\s*var\(\s*--glass-panel\s*\)/.test(bookingDarkBody), false, "Cyclic --glass-panel declaration forbidden");
		assert.equal(/--glass-border\s*:\s*var\(\s*--glass-border\s*\)/.test(bookingDarkBody), false, "Cyclic --glass-border declaration forbidden");

		// Verify BOTH --dbw-primary (solid button fill vs --primary-fg) AND --dbw-primary-text (foreground vs surfaces) >= 4.5:1 across light + 6 dark themes
		const bookingPairs: ReadonlyArray<readonly [string, string]> = [
			["--primary-fg", "--primary"],
			["--primary-text", "--paper"],
			["--primary-text", "--paper-soft"],
			["--primary-text", "--paper-strong"],
			["--primary-text", "--teal-soft"],
		];
		const bookingContrastFailures: string[] = [];
		for (const theme of ALL_CHECKED_THEMES) {
			bookingContrastFailures.push(
				...collectWcagFailures(PARSED_TOKENS, theme, bookingPairs, SURFACE_BACKDROPS),
			);
		}
		assert.deepEqual(
			bookingContrastFailures,
			[],
			`Booking --dbw-primary / --dbw-primary-text WCAG AA failures:\n${bookingContrastFailures.join("\n")}`,
		);

		const regressed = parseTokensCss(`
			:root[data-theme="emerald"] {
				--paper: #064e3b;
				--ok-fg: #34d399;
				--ok-bg: rgba(16, 185, 129, 0.2);
			}
		`);
		const regFails = collectWcagFailures(regressed, "emerald", [["--ok-fg", "--ok-bg"]], ["--paper"]);
		assert.equal(regFails.length, 1, `Expected emerald #34d399 badge regression to fail WCAG AA, got ${regFails}`);

		// Verify dark/emerald/cyber_xray still resolve non-blue surfaces
		for (const theme of ["dark", "night", "oled", "emerald"] as const) {
			const paper = resolveToken(PARSED_TOKENS, "--paper", theme)?.value ?? "";
			const soft = resolveToken(PARSED_TOKENS, "--paper-soft", theme)?.value ?? "";
			assert.equal(/#(?:1e293b|0f172a|334155)/i.test(paper), false, `${theme} --paper must not be blue slate`);
			assert.equal(/#(?:1e293b|0f172a|334155)/i.test(soft), false, `${theme} --paper-soft must not be blue slate`);
		}
		assert.equal(findNonA4SlateHexes(".emr-studio-soap-card { background: #1e293b; }").length, 1);
		assert.equal(findNonA4SlateHexes(".emr-studio-a4-sheet { color: #0f172a; }").length, 0);
	});
});
