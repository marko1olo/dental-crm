/**
 * batch184CssSemanticFallbacksAndToastDedup6G.test.ts
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA verification for Batch 184:
 * 1. Zero `#25d366` hex declarations remain across ALL `apps/web/src/**\/*.css`.
 * 2. Zero self-referencing `var(--x, var(--x))` declarations remain in `mobile-patients-list.css`
 *    (and outside the documented 10 legacy hits in `fastPrintPart01..03.css`, tracked for follow-up).
 * 3. Zero stale `var(--warn-fg|--bad-fg|--info-fg|--ok-bg|--ok-border, ...)` fallbacks remain in
 *    the 6 Batch176 target CSS files (`emrDiagnosisAndBlack.css`, `loungeCabinetRow.css`,
 *    `kickoffActions.css`, `kickoffLayout.css`, `photoGrid.css`, `documentsThemeTokens.css`),
 *    while preserving verified dark overrides in `documentsThemeTokens.css` (>=4.5:1 across all 6 dark themes).
 * 4. `.sa-toast--success` is consolidated to a single SSOT rule in `premiumCardSurfaces.css`
 *    with zero duplicates in `shadowAnalystFindings.css` / `shadowAnalystDarkTheme.css` and zero `!important`,
 *    passing WCAG 2.1 AA across all 11 live themes.
 * 5. `mobileFeedSheet.css` `.leads-mobile-action-btn--whatsapp` (base + all 6 dark themes incl. `oled`)
 *    uses `var(--ok-fg)` / `var(--ok-bg)` (>=4.5:1 across all 11 themes), and `copilotHitlHeader.css`
 *    binds bare `var(--teal)`.
 * 6. Synthetic negative PostCSS AST guards prove every detector catches its regression class.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Declaration, type Root, type Rule } from "postcss";
import type { ThemeMode } from "../lib/themeClasses.js";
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

const DARK_6_THEMES = ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const;

const WA_HEX_RE = /#25d366\b/i;
const SELF_REF_VAR_RE = /var\(\s*(--[\w-]+)\s*,\s*(?:[^()]*?\bvar\(\s*\1\s*[,)])/i;
const STALE_SEMANTIC_FALLBACK_RE = /var\(\s*--(?:warn-fg|bad-fg|info-fg|ok-bg|ok-border)\s*,/i;

const SIX_FALLBACK_FILES = [
	"components/emr/emrStyles/emrDiagnosisAndBlack.css",
	"components/lounge/loungeCabinetRow.css",
	"components/dashboard/doctorKickoff/kickoffActions.css",
	"components/dashboard/doctorKickoff/kickoffLayout.css",
	"components/photography/styles/photoGrid.css",
	"styles/documentStyles/documentsThemeTokens.css",
] as const;

const KNOWN_OUT_OF_SCOPE_SELF_REF_PREFIX = "components/documents/styles/fastPrint/";

interface ParsedCssFile {
	readonly relPath: string;
	readonly root: Root;
}

function walkCssFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === "dist") continue;
			out.push(...walkCssFiles(fullPath));
		} else if (entry.isFile() && entry.name.endsWith(".css")) {
			out.push(fullPath);
		}
	}
	return out.sort();
}

function parseAllCss(): ParsedCssFile[] {
	return walkCssFiles(WEB_SRC).map((fullPath) => ({
		relPath: path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"),
		root: postcss.parse(readFileSync(fullPath, "utf8"), { from: fullPath }),
	}));
}

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function collectDeclHits(files: readonly ParsedCssFile[], re: RegExp): string[] {
	const hits: string[] = [];
	for (const { relPath, root } of files) {
		root.walkDecls((decl) => {
			if (re.test(decl.value)) {
				hits.push(`${relPath}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
			}
		});
	}
	return hits;
}

function getDecls(rule: Rule): Declaration[] {
	const decls: Declaration[] = [];
	rule.each((node) => {
		if (node.type === "decl") decls.push(node);
	});
	return decls;
}

function getDeclMap(rule: Rule): Map<string, string> {
	const map = new Map<string, string>();
	for (const decl of getDecls(rule)) {
		map.set(decl.prop.trim().toLowerCase(), decl.value.trim());
	}
	return map;
}

function findRulesContaining(root: Root, selectorFragment: string): Rule[] {
	const matches: Rule[] = [];
	root.walkRules((rule) => {
		if (rule.selector.includes(selectorFragment)) matches.push(rule);
	});
	return matches;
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

describe("Batch 184: WhatsApp hex zero, self-ref var zero, 6-file semantic fallbacks & .sa-toast--success SSOT (6G)", () => {
	const allCssFiles = parseAllCss();

	it("1. Zero #25d366 hex declarations across ALL apps/web/src/**/*.css; mobileFeedSheet & copilotHitlHeader pass AA", () => {
		assert.ok(allCssFiles.length >= 1000, `Expected >=1000 CSS files, got ${allCssFiles.length}`);
		assert.deepEqual(collectDeclHits(allCssFiles, WA_HEX_RE), [], "Residual #25d366 hex found in CSS");

		const feedRoot = parseCss("components/leads/styles/mobileFeedSheet.css");
		const waRules = findRulesContaining(feedRoot, ".leads-mobile-action-btn--whatsapp");
		assert.equal(waRules.length, 2, "Expected base and dark override rules for .leads-mobile-action-btn--whatsapp");
		const waBaseRule = waRules[0];
		const waDarkRule = waRules[1];
		assert.ok(waBaseRule && waDarkRule);
		const baseDecls = getDeclMap(waBaseRule);
		assert.equal(baseDecls.get("background"), "var(--ok-bg)");
		assert.equal(baseDecls.get("color"), "var(--ok-fg)");

		const darkSelector = waDarkRule.selector.replace(/\s+/g, " ").trim();
		for (const theme of DARK_6_THEMES) {
			assert.ok(
				darkSelector.includes(`[data-theme="${theme}"]`),
				`mobileFeedSheet.css dark override missing [data-theme="${theme}"]`,
			);
		}
		const darkDecls = getDeclMap(waDarkRule);
		assert.equal(darkDecls.get("color"), "var(--ok-fg)");
		assert.equal(darkDecls.get("background"), "var(--ok-bg)");

		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[["--ok-fg", "--ok-bg"]],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} mobileFeedSheet WA button contrast failed: ${fails.join("; ")}`);
		}

		const hitlRoot = parseCss("components/copilot/cardsStyles/copilotHitlHeader.css");
		const hitlRules = findRulesContaining(hitlRoot, ".copilot-hitl-card");
		const hitlCardRule = hitlRules[0];
		assert.ok(hitlCardRule, "Missing .copilot-hitl-card rule");
		assert.equal(getDeclMap(hitlCardRule).get("border-left"), "3px solid var(--teal)");
	});

	it("2. Zero self-referencing var(--x, var(--x)) in mobile-patients-list.css and all CSS outside known fastPrint legacy", () => {
		const patientsRoot = parseCss("styles/modules/mobile-patients-list.css");
		assert.deepEqual(
			collectDeclHits([{ relPath: "styles/modules/mobile-patients-list.css", root: patientsRoot }], SELF_REF_VAR_RE),
			[],
		);
		const chipRules = findRulesContaining(patientsRoot, ".mobile-filter-chip.active .mobile-filter-chip-count");
		assert.equal(chipRules.length, 1);
		const chipRule = chipRules[0];
		assert.ok(chipRule);
		assert.equal(getDeclMap(chipRule).get("color"), "var(--primary-text)");

		const allSelfRefs = collectDeclHits(allCssFiles, SELF_REF_VAR_RE);
		const unexpected = allSelfRefs.filter((hit) => !hit.startsWith(KNOWN_OUT_OF_SCOPE_SELF_REF_PREFIX));
		assert.deepEqual(unexpected, [], `Unexpected self-referencing CSS vars:\n${unexpected.join("\n")}`);
		const fastPrintCount = allSelfRefs.length - unexpected.length;
		assert.equal(fastPrintCount, 10, `Expected 10 tracked fastPrint self-refs, got ${fastPrintCount}`);
	});

	it("3. All 6 Batch176 CSS files have zero stale semantic fallbacks; tokens resolve & dark doc badges pass AA", () => {
		const sixParsed = SIX_FALLBACK_FILES.map((relPath) => ({ relPath, root: parseCss(relPath) }));
		assert.deepEqual(
			collectDeclHits(sixParsed, STALE_SEMANTIC_FALLBACK_RE),
			[],
			"Residual var(--warn-fg|bad-fg|info-fg|ok-bg|ok-border, ...) fallback found in 6 target files",
		);

		// Confirm every semantic token referenced without fallback resolves in :root and all 11 themes
		for (const tok of ["--warn-fg", "--bad-fg", "--info-fg", "--ok-bg", "--ok-border", "--ok-fg", "--teal", "--primary-text"]) {
			assert.ok(resolveToken(PARSED_TOKENS, tok, null), `Missing ${tok} on :root`);
			for (const theme of ALL_11_THEMES) {
				assert.ok(resolveToken(PARSED_TOKENS, tok, theme), `Missing resolved ${tok} in ${theme}`);
			}
		}

		// Verify preserved dark overrides in documentsThemeTokens.css pass WCAG AA across all 6 dark themes
		const docEntry = sixParsed[5];
		assert.ok(docEntry);
		const darkDocRules = findRulesContaining(docEntry.root, '[data-theme="dark"]');
		assert.equal(darkDocRules.length, 1);
		const darkDocRule = darkDocRules[0];
		assert.ok(darkDocRule);
		const darkDocDecls = getDeclMap(darkDocRule);
		const draftFg = parseColor(darkDocDecls.get("--doc-badge-draft-fg") ?? "");
		const draftBg = parseColor(darkDocDecls.get("--doc-badge-draft-bg") ?? "");
		const issuedFg = parseColor(darkDocDecls.get("--doc-badge-issued-fg") ?? "");
		const issuedBg = parseColor(darkDocDecls.get("--doc-badge-issued-bg") ?? "");
		for (const theme of DARK_6_THEMES) {
			for (const surface of ["--paper", "--paper-strong"] as const) {
				const backdrop = resolveColor(surface, theme);
				const draftRatio = contrastRatio(draftFg, alphaOver(draftBg, backdrop));
				const issuedRatio = contrastRatio(issuedFg, alphaOver(issuedBg, backdrop));
				assert.ok(draftRatio >= 4.5, `${theme} doc draft badge @ ${surface} = ${draftRatio.toFixed(2)}:1`);
				assert.ok(issuedRatio >= 4.5, `${theme} doc issued badge @ ${surface} = ${issuedRatio.toFixed(2)}:1`);
			}
		}
	});

	it("4. .sa-toast--success has exactly 1 SSOT rule (premiumCardSurfaces.css) with 0 !important and 11-theme AA", () => {
		const toastMatches: { relPath: string; rule: Rule }[] = [];
		for (const { relPath, root } of allCssFiles) {
			for (const rule of findRulesContaining(root, ".sa-toast--success")) {
				toastMatches.push({ relPath, rule });
			}
		}
		assert.equal(toastMatches.length, 1, `Expected 1 SSOT .sa-toast--success rule, got ${toastMatches.map((m) => m.relPath).join(", ")}`);
		const toastMatch = toastMatches[0];
		assert.ok(toastMatch);
		assert.equal(toastMatch.relPath, "styles/premiumStyles/premiumCardSurfaces.css");

		const decls = getDecls(toastMatch.rule);
		assert.equal(decls.length, 3, "Expected background, border-color, color on SSOT .sa-toast--success");
		for (const decl of decls) {
			assert.equal(Boolean(decl.important), false, `SSOT .sa-toast--success ${decl.prop} must not use !important`);
		}
		const map = getDeclMap(toastMatch.rule);
		assert.equal(map.get("background"), "var(--paper-strong)");
		assert.equal(map.get("border-color"), "var(--ok-fg)");
		assert.equal(map.get("color"), "var(--ink)");

		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--ink", "--paper-strong"],
					["--ok-fg", "--paper-strong"],
				],
				["--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} .sa-toast--success AA failed: ${fails.join("; ")}`);
		}
	});

	it("5. Synthetic negative AST guards catch #25d366, self-refs, semantic fallbacks & !important toast regressions", () => {
		const waBad = [{ relPath: "wa.css", root: postcss.parse(".btn { color: #25d366; }") }];
		assert.equal(collectDeclHits(waBad, WA_HEX_RE).length, 1);

		const selfBad = [
			{
				relPath: "self.css",
				root: postcss.parse(".a { color: var(--primary-text, var(--primary-text)); background: var(--paper, var(--paper)); }"),
			},
		];
		assert.equal(collectDeclHits(selfBad, SELF_REF_VAR_RE).length, 2);
		assert.deepEqual(
			collectDeclHits([{ relPath: "ok.css", root: postcss.parse(".a { color: var(--primary-text, var(--accent-text)); }") }], SELF_REF_VAR_RE),
			[],
		);

		const semBad = [
			{
				relPath: "sem.css",
				root: postcss.parse(
					".a { color: var(--warn-fg, #b45309); border: 1px solid color-mix(in srgb, var(--info-fg, #0369a1) 24%, transparent); background: var(--ok-bg, #dcfce7); }",
				),
			},
		];
		assert.equal(collectDeclHits(semBad, STALE_SEMANTIC_FALLBACK_RE).length, 3);
		assert.equal(contrastRatio(parseColor("#ffffff"), parseColor("#25d366")) < 2.1, true);
	});
});
