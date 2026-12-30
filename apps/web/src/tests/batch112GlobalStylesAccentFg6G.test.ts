/**
 * batch112GlobalStylesAccentFg6G.test.ts
 *
 * Pure PostCSS AST + 11-theme WCAG 2.1 AA verification across ALL stylesheets
 * in `apps/web/src/styles/**`:
 * 1. Zero foreground declarations (`color`, `fill`, `stroke`, `caret-color`,
 *    `text-decoration-color`) referencing bare `var(--primary)`, `var(--teal)`,
 *    `var(--teal-500)`, `var(--teal-600)`, `var(--teal-dark)`, `var(--primary-strong)`,
 *    or `var(--primary-hover)` (including nested fallbacks like `var(--primary-text, var(--teal))`).
 * 2. Zero non-gradient `background`/`background-color` declarations using bare
 *    `var(--teal)` or `var(--teal-dark)` (prevents unreadable white-on-neon in
 *    `ocean`, `emerald`, and `cyber_xray`).
 * 3. Zero unscoped `html.dark` / `html.dark:not([data-theme="light"])` / `:root.dark`
 *    selectors outside print/preserve-white contexts.
 * 4. Zero `[data-theme="dark"]` rules missing `[data-theme="oled"]` (unless the file
 *    defines a dedicated `[data-theme="oled"]` override for the same selector tail).
 * 5. Zero raw `#0d9488`, `#2dd4bf`, `#1e293b`, `#334155` outside `01-tokens.css`,
 *    `06-print-a4.css`, `@media print`, or `[data-preserve-white]` / A4 sheet selectors.
 * 6. Mathematical WCAG 2.1 AA (>= 4.5:1) proof across all 11 themes (including `oled`)
 *    plus regression proofs that legacy patterns failed AA, and integrity checks on
 *    untouched `06-print-a4.css`, `documentsFilterChips.css`, `documentsNavTabs.css`,
 *    and `index.css`.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type ChildNode, type Root } from "postcss";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STYLES_DIR = path.join(WEB_SRC, "styles");
const SKIP_RULES_FILES = new Set([
	"layers/01-tokens.css",
	"index.css",
	"layers/06-print-a4.css",
]);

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
const DARK_THEMES = ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const;
const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;
type ThemeId = (typeof ALL_11_THEMES)[number];

const FG_PROPS = new Set(["color", "fill", "stroke", "caret-color", "text-decoration-color"]);
const FORBIDDEN_FG_VAR_RE =
	/var\(\s*--(?:primary|teal|teal-500|teal-600|teal-dark|primary-strong|primary-hover)(?:\s*,|\s*\))/;
const FORBIDDEN_BG_TEAL_RE =
	/^var\(\s*--(?:teal|teal-dark|teal-500|teal-600)(?:\s*,[^)]+)?\s*\)$/;
const FORBIDDEN_HEX_RE = /#(?:0d9488|2dd4bf|1e293b|334155)\b/i;

type ParsedSheet = { readonly rel: string; readonly root: Root };

function walkCssFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...walkCssFiles(full));
		else if (entry.name.endsWith(".css")) out.push(full);
	}
	return out.sort();
}

function loadParsedStylesheet(absOrRelPath: string): Root {
	const full = path.isAbsolute(absOrRelPath) ? absOrRelPath : path.join(STYLES_DIR, absOrRelPath);
	return postcss.parse(readFileSync(full, "utf8"), { from: absOrRelPath });
}

const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(STYLES_DIR, "layers/01-tokens.css"), "utf8"),
);
const ALL_STYLESHEETS: readonly ParsedSheet[] = walkCssFiles(STYLES_DIR).map((abs) => ({
	rel: path.relative(STYLES_DIR, abs).replace(/\\/g, "/"),
	root: loadParsedStylesheet(abs),
}));
const PRINT_A4_AST = loadParsedStylesheet("layers/06-print-a4.css");
const INDEX_CSS_AST = loadParsedStylesheet("index.css");
const FILTER_CHIPS_AST = loadParsedStylesheet("documentStyles/documentsFilterChips.css");
const NAV_TABS_AST = loadParsedStylesheet("documentStyles/documentsNavTabs.css");
const AUTH_THEME_FORMS_AST = loadParsedStylesheet("authStyles/authThemeForms.css");
const AUTH_THEME_HUB_AST = loadParsedStylesheet("authStyles/authThemeHub.css");
const AUTH_THEME_PIN_AST = loadParsedStylesheet("authStyles/authThemePinPad.css");
const AUTH_THEME_TOUR_AST = loadParsedStylesheet("authStyles/authThemeTour.css");
const AUTH_PIN_GRID_AST = loadParsedStylesheet("authStyles/authPinGrid.css");
const AUTH_FORM_VAL_AST = loadParsedStylesheet("authStyles/authFormValidation.css");
const AUTH_STAFF_GRID_AST = loadParsedStylesheet("authStyles/authStaffGrid.css");
const AUTH_STAFF_LAYOUT_AST = loadParsedStylesheet("authStyles/authStaffLayout.css");
const LIGHT_THEMES = ["light", "calm_teal", "sakura", "warm_sand", "contrast"] as const;

function getAtRuleCtx(node: ChildNode): string {
	const parts: string[] = [];
	let cur = node.parent;
	while (cur) {
		if (cur.type === "atrule") {
			parts.unshift(`@${cur.name} ${cur.params}`.trim());
		}
		cur = cur.parent;
	}
	return parts.join(" | ");
}

function isPrintOrPreserveWhite(ctx: string, selector: string): boolean {
	return (
		/@media\s+print/i.test(ctx) ||
		/data-preserve-white/.test(selector) ||
		/print-a4|a4-sheet|print-page/i.test(selector)
	);
}

function splitTopLevelCommas(str: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let cur = "";
	for (let i = 0; i < str.length; i += 1) {
		const ch = str[i];
		if (ch === "(" || ch === "[") depth += 1;
		else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
		if (ch === "," && depth === 0) {
			parts.push(cur);
			cur = "";
		} else {
			cur += ch;
		}
	}
	if (cur.length > 0 || parts.length === 0) parts.push(cur);
	return parts;
}

function collectOledRuleTails(root: Root): Set<string> {
	const tails = new Set<string>();
	root.walkRules((rule) => {
		const sel = rule.selector.replace(/\s+/g, " ").trim();
		for (const part of splitTopLevelCommas(sel)) {
			const match = /^(?::root)?\[data-theme\s*=\s*["']?oled["']?\]([\s\S]*)$/.exec(part.trim());
			if (match) tails.add(match[1] ?? "");
		}
	});
	return tails;
}

export type StylesAuditReport = {
	readonly fgBareAccent: string[];
	readonly bgBareTeal: string[];
	readonly unscopedHtmlDark: string[];
	readonly darkMissingOled: string[];
	readonly rawHexOutsidePrint: string[];
};

export function auditParsedStylesheet(root: Root, label: string): StylesAuditReport {
	const fgBareAccent: string[] = [];
	const bgBareTeal: string[] = [];
	const unscopedHtmlDark: string[] = [];
	const darkMissingOled: string[] = [];
	const rawHexOutsidePrint: string[] = [];
	const oledTails = collectOledRuleTails(root);

	root.walkDecls((decl) => {
		const prop = decl.prop.trim().toLowerCase();
		const value = decl.value.trim();
		const line = decl.source?.start?.line ?? 0;
		const selector =
			decl.parent && "selector" in decl.parent ? decl.parent.selector.replace(/\s+/g, " ").trim() : "<root>";
		const ctx = getAtRuleCtx(decl);
		if (isPrintOrPreserveWhite(ctx, selector)) return;

		if (FG_PROPS.has(prop) && FORBIDDEN_FG_VAR_RE.test(value)) {
			fgBareAccent.push(`${label}:${line} [${selector}] ${prop}: ${value}`);
		}
		if ((prop === "background" || prop === "background-color") && FORBIDDEN_BG_TEAL_RE.test(value)) {
			bgBareTeal.push(`${label}:${line} [${selector}] ${prop}: ${value}`);
		}
		if (FORBIDDEN_HEX_RE.test(value)) {
			rawHexOutsidePrint.push(`${label}:${line} [${selector}] ${prop}: ${value}`);
		}
	});

	root.walkRules((rule) => {
		const selector = rule.selector.replace(/\s+/g, " ").trim();
		const line = rule.source?.start?.line ?? 0;
		const ctx = getAtRuleCtx(rule);
		if (isPrintOrPreserveWhite(ctx, selector)) return;

		if (
			/\bhtml\.dark(?!:not\(\s*\[data-theme\s*\])/.test(selector) ||
			/:root\.dark(?!:not\(\s*\[data-theme\s*\])/.test(selector)
		) {
			unscopedHtmlDark.push(`${label}:${line} ${selector}`);
		}

		const hasPositiveDark = splitTopLevelCommas(selector).some((part) => {
			const trimmed = part.trim();
			if (/:not\([^)]*data-theme\s*=\s*["']?dark["']?[^)]*\)/.test(trimmed)) return false;
			if (/^:is\(/.test(trimmed)) {
				return /\[data-theme\s*=\s*["']?dark["']?\]/.test(trimmed);
			}
			return /\[data-theme\s*=\s*["']?dark["']?\]/.test(trimmed);
		});
		if (!hasPositiveDark) return;
		if (/\[data-theme\s*=\s*["']?oled["']?\]/.test(selector)) return;

		const darkMatch = /^(?::root)?\[data-theme\s*=\s*["']?dark["']?\]([\s\S]*)$/.exec(selector);
		if (darkMatch && oledTails.has(darkMatch[1] ?? "")) return;
		darkMissingOled.push(`${label}:${line} ${selector}`);
	});

	return {
		fgBareAccent,
		bgBareTeal,
		unscopedHtmlDark,
		darkMissingOled,
		rawHexOutsidePrint,
	};
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveColor(token: string, theme: ThemeId): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing CSS token ${token} in theme ${theme}`);
	return parseColor(entry.value);
}

describe("Batch112: Global styles/** PostCSS AST hygiene & 11-theme WCAG 2.1 AA", () => {
	it("1. Covers full apps/web/src/styles/** tree (467+ CSS files) with zero parse errors", () => {
		assert.ok(
			ALL_STYLESHEETS.length >= 460,
			`Expected full styles tree (>=460 CSS files), got ${ALL_STYLESHEETS.length}`,
		);
		const inspected = ALL_STYLESHEETS.filter((s) => !SKIP_RULES_FILES.has(s.rel));
		assert.ok(inspected.length >= 455, `Expected >=455 inspected stylesheets, got ${inspected.length}`);
	});

	it("2. Zero bare foreground accent vars, zero solid background: var(--teal), zero unscoped html.dark, zero missing oled, zero raw hex", () => {
		const fgViolations: string[] = [];
		const bgViolations: string[] = [];
		const htmlDarkViolations: string[] = [];
		const oledViolations: string[] = [];
		const hexViolations: string[] = [];

		for (const sheet of ALL_STYLESHEETS) {
			if (SKIP_RULES_FILES.has(sheet.rel)) continue;
			const report = auditParsedStylesheet(sheet.root, sheet.rel);
			fgViolations.push(...report.fgBareAccent);
			bgViolations.push(...report.bgBareTeal);
			htmlDarkViolations.push(...report.unscopedHtmlDark);
			oledViolations.push(...report.darkMissingOled);
			hexViolations.push(...report.rawHexOutsidePrint);
		}

		assert.deepEqual(fgViolations, [], `Bare foreground accent vars:\n${fgViolations.join("\n")}`);
		assert.deepEqual(bgViolations, [], `Bare solid background var(--teal):\n${bgViolations.join("\n")}`);
		assert.deepEqual(htmlDarkViolations, [], `Unscoped html.dark/:root.dark:\n${htmlDarkViolations.join("\n")}`);
		assert.deepEqual(oledViolations, [], `Rules with [data-theme="dark"] missing oled:\n${oledViolations.join("\n")}`);
		assert.deepEqual(hexViolations, [], `Forbidden raw hex outside print:\n${hexViolations.join("\n")}`);
	});

	it("3. All 11 themes (+ oled) satisfy WCAG 2.1 AA >=4.5:1 and prove legacy patterns fail", () => {
		const fgTokens = ["--primary-text", "--teal-text", "--teal-ink", "--teal-light"] as const;
		const tintBackdrops = ["--teal-soft", "--teal-surface"] as const;
		const white = parseColor("#ffffff");

		for (const theme of ALL_11_THEMES) {
			for (const fgTok of fgTokens) {
				const fg = resolveColor(fgTok, theme);
				for (const bgTok of SOLID_BACKDROPS) {
					const ratio = contrastRatio(fg, resolveColor(bgTok, theme));
					assert.ok(
						ratio >= 4.5,
						`${theme}: ${fgTok} on ${bgTok} = ${ratio.toFixed(2)}:1 < 4.5:1`,
					);
				}
				const paper = resolveColor("--paper", theme);
				for (const tintTok of tintBackdrops) {
					const rawTint = resolveColor(tintTok, theme);
					const bg = rawTint[3] < 1 ? alphaOver(rawTint, paper) : rawTint;
					const ratio = contrastRatio(fg, bg);
					assert.ok(
						ratio >= 4.5,
						`${theme}: ${fgTok} on ${tintTok} = ${ratio.toFixed(2)}:1 < 4.5:1`,
					);
				}
			}

			const primaryFg = resolveColor("--primary-fg", theme);
			for (const btnBgTok of ["--primary", "--primary-hover", "--primary-strong"] as const) {
				const ratio = contrastRatio(primaryFg, resolveColor(btnBgTok, theme));
				assert.ok(
					ratio >= 4.5,
					`${theme}: --primary-fg on ${btnBgTok} = ${ratio.toFixed(2)}:1 < 4.5:1`,
				);
			}
		}

		// Regression proof: legacy white on --teal fails in neon dark themes
		for (const theme of ["ocean", "emerald", "cyber_xray"] as const) {
			const ratio = contrastRatio(white, resolveColor("--teal", theme));
			assert.ok(
				ratio < 4.5,
				`Expected white on --teal in ${theme} to fail AA (got ${ratio.toFixed(2)}:1)`,
			);
		}
		// Regression proof: legacy var(--teal) foreground fails on --paper in dark/night/oled
		for (const theme of DARK_THEMES.filter((t) => t === "dark" || t === "night" || t === "oled")) {
			const ratio = contrastRatio(resolveColor("--teal", theme), resolveColor("--paper", theme));
			assert.ok(
				ratio < 4.5,
				`Expected bare --teal text on --paper in ${theme} to fail AA (got ${ratio.toFixed(2)}:1)`,
			);
		}
	});

	it("4. Preserves 06-print-a4.css, index.css 6-layer DAG, documentsFilterChips.css, and documentsNavTabs.css", () => {
		let hasMediaPrint = false;
		let hasWhitePaper = false;
		PRINT_A4_AST.walkAtRules("media", (at) => {
			if (/\bprint\b/i.test(at.params)) hasMediaPrint = true;
		});
		PRINT_A4_AST.walkDecls((decl) => {
			if (
				(decl.prop === "background" || decl.prop === "background-color") &&
				/#fff(?:fff)?\b|white/i.test(decl.value)
			) {
				hasWhitePaper = true;
			}
		});
		assert.equal(hasMediaPrint, true, "06-print-a4.css must retain @media print");
		assert.equal(hasWhitePaper, true, "06-print-a4.css must retain white paper surface");

		let layerOrder = "";
		INDEX_CSS_AST.walkAtRules("layer", (at) => {
			if (!at.nodes && at.params.includes("tokens")) layerOrder = at.params.trim();
		});
		assert.equal(layerOrder, "tokens, base, legacy, components, utilities, overrides");

		const chipsReport = auditParsedStylesheet(FILTER_CHIPS_AST, "documentsFilterChips.css");
		const tabsReport = auditParsedStylesheet(NAV_TABS_AST, "documentsNavTabs.css");
		assert.deepEqual(chipsReport.fgBareAccent, []);
		assert.deepEqual(chipsReport.bgBareTeal, []);
		assert.deepEqual(tabsReport.fgBareAccent, []);
		assert.deepEqual(tabsReport.darkMissingOled, []);
	});

	it("5. auditParsedStylesheet catches injected violations in every rule class (negative SUT proof)", () => {
		const mutatedFg = postcss.parse(".x { color: var(--teal); fill: var(--primary-text, var(--teal)); }");
		assert.equal(auditParsedStylesheet(mutatedFg, "m.css").fgBareAccent.length, 2);

		const mutatedBg = postcss.parse(".x { background: var(--teal); background-color: var(--teal-dark); }");
		assert.equal(auditParsedStylesheet(mutatedBg, "m.css").bgBareTeal.length, 2);

		const mutatedDark = postcss.parse('html.dark:not([data-theme="light"]) .x { color: var(--ink); }');
		assert.equal(auditParsedStylesheet(mutatedDark, "m.css").unscopedHtmlDark.length, 1);

		const mutatedOled = postcss.parse('[data-theme="dark"] .x { color: var(--ink); }');
		assert.equal(auditParsedStylesheet(mutatedOled, "m.css").darkMissingOled.length, 1);

		const mutatedHex = postcss.parse(".x { background: #1e293b; border-color: #334155; color: #2dd4bf; }");
		assert.equal(auditParsedStylesheet(mutatedHex, "m.css").rawHexOutsidePrint.length, 3);

		const validPrint = postcss.parse("@media print { .a4 { background: #1e293b; color: var(--teal); } }");
		const printReport = auditParsedStylesheet(validPrint, "p.css");
		assert.equal(printReport.rawHexOutsidePrint.length, 0);
		assert.equal(printReport.fgBareAccent.length, 0);
	});

	it("6. authStyles cover all 5 light themes with semantic tokens (zero white-on-light PIN pad bug)", () => {
		for (const [label, ast] of [
			["authThemeForms.css", AUTH_THEME_FORMS_AST],
			["authThemeHub.css", AUTH_THEME_HUB_AST],
			["authThemePinPad.css", AUTH_THEME_PIN_AST],
			["authThemeTour.css", AUTH_THEME_TOUR_AST],
		] as const) {
			ast.walkRules((rule) => {
				const sel = rule.selector.replace(/\s+/g, " ").trim();
				if (!sel.includes('[data-theme="light"]')) return;
				for (const lt of LIGHT_THEMES) {
					assert.equal(
						sel.includes(`[data-theme="${lt}"]`),
						true,
						`${label}:${rule.source?.start?.line ?? 0} missing [data-theme="${lt}"]: ${sel}`,
					);
				}
			});
			ast.walkDecls((decl) => {
				assert.equal(
					/#(?:[0-9a-f]{3,8})\b/i.test(decl.value),
					false,
					`${label}:${decl.source?.start?.line ?? 0} raw hex ${decl.prop}: ${decl.value}`,
				);
			});
		}

		let pinBtnBaseColor = "";
		let pinBtnBaseBg = "";
		AUTH_PIN_GRID_AST.walkRules((rule) => {
			if (rule.selector.trim() !== ".auth-pin-btn") return;
			rule.walkDecls((decl) => {
				if (decl.prop === "color") pinBtnBaseColor = decl.value.trim();
				if (decl.prop === "background") pinBtnBaseBg = decl.value.trim();
			});
		});
		assert.equal(pinBtnBaseColor, "var(--ink)");
		assert.equal(pinBtnBaseBg, "var(--paper)");

		for (const [label, ast] of [
			["authFormValidation.css", AUTH_FORM_VAL_AST],
			["authStaffGrid.css", AUTH_STAFF_GRID_AST],
			["authStaffLayout.css", AUTH_STAFF_LAYOUT_AST],
			["authPinGrid.css", AUTH_PIN_GRID_AST],
		] as const) {
			ast.walkDecls((decl) => {
				assert.equal(
					/#(?:0d9488|14b8a6|e11d48|f87171|6b7280|9ca3af|fff(?:fff)?)\b/i.test(decl.value),
					false,
					`${label}:${decl.source?.start?.line ?? 0} raw hex ${decl.prop}: ${decl.value}`,
				);
			});
		}
	});
});
