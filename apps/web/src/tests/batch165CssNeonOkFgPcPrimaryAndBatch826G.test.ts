/**
 * batch165CssNeonOkFgPcPrimaryAndBatch826G.test.ts
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA + Darkroom contrast + safe-area verification for Batch 165:
 * 1. Residual 5 CSS files with `#2dd4bf` (`emrLayoutAndHeader.css`, `rvgLayout.css`,
 *    `rvgToolbar.css`, `cbctTunerStyles.css`, `diagnosticsDarkTheme.css`).
 * 2. Residual 8 CSS files / 12 hits with `var(--ok-fg, #059669|#10b981)`.
 * 3. Remaining 6 `var(--pc-primary) + #fff` rules + `cabinetInterventions.css` dark-text-on-teal bug
 *    + `--pc-primary-fg: var(--primary-fg)` in `cabinetThemeVariables.css`, `cabinetDarkTheme.css`,
 *    and all 11 themes in `cabinetThemeOverrides.css`.
 * 4. `bookingFloatingBottomBar.css` (`>=641px`) & `bookingMobileResponsive.css` (`<=640px`) safe-area
 *    clearance and `pwaModal.css` (`.a2hs-app-badge`, `.a2hs-step-num`, `.a2hs-install-btn`).
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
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

const DARK_DIAG_THEMES = ["dark", "night", "oled", "cyber_xray"] as const;

const NEON_5_CSS_FILES = [
	"components/emr/emrStyles/emrLayoutAndHeader.css",
	"components/radiology/rvgStyles/rvgLayout.css",
	"components/radiology/rvgStyles/rvgToolbar.css",
	"components/radiology/tuner/cbctTunerStyles.css",
	"components/visit/diagnosticsTabStyles/diagnosticsDarkTheme.css",
] as const;

const OK_FG_8_CSS_FILES = [
	"components/analytics/executiveStyles/execKpiCards.css",
	"components/analytics/executiveStyles/mobileExecPaymentBreakdown.css",
	"components/analytics/executiveStyles/mobileExecTiles.css",
	"components/diagnostics/icd10/styles/icd10Results.css",
	"components/leads/styles/focusTableRows.css",
	"components/leads/styles/mobileFeedActions.css",
	"components/patients/safetyBanner/safetyBannerButtonsGeneric.css",
	"components/sanpin/styles/sanpinTables.css",
] as const;

const CABINET_STYLES_DIR = path.join(WEB_SRC, "components/portal/patientCabinet/cabinetStyles");

const NEON_2DD4BF_RE = /#2dd4bf\b/i;
const OK_FG_FALLBACK_RE = /var\(\s*--ok-fg\s*,\s*#(?:059669|10b981)\b/i;
const DARK_SLATE_RGBA_RE = /rgba\(\s*(?:15\s*,\s*23\s*,\s*42|30\s*,\s*41\s*,\s*59|51\s*,\s*65\s*,\s*85)\b/i;
const PC_PRIMARY_FILL_RE = /var\(\s*--pc-primary(?:\s*,|\s*\))/i;
const WHITE_OR_PAPER_STRONG_RE = /^(?:#fff|#ffffff|white|var\(\s*--paper-strong\b.*)$/i;
const LEGACY_0D9488_OR_0284C7_RE = /#(?:0d9488|0284c7)\b/i;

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

function findRule(root: Root, selector: string): Rule | null {
	let found: Rule | null = null;
	const target = selector.replace(/\s+/g, " ").trim();
	root.walkRules((rule) => {
		if (found !== null) return;
		if (rule.selector.replace(/\s+/g, " ").trim() === target) {
			found = rule;
		}
	});
	return found;
}

function findRuleByMember(root: Root, selectorMember: string): Rule | null {
	let found: Rule | null = null;
	const target = selectorMember.replace(/\s+/g, " ").trim();
	root.walkRules((rule) => {
		if (found !== null) return;
		const members = rule.selector
			.replace(/\s+/g, " ")
			.split(",")
			.map((part) => part.trim());
		if (members.includes(target)) {
			found = rule;
		}
	});
	return found;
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
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in theme ${theme}`);
	return parseColor(entry.value);
}

function auditCabinetWhiteOnPrimary(files: readonly { readonly name: string; readonly root: Root }[]): string[] {
	const violations: string[] = [];
	for (const { name, root } of files) {
		root.walkRules((rule) => {
			const decls = getDeclMap(rule);
			const bg = decls.get("background") ?? decls.get("background-color") ?? "";
			const color = decls.get("color") ?? "";
			if (PC_PRIMARY_FILL_RE.test(bg) && WHITE_OR_PAPER_STRONG_RE.test(color)) {
				violations.push(`${name} [${rule.selector.replace(/\s+/g, " ").trim()}] color=${color}`);
			}
		});
	}
	return violations;
}

function collectPatternHits(
	files: readonly { readonly name: string; readonly root: Root }[],
	re: RegExp,
): string[] {
	const hits: string[] = [];
	for (const { name, root } of files) {
		root.walkDecls((decl) => {
			if (re.test(decl.value)) {
				hits.push(`${name}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
			}
		});
	}
	return hits;
}

describe("Batch 165: Residual #2dd4bf, var(--ok-fg) fallbacks, --pc-primary-fg, safe-area & pwaModal", () => {
	it("1. All 5 neon CSS files eliminate #2dd4bf and preserve theme-safe vs darkroom tokens", () => {
		const parsed = NEON_5_CSS_FILES.map((name) => ({ name, root: parseCss(name) }));
		assert.deepEqual(
			collectPatternHits(parsed, NEON_2DD4BF_RE),
			[],
			"Residual #2dd4bf declarations remain",
		);

		const emrRule = findRule(parsed[0].root, ".emr-studio-badge");
		assert.ok(emrRule, "Missing .emr-studio-badge rule");
		assert.equal(getDeclMap(emrRule).get("background"), "var(--teal-soft)");
		assert.equal(getDeclMap(emrRule).get("color"), "var(--teal-text)");
		assert.equal(getDeclMap(emrRule).get("border"), "1px solid var(--teal-ring)");

		const rvgIconRule = findRule(parsed[1].root, ".rvg-sensor-icon-box");
		assert.ok(rvgIconRule, "Missing .rvg-sensor-icon-box rule");
		assert.equal(getDeclMap(rvgIconRule).get("color"), "var(--palette-teal-300)");

		const rvgBeamRule = findRule(parsed[2].root, ".rvg-scanner-beam");
		assert.ok(rvgBeamRule, "Missing .rvg-scanner-beam rule");
		assert.ok((getDeclMap(rvgBeamRule).get("background") ?? "").includes("var(--palette-teal-400)"));
		assert.ok((getDeclMap(rvgBeamRule).get("box-shadow") ?? "").includes("var(--palette-teal-400)"));

		for (const pseudo of [".cbct-slider--teal::-webkit-slider-thumb", ".cbct-slider--teal::-moz-range-thumb"]) {
			const thumb = findRule(parsed[3].root, pseudo);
			assert.ok(thumb, `Missing ${pseudo}`);
			assert.equal(getDeclMap(thumb).get("background"), "var(--palette-teal-400)");
		}

		// diagnosticsDarkTheme.css: zero dark-slate rgba, covers oled & html.dark:not([data-theme]), >=4.5:1
		assert.deepEqual(collectPatternHits([{ name: parsed[4].name, root: parsed[4].root }], DARK_SLATE_RGBA_RE), []);
		const diagSelectors: string[] = [];
		parsed[4].root.walkRules((rule) => {
			const norm = rule.selector.replace(/\s+/g, " ").trim();
			diagSelectors.push(norm);
			assert.equal(norm.includes(".dark ") && !norm.includes("html.dark:not([data-theme])"), false, `Unscoped .dark selector: ${norm}`);
			assert.equal(norm.includes('[data-theme="oled"]'), true, `Missing oled selector: ${norm}`);
			assert.equal(norm.includes('[data-theme="cyber_xray"]'), true, `Missing cyber_xray selector: ${norm}`);
		});
		assert.equal(diagSelectors.length, 7, `Expected 7 rules in diagnosticsDarkTheme.css, got ${diagSelectors.length}`);

		const diagActive = findRuleByMember(parsed[4].root, '[data-theme="oled"] .diag-segmented-item.active');
		const diagBtn = findRuleByMember(parsed[4].root, '[data-theme="oled"] .diag-btn');
		const diagBtnHover = findRuleByMember(parsed[4].root, '[data-theme="oled"] .diag-btn:hover');
		const diagBadge = findRuleByMember(parsed[4].root, '[data-theme="oled"] .diag-badge');
		assert.ok(diagActive && diagBtn && diagBtnHover && diagBadge);
		assert.equal(getDeclMap(diagActive).get("color"), "var(--teal-text)");
		assert.equal(getDeclMap(diagActive).get("background"), "var(--elev)");
		assert.equal(getDeclMap(diagBtnHover).get("border-color"), "var(--teal-text)");
		assert.equal(getDeclMap(diagBtnHover).get("color"), "var(--ink)");
		assert.equal(getDeclMap(diagBadge).get("color"), "var(--teal-text)");
		assert.equal(getDeclMap(diagBadge).get("background"), "var(--paper-strong)");

		// Mathematical WCAG 2.1 AA proof for darkroom RVG icon, EMR badge & diagnostics dark themes
		const rvgBg = alphaOver([13, 148, 136, 0.16], parseColor("#0d1418"));
		assert.ok(contrastRatio(resolveColor("--palette-teal-300", "light"), rvgBg) >= 7.0);
		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[["--teal-text", "--teal-soft"]],
				["--paper", "--paper-soft"],
			);
			assert.deepEqual(fails, [], `EMR badge contrast failed: ${fails.join("; ")}`);
		}
		for (const theme of DARK_DIAG_THEMES) {
			assert.ok(contrastRatio(resolveColor("--teal-text", theme), resolveColor("--elev", theme)) >= 4.5);
			assert.ok(contrastRatio(resolveColor("--teal-text", theme), resolveColor("--paper-strong", theme)) >= 4.5);
			assert.ok(contrastRatio(resolveColor("--ink", theme), resolveColor("--elev", theme)) >= 4.5);
			assert.ok(contrastRatio(resolveColor("--muted", theme), resolveColor("--paper-soft", theme)) >= 4.5);
		}
	});

	it("2. All 8 CSS files (12 declarations) replace var(--ok-fg, #059669|#10b981) with bare var(--ok-fg)", () => {
		const parsed = OK_FG_8_CSS_FILES.map((name) => ({ name, root: parseCss(name) }));
		assert.deepEqual(
			collectPatternHits(parsed, OK_FG_FALLBACK_RE),
			[],
			"Legacy var(--ok-fg, #059669|#10b981) fallback remains",
		);

		const expectedRules: ReadonlyArray<readonly [string, string, string, string]> = [
			[OK_FG_8_CSS_FILES[0], ".executive-pill-success", "color", "var(--ok-fg)"],
			[OK_FG_8_CSS_FILES[1], ".segment-sbp", "background", "var(--ok-fg)"],
			[OK_FG_8_CSS_FILES[1], ".dot-sbp", "background", "var(--ok-fg)"],
			[OK_FG_8_CSS_FILES[2], ".exec-tile-icon.icon-emerald", "color", "var(--ok-fg)"],
			[OK_FG_8_CSS_FILES[2], ".exec-pill-success", "color", "var(--ok-fg)"],
			[OK_FG_8_CSS_FILES[3], ".icd10-severity-badge.low", "color", "var(--ok-fg)"],
			[OK_FG_8_CSS_FILES[3], ".icd10-severity-badge.low", "border", "1px solid var(--ok-fg)"],
			[OK_FG_8_CSS_FILES[4], ".leads-mobile-telemetry-dot", "background", "var(--ok-fg)"],
			[OK_FG_8_CSS_FILES[5], ".leads-mobile-existing-patient", "color", "var(--ok-fg)"],
			[OK_FG_8_CSS_FILES[5], ".leads-mobile-existing-patient", "border", "1px solid var(--ok-fg)"],
			[OK_FG_8_CSS_FILES[6], '[data-theme="dark"] .patient-safety-banner--safe .safety-btn--outline', "color", "var(--ok-fg)"],
			[OK_FG_8_CSS_FILES[7], ".sanpin-progress-fill.normal", "background", "var(--ok-fg)"],
		];
		assert.equal(expectedRules.length, 12);

		for (const [file, sel, prop, expected] of expectedRules) {
			const entry = parsed.find((item) => item.name === file);
			assert.ok(entry);
			const rule = sel.startsWith("[") ? findRuleByMember(entry.root, sel) : findRule(entry.root, sel);
			assert.ok(rule, `Missing selector ${sel} in ${file}`);
			assert.equal(getDeclMap(rule).get(prop), expected, `${file} ${sel} ${prop}`);
		}

		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(PARSED_TOKENS, theme, [["--ok-fg", "--ok-bg"]], ["--paper"]);
			assert.deepEqual(fails, [], `${theme}: --ok-fg on --ok-bg failed: ${fails.join("; ")}`);
		}
	});

	it("3. All cabinetStyles/*.css files drop #fff/--paper-strong on var(--pc-primary) and bind --pc-primary-fg", () => {
		const cssFiles = readdirSync(CABINET_STYLES_DIR)
			.filter((name) => name.endsWith(".css"))
			.sort()
			.map((name) => ({
				name,
				root: postcss.parse(readFileSync(path.join(CABINET_STYLES_DIR, name), "utf8"), { from: name }),
			}));
		assert.ok(cssFiles.length >= 35);
		assert.deepEqual(
			auditCabinetWhiteOnPrimary(cssFiles),
			[],
			"White or --paper-strong text on --pc-primary remains in cabinetStyles",
		);

		const byName = new Map(cssFiles.map((item) => [item.name, item.root]));
		const expectedFgRules: ReadonlyArray<readonly [string, string]> = [
			["cabinetButtons.css", ".pc-btn-primary"],
			["cabinetInvoices.css", ".pc-view-mode-btn.active"],
			["cabinetPlansTaxDeduction.css", ".pc-year-btn.active"],
			["cabinetQuickActions.css", ".pc-quick-action-btn.primary"],
			["cabinetQuickActions.css", ".pc-quick-action-btn.accent:hover"],
			["cabinetStatusHero.css", ".pc-avatar-large"],
			["cabinetInterventions.css", ".pc-chip-btn.active"],
		];
		for (const [file, sel] of expectedFgRules) {
			const root = byName.get(file);
			assert.ok(root, `Missing ${file}`);
			const rule = findRule(root, sel);
			assert.ok(rule, `Missing ${sel} in ${file}`);
			assert.equal(getDeclMap(rule).get("color"), "var(--pc-primary-fg)", `${file} ${sel} color`);
		}

		// Verify --pc-primary-fg is wired in base vars, dark theme, and all 11 theme overrides
		const varsRoot = byName.get("cabinetThemeVariables.css");
		const darkRoot = byName.get("cabinetDarkTheme.css");
		const overridesRoot = byName.get("cabinetThemeOverrides.css");
		assert.ok(varsRoot && darkRoot && overridesRoot, "Missing cabinet theme stylesheet");
		const varsRule = findRuleByMember(varsRoot, ".patient-cabinet-modal");
		const darkRule = findRuleByMember(darkRoot, ':root[data-theme="dark"]');
		assert.ok(varsRule && darkRule, "Missing base/dark cabinet theme rules");
		assert.equal(getDeclMap(varsRule).get("--pc-primary-fg"), "var(--primary-fg)");
		assert.equal(getDeclMap(darkRule).get("--pc-primary-fg"), "var(--primary-fg)");

		for (const theme of ALL_11_THEMES) {
			const modalRule = findRuleByMember(overridesRoot, `[data-theme="${theme}"] .patient-cabinet-modal`);
			const sheetRule = findRuleByMember(overridesRoot, `[data-theme="${theme}"] .pc-sheet-overlay`);
			assert.ok(modalRule && sheetRule, `Missing ${theme} cabinet override rules`);
			assert.equal(getDeclMap(modalRule).get("--pc-primary-fg"), "var(--primary-fg)", `${theme} modal`);
			assert.equal(getDeclMap(sheetRule).get("--pc-primary-fg"), "var(--primary-fg)", `${theme} sheet`);
		}
	});

	it("4. bookingFloatingBottomBar & bookingMobileResponsive keep safe-area clearance; pwaModal uses --primary/--primary-fg", () => {
		const bookingBarRoot = parseCss("components/booking/styles/bookingFloatingBottomBar.css");
		const bookingMobRoot = parseCss("components/booking/styles/bookingMobileResponsive.css");
		let desktopPadding = "";
		bookingBarRoot.walkAtRules("media", (at) => {
			if (at.params.includes("min-width: 641px")) {
				at.walkRules((rule) => {
					if (rule.selector.trim() === ".dbw-floating-bottom-bar") {
						desktopPadding = getDeclMap(rule).get("padding") ?? "";
					}
				});
			}
		});
		assert.equal(desktopPadding, "10px 16px calc(12px + env(safe-area-inset-bottom, 0px)) 16px");
		assert.equal(desktopPadding.includes("max(12px"), false);

		let mobilePadding = "";
		bookingMobRoot.walkAtRules("media", (at) => {
			if (at.params.includes("max-width: 640px")) {
				at.walkRules((rule) => {
					if (rule.selector.trim() === ".dbw-floating-bottom-bar") {
						mobilePadding = getDeclMap(rule).get("padding") ?? "";
					}
				});
			}
		});
		assert.ok(mobilePadding.includes("calc(12px + env(safe-area-inset-bottom"));

		const pwaRoot = parseCss("pwa/pwaModal.css");
		assert.deepEqual(collectPatternHits([{ name: "pwa/pwaModal.css", root: pwaRoot }], LEGACY_0D9488_OR_0284C7_RE), []);
		for (const sel of [".a2hs-app-badge", ".a2hs-step-num", ".a2hs-install-btn"]) {
			const rule = findRule(pwaRoot, sel);
			assert.ok(rule, `Missing ${sel} in pwaModal.css`);
			const decls = getDeclMap(rule);
			assert.equal(decls.get("background"), "var(--primary)", `${sel} background`);
			assert.equal(decls.get("color"), "var(--primary-fg)", `${sel} color`);
		}
		for (const theme of ALL_11_THEMES) {
			assert.ok(contrastRatio(resolveColor("--primary-fg", theme), resolveColor("--primary", theme)) >= 4.5);
		}
	});

	it("5. Synthetic negative guards confirm AST detectors catch every migrated regression class", () => {
		assert.equal(
			collectPatternHits(
				[{ name: "bad.css", root: postcss.parse(".x { color: #2dd4bf; }") }],
				NEON_2DD4BF_RE,
			).length,
			1,
		);
		assert.equal(
			collectPatternHits(
				[{ name: "bad.css", root: postcss.parse(".x { color: var(--ok-fg, #10b981); }") }],
				OK_FG_FALLBACK_RE,
			).length,
			1,
		);
		assert.equal(
			auditCabinetWhiteOnPrimary([
				{ name: "bad.css", root: postcss.parse(".a { background: var(--pc-primary); color: #ffffff; }") },
				{ name: "bad2.css", root: postcss.parse(".b { background: var(--pc-primary); color: var(--paper-strong, #ffffff); }") },
			]).length,
			2,
		);
		assert.equal(
			collectPatternHits(
				[{ name: "bad.css", root: postcss.parse(".a { background: linear-gradient(135deg, #0d9488, #0284c7); }") }],
				LEGACY_0D9488_OR_0284C7_RE,
			).length,
			1,
		);
		// Pre-fix #fff on #0d9488 and #0284c7 failed WCAG AA (<4.5:1), and dark --paper-strong on #0f766e failed hard
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#0d9488")) < 4.5);
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#0284c7")) < 4.5);
		const darkPaperOnPrimary = contrastRatio(
			resolveColor("--paper-strong", "dark"),
			resolveColor("--primary", "dark"),
		);
		assert.ok(
			darkPaperOnPrimary < 3.5,
			`Expected dark --paper-strong on --primary < 3.5:1 (fails AA 4.5:1), got ${darkPaperOnPrimary.toFixed(2)}:1`,
		);
	});
});
