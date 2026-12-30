/**
 * batch61DarkSlateTealCluster2.test.tsx
 *
 * Real behavioral & WCAG 2.1 AA verification across all 11 live themes for Batch 61:
 * 1. Verifies all 40 migrated pure-CSS files across analytics (curator + executive), inventory,
 *    security (auditTrail), telephony, authStyles, contrast-fixes, guided-tour, and
 *    cabinetThemeOverrides parse cleanly (balanced braces, zero `#1e293b`/`#0f172a`/`#334155`,
 *    zero legacy `rgba(15,23,42|30,41,59|51,65,85,...)`, zero foreground `color: var(--teal[,)])`
 *    or `color: #0d9488`, zero cyclic `--x: var(--x)`, zero removed `!important` in
 *    `auditTrail.css`, preserved `border-color: var(--teal)`).
 * 2. Executes `resolveTheme()` for all 11 themes to prove `authTheme*.css` covers all 5 light
 *    themes (`:is([data-theme=...], html.light:not([data-theme]))`) and expanded
 *    `:is(..., html.dark, .dark)` covers all 6 dark themes.
 * 3. Extracts actual `(color, background)` token declarations directly from migrated CSS rules
 *    and evaluates WCAG 2.1 AA (>= 4.5:1) via `parseTokensCss` + `collectWcagFailures` +
 *    alpha-compositing over all 5 surface backdrops (`--bg`, `--paper`, `--paper-soft`,
 *    `--paper-strong`, `--elev`) across all 11 themes.
 * 4. Evaluates `cabinetThemeOverrides.css` `cyber_xray` custom variable mappings directly and
 *    proves exact pre-Batch61 regressions fail WCAG AA (`#00f0ff` button fill, `#0d9488` auth
 *    submit fill, `--brand-500`/`--brand-primary` dark foregrounds, and cyclic custom props).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root } from "postcss";
import { resolveTheme } from "../lib/themeClasses.js";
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

const LIGHT_THEMES = ["light", "calm_teal", "contrast", "sakura", "warm_sand"] as const;
const DARK_THEMES = ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const;
const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;

const MIGRATED_40_CSS_FILES = [
	"components/analytics/curatorStyles/curatorFunnel.css",
	"components/analytics/curatorStyles/curatorHeaderAndKpi.css",
	"components/analytics/curatorStyles/curatorModal.css",
	"components/analytics/curatorStyles/curatorPatientCard.css",
	"components/analytics/executiveStyles/execDepartments.css",
	"components/analytics/executiveStyles/execFunnel.css",
	"components/analytics/executiveStyles/execHeader.css",
	"components/analytics/executiveStyles/execKpiCards.css",
	"components/analytics/executiveStyles/execPanelsAndLayout.css",
	"components/analytics/executiveStyles/execTelemetryAndTheme.css",
	"components/analytics/executiveStyles/execToolbar.css",
	"components/analytics/executiveStyles/mobileExecFunnelBadge.css",
	"components/analytics/executiveStyles/mobileExecGroupedSections.css",
	"components/analytics/executiveStyles/mobileExecKpiCards.css",
	"components/analytics/executiveStyles/mobileExecTiles.css",
	"components/inventory/styles/acceptanceFooter.css",
	"components/inventory/styles/acceptanceMeta.css",
	"components/inventory/styles/acceptanceMobile.css",
	"components/inventory/styles/acceptanceModal.css",
	"components/inventory/styles/acceptanceTable.css",
	"components/inventory/styles/inventoryButtons.css",
	"components/inventory/styles/inventoryCategoryBar.css",
	"components/inventory/styles/inventoryModal.css",
	"components/inventory/styles/inventoryTable.css",
	"components/inventory/styles/inventoryToolbar.css",
	"components/security/auditTrail.css",
	"components/telephony/styles/telephonyCapsuleAndDrawer.css",
	"components/telephony/styles/telephonyStudio.css",
	"styles/authStyles/authDemoTourCards.css",
	"styles/authStyles/authFormValidation.css",
	"styles/authStyles/authPinLayout.css",
	"styles/authStyles/authStaffGrid.css",
	"styles/authStyles/authStaffLayout.css",
	"styles/authStyles/authThemeForms.css",
	"styles/authStyles/authThemeHub.css",
	"styles/authStyles/authThemePinPad.css",
	"styles/authStyles/authThemeTour.css",
	"styles/contrast-fixes.css",
	"styles/guided-tour.css",
	"components/portal/patientCabinet/cabinetStyles/cabinetThemeOverrides.css",
] as const;

const BORDER_PRESERVED_FILES = [
	"components/analytics/executiveStyles/execToolbar.css",
	"components/inventory/styles/acceptanceMeta.css",
	"styles/authStyles/authThemeForms.css",
	"styles/authStyles/authThemePinPad.css",
	"styles/authStyles/authThemeTour.css",
] as const;

const LEGACY_SLATE_HEX_RE = /#(?:1e293b|0f172a|334155)\b/gi;
const LEGACY_SLATE_RGBA_RE = /rgba\(\s*(?:15,\s*23,\s*42|30,\s*41,\s*59|51,\s*65,\s*85)\b/gi;
const FORBIDDEN_FG_TEAL_RE = /(?:^|[\s;{])color\s*:\s*var\(\s*--teal(?:\s*[,)])/m;
const FORBIDDEN_FG_0D9488_RE = /(?:^|[\s;{])color\s*:\s*#0d9488\b/im;
const CYCLIC_VAR_RE = /(--[\w-]+)\s*:\s*var\(\s*\1\s*(?:,|\))/;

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

function parseCssRoot(css: string, relPath: string): Root {
	return postcss.parse(css, { from: relPath });
}

function normalizeSelector(selector: string): string {
	return selector.replace(/\s+/g, " ").trim();
}

function ruleToBody(rule: { each: (cb: (node: { type: string; prop?: string; value?: string }) => void) => void }): string {
	const decls: string[] = [];
	rule.each((node) => {
		if (node.type === "decl" && node.prop && node.value !== undefined) {
			decls.push(`${node.prop.trim()}: ${node.value.trim()};`);
		}
	});
	return decls.join(" ");
}

function extractRuleBody(css: string, selector: string): string {
	const root = parseCssRoot(css, "inline.css");
	const target = normalizeSelector(selector);
	let matchedBody: string | null = null;
	root.walkRules((rule) => {
		if (matchedBody !== null) return;
		const members = rule.selector.split(",").map(normalizeSelector);
		if (normalizeSelector(rule.selector) === target || members.includes(target)) {
			matchedBody = ruleToBody(rule);
		}
	});
	assert.ok(matchedBody, `Expected CSS rule body for selector "${selector}"`);
	return matchedBody;
}

function extractAuthLightRuleBody(css: string, suffix: string, relPath: string): string {
	const root = parseCssRoot(css, relPath);
	const normalizedSuffix = normalizeSelector(suffix);
	let matchedSelector: string | null = null;
	let matchedBody: string | null = null;
	root.walkRules((rule) => {
		if (matchedBody !== null) return;
		const sel = normalizeSelector(rule.selector);
		if (sel.startsWith(":is(") && sel.endsWith(`) ${normalizedSuffix}`)) {
			matchedSelector = sel;
			matchedBody = ruleToBody(rule);
		}
	});
	assert.ok(matchedSelector && matchedBody, `Expected :is(...) ${normalizedSuffix} rule in ${relPath}`);
	for (const theme of LIGHT_THEMES) {
		assert.ok(
			matchedSelector.includes(`[data-theme="${theme}"]`),
			`Expected ${relPath} rule for ${normalizedSuffix} to cover [data-theme="${theme}"]`,
		);
	}
	assert.ok(
		matchedSelector.includes("html.light:not([data-theme])"),
		`Expected ${relPath} rule for ${normalizedSuffix} to cover html.light:not([data-theme])`,
	);
	return matchedBody;
}

function extractVar(
	ruleBody: string,
	prop: "color" | "background" | "background-color" | "border-color" | `--${string}`,
): string {
	const escapedProp = prop.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const re = new RegExp(`(?:^|;|\\s)${escapedProp}\\s*:\\s*var\\(\\s*(--[\\w-]+)`, "m");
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

function resolveColor(token: string, theme: (typeof ALL_11_THEMES)[number]): Rgba {
	const resolved = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(resolved, `Missing token ${token} for theme ${theme}`);
	return parseColor(resolved.value);
}

describe("Batch 61: Dark-slate hex sweep & 11-theme --teal-text contrast across 6 clusters", () => {
	it("1. All 40 CSS files are balanced, free of dark-slate/fg-teal/cycles, and preserve border-color: var(--teal)", () => {
		for (const relPath of MIGRATED_40_CSS_FILES) {
			const clean = readCss(relPath);
			assertBalancedBraces(clean, relPath);
			assert.deepEqual(
				clean.match(LEGACY_SLATE_HEX_RE) ?? [],
				[],
				`Legacy dark-slate hex left in ${relPath}`,
			);
			assert.deepEqual(
				clean.match(LEGACY_SLATE_RGBA_RE) ?? [],
				[],
				`Legacy dark-slate rgba() left in ${relPath}`,
			);
			assert.equal(
				FORBIDDEN_FG_TEAL_RE.test(clean),
				false,
				`Foreground color: var(--teal) left in ${relPath}`,
			);
			assert.equal(
				FORBIDDEN_FG_0D9488_RE.test(clean),
				false,
				`Foreground color: #0d9488 left in ${relPath}`,
			);
			assert.equal(
				CYCLIC_VAR_RE.test(clean),
				false,
				`Cyclic custom property (--x: var(--x)) found in ${relPath}`,
			);
		}

		assert.equal(
			readCss("components/security/auditTrail.css").includes("!important"),
			false,
			"auditTrail.css must have zero !important declarations",
		);
		assert.equal(
			readCss("styles/contrast-fixes.css").includes("!important"),
			false,
			"contrast-fixes.css must have zero !important declarations",
		);

		for (const relPath of BORDER_PRESERVED_FILES) {
			assert.equal(
				/border-color\s*:\s*var\(\s*--teal\b/m.test(readCss(relPath)),
				true,
				`Expected border-color: var(--teal) preserved in ${relPath}`,
			);
		}

		// Prove themeClasses.ts maps light/dark CSS hooks accurately across all 11 themes
		for (const theme of LIGHT_THEMES) {
			const resolved = resolveTheme(theme, false);
			assert.equal(resolved.lightClass, true, `${theme} must set html.light for authTheme*.css`);
			assert.equal(resolved.darkClass, false, `${theme} must not set html.dark`);
		}
		for (const theme of DARK_THEMES) {
			const resolved = resolveTheme(theme, true);
			assert.equal(resolved.darkClass, true, `${theme} must set html.dark for expanded dark selectors`);
			assert.equal(resolved.lightClass, false, `${theme} must not set html.light`);
		}
	});

	it("2. Extracted selector token pairs pass WCAG 2.1 AA (>= 4.5:1) across all 11 themes", () => {
		const directPairs: Array<readonly [string, string]> = [
			[
				extractVar(extractRuleBody(readCss("components/analytics/curatorStyles/curatorFunnel.css"), ".curator-funnel-title"), "color"),
				"--paper-strong",
			],
			[
				extractVar(extractRuleBody(readCss("components/analytics/curatorStyles/curatorFunnel.css"), ".curator-stage-conversion"), "color"),
				"--paper",
			],
			[
				extractVar(extractRuleBody(readCss("components/analytics/executiveStyles/execToolbar.css"), ".executive-toolbar-actions .secondary-button:hover:not(:disabled)"), "color"),
				"--paper",
			],
			[
				extractVar(extractRuleBody(readCss("components/analytics/executiveStyles/mobileExecFunnelBadge.css"), ".funnel-step-badge"), "color"),
				extractVar(extractRuleBody(readCss("components/analytics/executiveStyles/mobileExecFunnelBadge.css"), ".funnel-step-badge"), "background"),
			],
			[
				extractVar(extractRuleBody(readCss("components/inventory/styles/acceptanceMobile.css"), ".acceptance-card-overdraft-badge"), "color"),
				extractVar(extractRuleBody(readCss("components/inventory/styles/acceptanceMobile.css"), ".acceptance-card-overdraft-badge"), "background"),
			],
			[
				extractVar(extractRuleBody(readCss("components/inventory/styles/acceptanceMobile.css"), ".acceptance-card-sum"), "color"),
				"--paper-soft",
			],
			[
				extractVar(extractRuleBody(readCss("components/security/auditTrail.css"), ".audit-badge"), "color"),
				extractVar(extractRuleBody(readCss("components/security/auditTrail.css"), ".audit-badge"), "background"),
			],
			[
				extractVar(extractRuleBody(readCss("components/security/auditTrail.css"), ".audit-metric-icon-box"), "color"),
				extractVar(extractRuleBody(readCss("components/security/auditTrail.css"), ".audit-metric-icon-box"), "background"),
			],
			[
				extractVar(extractRuleBody(readCss("components/security/auditTrail.css"), ".audit-btn-primary"), "color"),
				extractVar(extractRuleBody(readCss("components/security/auditTrail.css"), ".audit-btn-primary"), "background"),
			],
			[
				extractVar(extractRuleBody(readCss("styles/guided-tour.css"), ".tour-coach-tooltip"), "color"),
				extractVar(extractRuleBody(readCss("styles/guided-tour.css"), ".tour-coach-tooltip"), "background-color"),
			],
			[
				extractVar(extractRuleBody(readCss("styles/guided-tour.css"), ".tour-coach-tooltip h3"), "color"),
				"--paper",
			],
			[
				extractVar(extractRuleBody(readCss("styles/guided-tour.css"), ".tour-coach-tooltip p"), "color"),
				"--paper",
			],
			[
				extractVar(extractRuleBody(readCss("styles/contrast-fixes.css"), "html.dark:not([data-theme]) .document-manual-override summary"), "color"),
				extractVar(extractRuleBody(readCss("styles/contrast-fixes.css"), "html.dark:not([data-theme]) .document-manual-override"), "background"),
			],
			[
				extractVar(extractRuleBody(readCss("components/inventory/styles/acceptanceFooter.css"), ".acceptance-btn-primary"), "color"),
				extractVar(extractRuleBody(readCss("components/inventory/styles/acceptanceFooter.css"), ".acceptance-btn-primary"), "background"),
			],
			[
				extractVar(extractRuleBody(readCss("components/inventory/styles/inventoryButtons.css"), ".warehouse-btn-success"), "color"),
				extractVar(extractRuleBody(readCss("components/inventory/styles/inventoryButtons.css"), ".warehouse-btn-success"), "background"),
			],
			[
				extractVar(extractRuleBody(readCss("styles/authStyles/authStaffGrid.css"), ".auth-staff-avatar"), "color"),
				extractVar(extractRuleBody(readCss("styles/authStyles/authStaffGrid.css"), ".auth-staff-avatar"), "background"),
			],
		];

		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			failures.push(...collectWcagFailures(PARSED_TOKENS, theme, directPairs, SOLID_BACKDROPS));
		}
		assert.deepEqual(failures, [], `WCAG 2.1 AA failures across 11 themes:\n${failures.join("\n")}`);

		// Alpha-tinted badges (rgba(13, 148, 136, 0.12) over --paper) for executive analytics + auth
		const execHeaderFg = extractVar(extractRuleBody(readCss("components/analytics/executiveStyles/execHeader.css"), ".executive-badge-feature"), "color");
		const mobBadgeFg = extractVar(extractRuleBody(readCss("components/analytics/executiveStyles/mobileExecGroupedSections.css"), ".mobile-exec-badge-funnel"), "color");
		const mobKpiFg = extractVar(extractRuleBody(readCss("components/analytics/executiveStyles/mobileExecKpiCards.css"), ".kpi-card-icon-wrap.icon-teal"), "color");
		const mobTileFg = extractVar(extractRuleBody(readCss("components/analytics/executiveStyles/mobileExecTiles.css"), ".exec-tile-icon.icon-teal"), "color");
		for (const theme of ALL_11_THEMES) {
			const paper = resolveColor("--paper", theme);
			const tintBg = alphaOver([13, 148, 136, 0.12], paper);
			for (const fgTok of [execHeaderFg, mobBadgeFg, mobKpiFg, mobTileFg]) {
				const ratio = contrastRatio(resolveColor(fgTok, theme), tintBg);
				assert.ok(ratio >= 4.5, `${theme}: ${fgTok} on teal-tint badge = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}

		// Light-theme authStyles rules across all 5 light themes (PostCSS AST)
		const authPinCss = readCss("styles/authStyles/authThemePinPad.css");
		const authSubmitRule = extractAuthLightRuleBody(
			authPinCss,
			".auth-submit-btn",
			"styles/authStyles/authThemePinPad.css",
		);
		const authSubmitFg = extractVar(authSubmitRule, "color");
		const authSubmitBg = extractVar(authSubmitRule, "background");
		const authSubmitHoverBg = extractVar(
			extractAuthLightRuleBody(
				authPinCss,
				".auth-submit-btn:hover:not(:disabled)",
				"styles/authStyles/authThemePinPad.css",
			),
			"background",
		);
		const authLogoFg = extractVar(
			extractAuthLightRuleBody(
				authPinCss,
				".auth-logo-box",
				"styles/authStyles/authThemePinPad.css",
			),
			"color",
		);
		const authRoleBadgeFg = extractVar(
			extractAuthLightRuleBody(
				authPinCss,
				".auth-role-badge",
				"styles/authStyles/authThemePinPad.css",
			),
			"color",
		);
		const authTourFooterFg = extractVar(
			extractAuthLightRuleBody(
				readCss("styles/authStyles/authThemeTour.css"),
				".auth-demo-role-card.selected .auth-demo-role-footer",
				"styles/authStyles/authThemeTour.css",
			),
			"color",
		);
		for (const theme of LIGHT_THEMES) {
			const submitRatio = contrastRatio(resolveColor(authSubmitFg, theme), resolveColor(authSubmitBg, theme));
			const hoverRatio = contrastRatio(resolveColor(authSubmitFg, theme), resolveColor(authSubmitHoverBg, theme));
			assert.ok(submitRatio >= 4.5, `${theme}: .auth-submit-btn = ${submitRatio.toFixed(2)}:1 < 4.5:1`);
			assert.ok(hoverRatio >= 4.5, `${theme}: .auth-submit-btn:hover = ${hoverRatio.toFixed(2)}:1 < 4.5:1`);
			const paper = resolveColor("--paper", theme);
			assert.ok(contrastRatio(resolveColor(authLogoFg, theme), alphaOver([13, 148, 136, 0.12], paper)) >= 4.5);
			assert.ok(contrastRatio(resolveColor(authRoleBadgeFg, theme), alphaOver([13, 148, 136, 0.08], paper)) >= 4.5);
			assert.ok(contrastRatio(resolveColor(authTourFooterFg, theme), alphaOver([13, 148, 136, 0.1], paper)) >= 4.5);
		}
	});

	it("3. cabinetThemeOverrides.css cyber_xray resolves semantic tokens cleanly without #1e293b or neon primary", () => {
		const cabCss = readCss("components/portal/patientCabinet/cabinetStyles/cabinetThemeOverrides.css");
		const cyberBody = extractRuleBody(cabCss, '[data-theme="xray"] .pc-sheet-overlay');
		const pcBg = resolveColor(extractVar(cyberBody, "--pc-bg"), "cyber_xray");
		const pcSurface = resolveColor(extractVar(cyberBody, "--pc-surface"), "cyber_xray");
		const pcTextMain = resolveColor(extractVar(cyberBody, "--pc-text-main"), "cyber_xray");
		const pcTextMuted = resolveColor(extractVar(cyberBody, "--pc-text-muted"), "cyber_xray");
		const pcPrimaryTok = extractVar(cyberBody, "--pc-primary");
		const pcPrimary = resolveColor(pcPrimaryTok, "cyber_xray");
		const pcPrimaryHover = resolveColor(extractVar(cyberBody, "--pc-primary-hover"), "cyber_xray");
		const pcAccentText = resolveColor(extractVar(cyberBody, "--pc-accent-text"), "cyber_xray");
		const pcBorderTok = extractVar(cyberBody, "--pc-border");

		assert.equal(pcBorderTok, "--line");
		assert.equal(pcPrimaryTok, "--primary");
		assert.ok(contrastRatio(pcTextMain, pcBg) >= 4.5);
		assert.ok(contrastRatio(pcTextMuted, pcBg) >= 4.5);
		assert.ok(contrastRatio(pcAccentText, pcBg) >= 4.5);
		assert.ok(contrastRatio(pcAccentText, pcSurface) >= 4.5);
		assert.ok(contrastRatio(parseColor("#ffffff"), pcPrimary) >= 4.5, "pc-btn-primary white text must pass AA on cyber_xray");
		assert.ok(contrastRatio(parseColor("#ffffff"), pcPrimaryHover) >= 4.5, "pc-btn-primary:hover white text must pass AA on cyber_xray");
		assert.ok(contrastRatio(resolveColor(extractVar(cyberBody, "--pc-success-fg"), "cyber_xray"), alphaOver(resolveColor(extractVar(cyberBody, "--pc-success-light"), "cyber_xray"), pcSurface)) >= 4.5);
		assert.ok(contrastRatio(resolveColor(extractVar(cyberBody, "--pc-warning-fg"), "cyber_xray"), alphaOver(resolveColor(extractVar(cyberBody, "--pc-warning-light"), "cyber_xray"), pcSurface)) >= 4.5);
		assert.ok(contrastRatio(resolveColor(extractVar(cyberBody, "--pc-danger-fg"), "cyber_xray"), alphaOver(resolveColor(extractVar(cyberBody, "--pc-danger-light"), "cyber_xray"), pcSurface)) >= 4.5);
		assert.ok(contrastRatio(resolveColor(extractVar(cyberBody, "--pc-info"), "cyber_xray"), alphaOver(resolveColor(extractVar(cyberBody, "--pc-info-light"), "cyber_xray"), pcSurface)) >= 4.5);
	});

	it("4. Negative checks catch pre-Batch61 contrast regressions and cyclic custom properties", () => {
		// Pre-Batch61 cyber_xray --pc-primary: #00f0ff with #ffffff button text
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#00f0ff")) < 2.0);
		// Pre-Batch61 auth-submit-btn #0d9488 with #ffffff text
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#0d9488")) < 4.5);
		// Pre-Batch61 .document-manual-override summary --brand-500 (--teal) & .audit-metric-icon-box --brand-primary (--primary) in dark
		assert.equal(collectWcagFailures(PARSED_TOKENS, "dark", [["--brand-500", "--surface-100"]], ["--paper"]).length, 1);
		assert.equal(collectWcagFailures(PARSED_TOKENS, "dark", [["--brand-primary", "--surface"]], ["--paper"]).length, 1);
		// Pre-Batch61 color: var(--teal) in dark/night/oled/sakura
		for (const theme of ["dark", "night", "oled"] as const) {
			assert.equal(collectWcagFailures(PARSED_TOKENS, theme, [["--teal", "--paper"]], ["--paper"]).length, 1);
		}
		assert.equal(collectWcagFailures(PARSED_TOKENS, "sakura", [["--teal", "--paper-soft"]], ["--paper-soft"]).length, 1);
		// Cyclic var detector
		assert.equal(CYCLIC_VAR_RE.test("--glass-panel: var(--glass-panel);"), true);
		assert.equal(CYCLIC_VAR_RE.test("--glass-panel: var(--paper-strong);"), false);
		assert.equal(LEGACY_SLATE_HEX_RE.test("border: 1px solid #1e293b;"), true);
		LEGACY_SLATE_HEX_RE.lastIndex = 0;
		assert.equal(FORBIDDEN_FG_TEAL_RE.test("color: var(--teal);"), true);
		assert.equal(FORBIDDEN_FG_TEAL_RE.test("border-color: var(--teal);"), false);
	});
});
