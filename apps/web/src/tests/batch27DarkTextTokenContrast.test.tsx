/**
 * batch27DarkTextTokenContrast.test.tsx
 *
 * Real behavioral & WCAG 2.1 AA verification for Batch 27:
 * 1. Verifies every migrated CSS file parses cleanly (balanced braces, no legacy `#1e293b`
 *    dark fallbacks where eliminated, zero `color: var(--primary)` / `color: var(--teal-dark)`).
 * 2. Evaluates actual declared `(color, background)` token pairs of `.sanpin-badge-gov`,
 *    `.sanpin-badge-quality`, `.sanpin-badge-success`, `.sanpin-badge-info`, `.datamatrix-indicator`,
 *    `.material-boms-header-icon`, `.pricelist-*`, `.dente-subkind-chip.is-active`, `.nav-item.active`,
 *    `.recall-action-btn--*`, etc. across light + all 6 dark themes (`dark`, `night`, `oled`, `ocean`,
 *    `emerald`, `cyber_xray`) via `parseTokensCss` + `collectWcagFailures` (>= 4.5:1).
 * 3. Proves the evaluator catches the exact pre-Batch27 regressions (`#059669` on `rgba(16,185,129,0.12)`
 *    over `#fff` = 3.37:1, `#34d399` over `#064e3b` = 3.76:1, `#0f766e` on `#022c22` = 2.94:1).
 * 4. Verifies `ROLE_ONBOARDING_TRACKS.owner` (`owner_rbac_roles`) no longer hardcodes "12 ролей".
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Rule } from "postcss";
import { ROLE_ONBOARDING_TRACKS } from "../components/onboarding/roleOnboardingCatalog.js";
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

const SURFACE_BACKDROPS = ["--bg", "--paper", "--paper-strong", "--elev"] as const;

const MIGRATED_CSS_FILES = [
	"styles/modules/sanpin.css",
	"styles/modules/sanpinStyles/sanpinBase.css",
	"styles/modules/sanpinStyles/sanpinButtons.css",
	"styles/modules/sanpinStyles/sanpinControls.css",
	"styles/hardwareStyles/hardwareBarcodeScanner.css",
	"components/sanpin/sanpin.css",
	"components/catalog/mappingDiff/priceMappingDiff.css",
	"components/catalog/pricelistStudio.css",
	"components/documents/documentsStudio.css",
	"components/egisz/remdStyles/egiszShellAndLayout.css",
	"components/communications/styles/mobileMessenger/mobileMessengerChatMessages.css",
	"components/communications/styles/mobileMessenger/mobileMessengerChatView.css",
	"components/communications/styles/mobileMessenger/mobileMessengerRoot.css",
	"components/communications/styles/staffMessenger/staffMessengerContainer.css",
	"components/copilot/CopilotVoiceStenographer.css",
	"components/copilot/styles/copilotStudio.css",
	"components/diagnostics/diagnosticDrawer/styles/diagnosticHeaderTabs.css",
	"styles/modules/components/segmented-controls.css",
	"styles/modules/dente/sidebar.css",
	"styles/modules/settings.css",
	"components/inventory/styles/materialBomsHeader.css",
	"components/leads/styles/leadsToolbar.css",
	"components/leads/styles/mobileFeedCards.css",
	"components/leads/styles/mobileFeedHeader.css",
	"components/loyalty/loyaltyStudio.css",
	"components/recalls/styles/recallBadgesAndActions.css",
	"components/recalls/styles/recallCards.css",
	"components/recalls/styles/recallModals.css",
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

function extractVarFromDecl(ruleBody: string, prop: "color" | "background" | "background-color"): string {
	const re = new RegExp(`(?:^|;|\\s)${prop}\\s*:\\s*var\\(\\s*(--[\\w-]+)`, "m");
	const match = re.exec(ruleBody);
	assert.ok(match?.[1], `Expected "${prop}: var(--...)" inside rule:\n${ruleBody}`);
	return match[1];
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

describe("Batch 27: Dark text token contrast, SanPiN/scanner badges & role onboarding copy", () => {
	it("1. Migrated sanpin, scanner, catalog, comms, recalls & core selectors satisfy WCAG 2.1 AA (>= 4.5:1) in light + 6 dark themes", () => {
		const sanpinCss = readCss("styles/modules/sanpin.css");
		const sanpinBaseCss = readCss("styles/modules/sanpinStyles/sanpinBase.css");
		const scannerCss = readCss("styles/hardwareStyles/hardwareBarcodeScanner.css");
		const sanpinCompCss = readCss("components/sanpin/sanpin.css");
		const diffCss = readCss("components/catalog/mappingDiff/priceMappingDiff.css");
		const pricelistCss = readCss("components/catalog/pricelistStudio.css");
		const docsCss = readCss("components/documents/documentsStudio.css");
		const bomsCss = readCss("components/inventory/styles/materialBomsHeader.css");
		const recallsCss = readCss("components/recalls/styles/recallBadgesAndActions.css");
		const sidebarCss = readCss("styles/modules/dente/sidebar.css");
		const segCss = readCss("styles/modules/components/segmented-controls.css");

		const extractedPairs: ReadonlyArray<readonly [string, string, string]> = [
			[
				".sanpin-badge-gov (modules/sanpin.css)",
				extractVarFromDecl(extractRuleBody(sanpinCss, ".sanpin-badge-gov"), "color"),
				extractVarFromDecl(extractRuleBody(sanpinCss, ".sanpin-badge-gov"), "background"),
			],
			[
				".sanpin-badge-gov (sanpinBase.css)",
				extractVarFromDecl(extractRuleBody(sanpinBaseCss, ".sanpin-badge-gov"), "color"),
				extractVarFromDecl(extractRuleBody(sanpinBaseCss, ".sanpin-badge-gov"), "background"),
			],
			[
				".sanpin-badge-quality (modules/sanpin.css)",
				extractVarFromDecl(extractRuleBody(sanpinCss, ".sanpin-badge-quality"), "color"),
				extractVarFromDecl(extractRuleBody(sanpinCss, ".sanpin-badge-quality"), "background"),
			],
			[
				".sanpin-badge-quality (sanpinBase.css)",
				extractVarFromDecl(extractRuleBody(sanpinBaseCss, ".sanpin-badge-quality"), "color"),
				extractVarFromDecl(extractRuleBody(sanpinBaseCss, ".sanpin-badge-quality"), "background"),
			],
			[
				".datamatrix-indicator (hardwareBarcodeScanner.css)",
				extractVarFromDecl(extractRuleBody(scannerCss, ".datamatrix-indicator"), "color"),
				extractVarFromDecl(extractRuleBody(scannerCss, ".datamatrix-indicator"), "background"),
			],
			[
				".sanpin-badge-success (components/sanpin/sanpin.css)",
				extractVarFromDecl(extractRuleBody(sanpinCompCss, ".sanpin-badge-success"), "color"),
				extractVarFromDecl(extractRuleBody(sanpinCompCss, ".sanpin-badge-success"), "background-color"),
			],
			[
				".sanpin-badge-info (components/sanpin/sanpin.css)",
				extractVarFromDecl(extractRuleBody(sanpinCompCss, ".sanpin-badge-info"), "color"),
				extractVarFromDecl(extractRuleBody(sanpinCompCss, ".sanpin-badge-info"), "background-color"),
			],
			[
				".pricelist-diff-statutory-code",
				extractVarFromDecl(extractRuleBody(diffCss, ".pricelist-diff-statutory-code"), "color"),
				extractVarFromDecl(extractRuleBody(diffCss, ".pricelist-diff-statutory-code"), "background"),
			],
			[
				".pricelist-header-icon-box",
				extractVarFromDecl(extractRuleBody(pricelistCss, ".pricelist-header-icon-box"), "color"),
				extractVarFromDecl(extractRuleBody(pricelistCss, ".pricelist-header-icon-box"), "background"),
			],
			[
				".pricelist-category-active",
				extractVarFromDecl(
					extractRuleBody(pricelistCss, ".pricelist-studio-modal .pricelist-category-active"),
					"color",
				),
				extractVarFromDecl(
					extractRuleBody(pricelistCss, ".pricelist-studio-modal .pricelist-category-active"),
					"background-color",
				),
			],
			[
				".dente-subkind-chip.is-active",
				extractVarFromDecl(extractRuleBody(docsCss, ".dente-subkind-chip.is-active"), "color"),
				extractVarFromDecl(extractRuleBody(docsCss, ".dente-subkind-chip.is-active"), "background"),
			],
			[
				".material-boms-header-icon",
				extractVarFromDecl(extractRuleBody(bomsCss, ".material-boms-header-icon"), "color"),
				extractVarFromDecl(extractRuleBody(bomsCss, ".material-boms-header-icon"), "background"),
			],
			[
				".recall-action-btn--whatsapp",
				extractVarFromDecl(extractRuleBody(recallsCss, ".recall-action-btn--whatsapp"), "color"),
				extractVarFromDecl(extractRuleBody(recallsCss, ".recall-action-btn--whatsapp"), "background"),
			],
			[
				".recall-action-btn--telegram",
				extractVarFromDecl(extractRuleBody(recallsCss, ".recall-action-btn--telegram"), "color"),
				extractVarFromDecl(extractRuleBody(recallsCss, ".recall-action-btn--telegram"), "background"),
			],
			[
				".recall-action-btn--book",
				extractVarFromDecl(extractRuleBody(recallsCss, ".recall-action-btn--book"), "color"),
				extractVarFromDecl(extractRuleBody(recallsCss, ".recall-action-btn--book"), "background"),
			],
			[
				".nav-item.active",
				extractVarFromDecl(extractRuleBody(sidebarCss, ".nav-item.active"), "color"),
				extractVarFromDecl(extractRuleBody(sidebarCss, ".nav-item.active"), "background"),
			],
			[
				".dente-segmented-item.active",
				extractVarFromDecl(extractRuleBody(segCss, ".dente-segmented-item[data-active=\"true\"]"), "color"),
				extractVarFromDecl(extractRuleBody(segCss, ".dente-segmented-item[data-active=\"true\"]"), "background"),
			],
		];

		// Also check primary/teal-text directly on solid surfaces and CTA button white text
		const tokenPairs = extractedPairs.map(([, fg, bg]) => [fg, bg] as const);
		tokenPairs.push(
			["--primary-text", "--paper"],
			["--primary-text", "--paper-soft"],
			["--primary-text", "--paper-strong"],
			["--teal-text", "--paper"],
			["--teal-text", "--paper-soft"],
			["--teal-text", "--paper-strong"],
			["--primary-fg", "--primary"],
			["--primary-fg", "--primary-hover"],
		);

		const allFailures: string[] = [];
		for (const theme of ALL_CHECKED_THEMES) {
			const fails = collectWcagFailures(PARSED_TOKENS, theme, tokenPairs, SURFACE_BACKDROPS);
			allFailures.push(...fails);
		}
		assert.deepEqual(
			allFailures,
			[],
			`WCAG 2.1 AA failures across light + 6 dark themes:\n${allFailures.join("\n")}`,
		);
	});

	it("2. WCAG evaluator catches exact pre-Batch27 regressions (#059669 light, #34d399 emerald, --primary text dark)", () => {
		const lightBg = [
			0.12 * 16 + 0.88 * 255,
			0.12 * 185 + 0.88 * 255,
			0.12 * 129 + 0.88 * 255,
			1,
		] as const;
		const oldLightBadgeRatio = contrastRatio(parseColor("#059669"), lightBg);
		assert.ok(oldLightBadgeRatio < 4.5, `Expected old light badge <4.5:1, got ${oldLightBadgeRatio.toFixed(2)}:1`);

		const oldEmeraldBadgeBg = [
			0.2 * 16 + 0.8 * 6,
			0.2 * 185 + 0.8 * 78,
			0.2 * 129 + 0.8 * 59,
			1,
		] as const;
		const oldEmeraldBadgeRatio = contrastRatio(parseColor("#34d399"), oldEmeraldBadgeBg);
		assert.ok(
			oldEmeraldBadgeRatio < 4.5,
			`Expected old emerald #34d399 on rgba(16,185,129,0.2) over #064e3b <4.5:1, got ${oldEmeraldBadgeRatio.toFixed(2)}:1`,
		);

		const oldScannerBadgeBg = [
			0.18 * 16 + 0.82 * 6,
			0.18 * 185 + 0.82 * 78,
			0.18 * 129 + 0.82 * 59,
			1,
		] as const;
		const oldScannerBadgeRatio = contrastRatio(parseColor("#34d399"), oldScannerBadgeBg);
		assert.ok(
			oldScannerBadgeRatio < 4.5,
			`Expected old scanner #34d399 on rgba(16,185,129,0.18) over #064e3b <4.5:1, got ${oldScannerBadgeRatio.toFixed(2)}:1`,
		);

		const regressedPrimaryText = parseTokensCss(`
			:root[data-theme="dark"] {
				--paper: #111918;
				--paper-strong: #15211f;
				--primary: #0f766e;
				--teal-dark: #115e59;
			}
		`);
		const failures = collectWcagFailures(
			regressedPrimaryText,
			"dark",
			[
				["--primary", "--paper"],
				["--teal-dark", "--paper-strong"],
			],
			["--paper"],
		);
		assert.equal(failures.length, 2, `Expected both --primary and --teal-dark text failures, got ${failures}`);

		// Verify live token resolver still distinguishes button bg (--primary) vs readable text (--primary-text)
		assert.equal(resolveToken(PARSED_TOKENS, "--primary", "dark")?.value, "#0f766e");
		assert.equal(resolveToken(PARSED_TOKENS, "--primary-text", "dark")?.value, "#2dd4bf");
		assert.equal(resolveToken(PARSED_TOKENS, "--teal-text", "emerald")?.value, "#a7f3d0");
	});

	it("3. All 28 migrated CSS files have balanced braces, zero legacy text/fallback regressions, and valid resolved token contrast", () => {
		for (const relPath of MIGRATED_CSS_FILES) {
			const clean = readCss(relPath);
			assertBalancedBraces(clean, relPath);
			assert.equal(
				/(?<![-\w])color\s*:\s*var\(\s*--primary\s*[,)]/.test(clean),
				false,
				`Unexpected color: var(--primary) left in ${relPath}`,
			);
			assert.equal(
				/(?<![-\w])color\s*:\s*var\(\s*--teal-dark\b/.test(clean),
				false,
				`Unexpected color: var(--teal-dark) left in ${relPath}`,
			);
			assert.equal(
				/#1e293b\b/i.test(clean),
				false,
				`Unexpected legacy #1e293b left in ${relPath}`,
			);
			assert.equal(
				/color\s*:\s*var\(\s*--primary-strong\b/.test(clean),
				false,
				`Unexpected color: var(--primary-strong) left in ${relPath}`,
			);
			assert.equal(
				/!important\b/.test(clean) && relPath.endsWith("staffMessengerContainer.css"),
				false,
				`Unexpected !important left in ${relPath}`,
			);
		}
		for (const theme of ALL_CHECKED_THEMES) {
			const primaryText = resolveToken(PARSED_TOKENS, "--primary-text", theme);
			const tealText = resolveToken(PARSED_TOKENS, "--teal-text", theme);
			const okFg = resolveToken(PARSED_TOKENS, "--ok-fg", theme);
			const okBg = resolveToken(PARSED_TOKENS, "--ok-bg", theme);
			assert.ok(primaryText && tealText && okFg && okBg, `Missing tokens for ${theme}`);
			const failures = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--primary-text", "--paper"],
					["--teal-text", "--teal-surface"],
					["--ok-fg", "--ok-bg"],
					["--primary-fg", "--primary"],
				],
				SURFACE_BACKDROPS,
			);
			assert.deepEqual(failures, [], `Contrast failures in ${theme}: ${failures.join("; ")}`);
		}
	});

	it("4. SanPiN & hardware scanner badges eliminate hardcoded #059669/#34d399 and pass WCAG 2.1 AA in all 7 themes", () => {
		const badgeFiles = [
			["styles/modules/sanpin.css", ".sanpin-badge-gov"],
			["styles/modules/sanpinStyles/sanpinBase.css", ".sanpin-badge-gov"],
			["styles/hardwareStyles/hardwareBarcodeScanner.css", ".datamatrix-indicator"],
			["components/sanpin/sanpin.css", ".sanpin-badge-success"],
		] as const;

		for (const [relPath, selector] of badgeFiles) {
			const clean = readCss(relPath);
			assert.equal(clean.includes("#059669"), false, `#059669 left in ${relPath}`);
			assert.equal(clean.includes("#34d399"), false, `#34d399 left in ${relPath}`);
			const rule = extractRuleBody(clean, selector);
			const fgTok = extractVarFromDecl(rule, "color");
			const bgTok = rule.includes("background-color:")
				? extractVarFromDecl(rule, "background-color")
				: extractVarFromDecl(rule, "background");
			assert.equal(fgTok, "--ok-fg", `${selector} in ${relPath} must use --ok-fg`);
			assert.equal(bgTok, "--ok-bg", `${selector} in ${relPath} must use --ok-bg`);
			for (const theme of ALL_CHECKED_THEMES) {
				const fails = collectWcagFailures(PARSED_TOKENS, theme, [[fgTok, bgTok]], SURFACE_BACKDROPS);
				assert.deepEqual(fails, [], `${selector} (${relPath}) WCAG fail in ${theme}: ${fails.join("; ")}`);
			}
		}
	});

	it("5. Owner onboarding step owner_rbac_roles uses resilient copy without hardcoded '12 ролей'", () => {
		const step = ROLE_ONBOARDING_TRACKS.owner.steps.find((s) => s.id === "owner_rbac_roles");
		assert.ok(step, "Expected owner_rbac_roles step");
		assert.equal(step.description.includes("12 ролей"), false);
		assert.equal(
			step.description,
			"Настройте роли и права сотрудников: закройте финансовую сводку от ролей, которым она не нужна в работе.",
		);
	});
});
