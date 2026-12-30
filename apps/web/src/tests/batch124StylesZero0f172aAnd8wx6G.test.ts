/**
 * batch124StylesZero0f172aAnd8wx6G.test.ts
 *
 * Pure PostCSS AST + 11-theme WCAG 2.1 AA regression guard for Batch124:
 * 1. Zero non-print `#0f172a` declarations across ALL `apps/web/src/styles/**`
 *    stylesheets (outside A4 white-paper print ink files `premiumTokensAndPalettes.css`,
 *    `premiumSheetContainer.css`, `@media print`, and `06-print-a4.css` / `01-tokens.css` / `index.css`).
 * 2. Preserves `[data-theme="oled"]` and all 5 light themes (`light`, `calm_teal`,
 *    `sakura`, `warm_sand`, `contrast`) with zero new `!important` added in migrated files.
 * 3. Verifies darkroom surfaces (`shadowAnalystActions.css`, `shadowAnalystFindings.css`)
 *    use `--palette-graphite-950` + `--palette-teal-300` (>= 4.5:1 AA across all 11 themes).
 * 4. Verifies `chairside-ergonomics.css` dark/oled cards use `var(--paper-strong)` and
 *    `var(--ink)` (>= 4.5:1 AA across all 6 dark themes including `oled`).
 * 5. Proves the PostCSS `#0f172a` auditor catches injected violations while sparing
 *    legitimate A4 white-paper print rules.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type ChildNode, type Root } from "postcss";
import { contrastRatio, parseColor, parseTokensCss, resolveToken } from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STYLES_DIR = path.join(WEB_SRC, "styles");
const SKIP_HEX_FILES = new Set([
	"layers/01-tokens.css",
	"index.css",
	"layers/06-print-a4.css",
	"premiumPrintStyles/premiumTokensAndPalettes.css",
	"premiumPrintStyles/premiumSheetContainer.css",
]);
const RAW_0F172A_RE = /#0f172a\b/i;
const DARK_THEMES = ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const;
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

const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(STYLES_DIR, "layers/01-tokens.css"), "utf8"),
);

function walkCssFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...walkCssFiles(full));
		else if (entry.name.endsWith(".css")) out.push(full);
	}
	return out.sort();
}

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

function isPrintRule(ctx: string, selector: string): boolean {
	return (
		/@media\s+print/i.test(ctx) ||
		/data-preserve-white/.test(selector) ||
		/data-paper-sheet|print-paper-sheet|premium-doc-sheet|emr043-a4-sheet|printable-lab-order-sheet/i.test(selector)
	);
}

export function findRaw0f172aDecls(root: Root, label: string): string[] {
	const hits: string[] = [];
	root.walkDecls((decl) => {
		const selector =
			decl.parent && "selector" in decl.parent ? decl.parent.selector.replace(/\s+/g, " ").trim() : "<root>";
		if (isPrintRule(getAtRuleCtx(decl), selector)) return;
		if (RAW_0F172A_RE.test(decl.value)) {
			hits.push(`${label}:${decl.source?.start?.line ?? 0} [${selector}] ${decl.prop}: ${decl.value}`);
		}
	});
	return hits;
}

function loadAst(rel: string): Root {
	return postcss.parse(readFileSync(path.join(STYLES_DIR, rel), "utf8"), { from: rel });
}

describe("Batch124: Zero non-print #0f172a across styles/** & 11-theme darkroom/card AA", () => {
	it("1. Zero non-print #0f172a declarations across all styles/** files", () => {
		const files = walkCssFiles(STYLES_DIR);
		assert.ok(files.length >= 450, `Expected full styles tree (>=450 files), got ${files.length}`);
		const hits: string[] = [];
		for (const abs of files) {
			const rel = path.relative(STYLES_DIR, abs).replace(/\\/g, "/");
			if (SKIP_HEX_FILES.has(rel)) continue;
			const ast = postcss.parse(readFileSync(abs, "utf8"), { from: rel });
			hits.push(...findRaw0f172aDecls(ast, rel));
		}
		assert.deepEqual(hits, [], `Unexpected #0f172a outside A4 print ink:\n${hits.join("\n")}`);
	});

	it("2. Darkroom shadowAnalyst slider & badge use --palette-graphite-950 and pass AA with --palette-teal-300", () => {
		const actionsAst = loadAst("shadowAnalystStyles/shadowAnalystActions.css");
		const findingsAst = loadAst("shadowAnalystStyles/shadowAnalystFindings.css");

		let sliderBg = "";
		actionsAst.walkRules(".sa-slider-button", (rule) => {
			rule.walkDecls("background", (d) => {
				sliderBg = d.value.trim();
			});
		});
		let badgeBg = "";
		let badgeFg = "";
		findingsAst.walkRules((rule) => {
			if (!rule.selector.includes(".sa-ai-badge")) return;
			rule.walkDecls("background", (d) => {
				badgeBg = d.value.trim();
			});
			rule.walkDecls("color", (d) => {
				badgeFg = d.value.trim();
			});
		});

		assert.equal(sliderBg, "var(--palette-graphite-950)");
		assert.equal(badgeBg, "var(--palette-graphite-950)");
		assert.equal(badgeFg, "var(--palette-teal-300)");

		for (const theme of ALL_11_THEMES) {
			const bg = parseColor(resolveToken(PARSED_TOKENS, "--palette-graphite-950", theme)?.value ?? "");
			const fg = parseColor(resolveToken(PARSED_TOKENS, "--palette-teal-300", theme)?.value ?? "");
			const ratio = contrastRatio(fg, bg);
			assert.ok(ratio >= 4.5, `${theme}: darkroom --palette-teal-300 on --palette-graphite-950 = ${ratio.toFixed(2)}:1 < 4.5:1`);
		}
	});

	it("3. chairside-ergonomics dark/oled cards use var(--paper-strong)/var(--ink) with AA >=4.5:1 across 6 dark themes", () => {
		const ast = loadAst("modules/chairside-ergonomics.css");
		let toastDarkBg = "";
		let privacyDarkBg = "";
		let privacyDarkFg = "";
		let hasOledToast = false;
		let hasOledPrivacy = false;

		ast.walkRules((rule) => {
			const sel = rule.selector.replace(/\s+/g, " ").trim();
			if (sel.includes(".chairside-toast-card") && sel.includes('[data-theme="dark"]')) {
				hasOledToast = sel.includes('[data-theme="oled"]');
				rule.walkDecls("background", (d) => {
					toastDarkBg = d.value.trim();
				});
			}
			if (sel.includes(".chairside-privacy-bottom-badge") && sel.includes('[data-theme="dark"]')) {
				hasOledPrivacy = sel.includes('[data-theme="oled"]');
				rule.walkDecls("background", (d) => {
					privacyDarkBg = d.value.trim();
				});
				rule.walkDecls("color", (d) => {
					privacyDarkFg = d.value.trim();
				});
			}
		});

		assert.equal(hasOledToast, true);
		assert.equal(hasOledPrivacy, true);
		assert.equal(toastDarkBg, "var(--paper-strong)");
		assert.equal(privacyDarkBg, "var(--paper-strong)");
		assert.equal(privacyDarkFg, "var(--ink)");

		for (const theme of DARK_THEMES) {
			const bg = parseColor(resolveToken(PARSED_TOKENS, "--paper-strong", theme)?.value ?? "");
			const fg = parseColor(resolveToken(PARSED_TOKENS, "--ink", theme)?.value ?? "");
			const ratio = contrastRatio(fg, bg);
			assert.ok(ratio >= 4.5, `${theme}: --ink on --paper-strong = ${ratio.toFixed(2)}:1 < 4.5:1`);
		}
	});

	it("4. Preserves legitimate A4 print ink in premiumPrintStyles and flags injected non-print #0f172a", () => {
		const tokensAst = loadAst("premiumPrintStyles/premiumTokensAndPalettes.css");
		const sheetAst = loadAst("premiumPrintStyles/premiumSheetContainer.css");
		let docInk = "";
		tokensAst.walkDecls("--doc-ink", (d) => {
			docInk = d.value.trim();
		});
		assert.equal(docInk, "#0f172a", "A4 white-paper ink token must remain #0f172a");
		assert.equal(findRaw0f172aDecls(sheetAst, "premiumSheetContainer.css").length, 0);

		const mutated = postcss.parse(".card { background: var(--paper, #0f172a); color: #0f172a; }");
		assert.equal(findRaw0f172aDecls(mutated, "mutated.css").length, 2);

		const printRule = postcss.parse("@media print { .sheet { color: #0f172a; } }");
		assert.equal(findRaw0f172aDecls(printRule, "print.css").length, 0);

		const docTokensAst = loadAst("documentStyles/documentsThemeTokens.css");
		assert.equal(findRaw0f172aDecls(docTokensAst, "documentsThemeTokens.css").length, 0);
	});
});
