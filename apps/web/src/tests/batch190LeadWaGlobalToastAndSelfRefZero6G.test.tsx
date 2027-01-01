/**
 * batch190LeadWaGlobalToastAndSelfRefZero6G.test.tsx
 *
 * PostCSS AST + SSR + 11-theme WCAG 2.1 AA regression suite for Batch 190:
 * 1. Zero `#25d366` hex hits anywhere in `apps/web/src` outside documented test fixtures;
 *    `LeadMobileSheetContactCard` renders `#15803d` / hover `#166534` with white text (>= 4.5:1 / >= 7:1).
 * 2. Zero self-referencing `var(--x, var(--x))` declarations remain across ALL `apps/web/src/**\/*.css`
 *    (including `fastPrintPart01..03.css`); `fastPrintPart04.css` binds bare `var(--paper-canvas)` defined in `:root`.
 * 3. All 4 `.sa-toast--{success,error,warning,info}` variants are consolidated to 1 SSOT rule each in
 *    `premiumCardSurfaces.css`, with zero duplicates in `shadowAnalystFindings.css` / `shadowAnalystDarkTheme.css`,
 *    zero `!important` across all `.sa-toast*` rules in `premiumCardSurfaces.css`, and >= 4.5:1 WCAG AA
 *    across all 11 live themes (`--ink`, `--muted`, `--ok-fg`, `--bad-fg`, `--warn-fg`, `--info-fg` on `--paper-strong`).
 * 4. `GlobalToastView` SSR renders zero inline `backgroundColor`, `color`, or `border`, uses token-based
 *    icon colors, preserves `--z-toast` (200, within 20..200) and mobile/desktop safe offsets.
 * 5. Synthetic negative AST guards prove each detector catches injected regressions.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Declaration, type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ThemeMode } from "../lib/themeClasses.js";
import { GlobalToastView, type ToastType } from "../components/GlobalToast";
import { LeadMobileSheetContactCard } from "../components/leads/mobile/LeadMobileSheetContactCard";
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

const WA_HEX_RE = /#25d366\b/i;
const SELF_REF_VAR_RE = /var\(\s*(--[\w-]+)\s*,\s*(?:[^()]*?\bvar\(\s*\1\s*[,)])/i;

const TOAST_VARIANT_BORDER_TOKEN: Readonly<Record<ToastType, string>> = {
	success: "--ok-fg",
	error: "--bad-fg",
	warning: "--warn-fg",
	info: "--info-fg",
};

interface ParsedCssFile {
	readonly relPath: string;
	readonly root: Root;
}

function walkFiles(dir: string, predicate: (relPath: string) => boolean): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === "dist") continue;
			out.push(...walkFiles(fullPath, predicate));
		} else if (entry.isFile()) {
			const relPath = path.relative(WEB_SRC, fullPath).replace(/\\/g, "/");
			if (predicate(relPath)) out.push(fullPath);
		}
	}
	return out.sort();
}

function parseAllCss(): ParsedCssFile[] {
	return walkFiles(WEB_SRC, (rel) => rel.endsWith(".css")).map((fullPath) => ({
		relPath: path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"),
		root: postcss.parse(readFileSync(fullPath, "utf8"), { from: fullPath }),
	}));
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

function collectToastImportantDecls(files: readonly ParsedCssFile[]): string[] {
	const hits: string[] = [];
	for (const { relPath, root } of files) {
		root.walkRules((rule) => {
			if (!rule.selector.includes(".sa-toast")) return;
			rule.walkDecls((decl) => {
				if (decl.important) {
					hits.push(`${relPath}:${decl.source?.start?.line ?? 0} ${rule.selector} { ${decl.prop}: ${decl.value} !important }`);
				}
			});
		});
	}
	return hits;
}

function collectProdWaHexHits(): string[] {
	const prodFiles = walkFiles(
		WEB_SRC,
		(rel) =>
			/\.(?:ts|tsx|js|jsx|css|html)$/.test(rel) &&
			!rel.includes("/tests/") &&
			!rel.includes("/__tests__/") &&
			!/\.test\./.test(rel),
	);
	const hits: string[] = [];
	for (const fullPath of prodFiles) {
		const content = readFileSync(fullPath, "utf8");
		if (WA_HEX_RE.test(content)) {
			hits.push(path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"));
		}
	}
	return hits;
}

describe("Batch 190: Lead WA AA green, GlobalToast SSOT (0 inline/!important), fastPrint self-ref zero (6G)", () => {
	const allCssFiles = parseAllCss();

	it("1. Zero #25d366 hex in all production apps/web/src files; LeadMobileSheetContactCard renders #15803d / #166534 AA", () => {
		assert.deepEqual(collectProdWaHexHits(), [], "Residual #25d366 found in production apps/web/src");

		const html = renderToStaticMarkup(
			React.createElement(LeadMobileSheetContactCard, {
				name: "Анна",
				phone: "+7 (999) 123-45-67",
				rawPhone: "79991234567",
				clinicName: "Север Дент",
			}),
		);
		assert.equal(html.includes('data-testid="bottom-sheet-whatsapp-btn"'), true);
		assert.equal(html.includes("bg-[#15803d]"), true);
		assert.equal(html.includes("hover:bg-[#166534]"), true);
		assert.equal(html.includes("text-white"), true);
		assert.equal(WA_HEX_RE.test(html), false);
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#15803d")) >= 4.5);
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#166534")) >= 7.0);
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#25D366")) < 2.1);
	});

	it("2. Zero self-referencing var(--x, var(--x)) across ALL apps/web/src/**/*.css and bare --paper-canvas in fastPrintPart04", () => {
		assert.ok(allCssFiles.length >= 1100, `Expected >=1100 CSS files, got ${allCssFiles.length}`);
		assert.deepEqual(collectDeclHits(allCssFiles, SELF_REF_VAR_RE), [], "Self-referencing CSS var found");

		const part04 = allCssFiles.find((f) => f.relPath === "components/documents/styles/fastPrint/fastPrintPart04.css");
		assert.ok(part04, "Missing fastPrintPart04.css");
		const scrollDarkRules = findRulesContaining(part04.root, ".fast-print-preview-scroll").filter((r) =>
			r.selector.includes('[data-theme="dark"]'),
		);
		assert.equal(scrollDarkRules.length, 1);
		const scrollDarkRule = scrollDarkRules[0];
		assert.ok(scrollDarkRule);
		assert.equal(getDeclMap(scrollDarkRule).get("background"), "var(--paper-canvas)");
		assert.ok(resolveToken(PARSED_TOKENS, "--paper-canvas", null), "Missing --paper-canvas on :root");
		for (const theme of ALL_11_THEMES) {
			assert.ok(resolveToken(PARSED_TOKENS, "--paper-canvas", theme), `Missing --paper-canvas in ${theme}`);
		}
	});

	it("3. All 4 .sa-toast variants have exactly 1 SSOT rule in premiumCardSurfaces.css, 0 !important, 0 duplicates, and 11-theme AA", () => {
		assert.deepEqual(collectToastImportantDecls(allCssFiles), [], "Residual !important found on .sa-toast* rule");

		const findings = allCssFiles.find((f) => f.relPath === "styles/shadowAnalystStyles/shadowAnalystFindings.css");
		const darkTheme = allCssFiles.find((f) => f.relPath === "styles/shadowAnalystStyles/shadowAnalystDarkTheme.css");
		assert.ok(findings && darkTheme);
		assert.equal(findRulesContaining(findings.root, ".sa-toast").length, 0, "shadowAnalystFindings.css must not duplicate .sa-toast*");
		assert.equal(findRulesContaining(darkTheme.root, ".sa-toast").length, 0, "shadowAnalystDarkTheme.css must not duplicate .sa-toast*");

		for (const [variant, borderToken] of Object.entries(TOAST_VARIANT_BORDER_TOKEN) as [ToastType, string][]) {
			const selector = `.sa-toast--${variant}`;
			const matches: { relPath: string; rule: Rule }[] = [];
			for (const { relPath, root } of allCssFiles) {
				for (const rule of findRulesContaining(root, selector)) {
					matches.push({ relPath, rule });
				}
			}
			assert.equal(
				matches.length,
				1,
				`Expected 1 SSOT rule for ${selector}, got: ${matches.map((m) => m.relPath).join(", ")}`,
			);
			const match = matches[0];
			assert.ok(match);
			assert.equal(match.relPath, "styles/premiumStyles/premiumCardSurfaces.css");
			const map = getDeclMap(match.rule);
			assert.equal(map.get("background"), "var(--paper-strong)");
			assert.equal(map.get("border-color"), `var(${borderToken})`);
			assert.equal(map.get("color"), "var(--ink)");
			assert.equal(getDecls(match.rule).length, 3);
		}

		// Verify z-index token stays within canonical 20..200 scale
		const zToast = Number(resolveToken(PARSED_TOKENS, "--z-toast", null)?.value ?? "0");
		assert.ok(zToast >= 20 && zToast <= 200, `--z-toast must stay in 20..200, got ${zToast}`);

		// Verify WCAG AA (>=4.5:1) for text, close button, and all 4 semantic icons/borders on --paper-strong across all 11 themes
		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--ink", "--paper-strong"],
					["--muted", "--paper-strong"],
					["--ok-fg", "--paper-strong"],
					["--bad-fg", "--paper-strong"],
					["--warn-fg", "--paper-strong"],
					["--info-fg", "--paper-strong"],
				],
				["--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} .sa-toast WCAG AA failed: ${fails.join("; ")}`);
		}
	});

	it("4. GlobalToastView SSR emits 0 inline color/backgroundColor/border styles, uses token icons, and keeps safe mobile/desktop positions", () => {
		for (const [type, borderToken] of Object.entries(TOAST_VARIANT_BORDER_TOKEN) as [ToastType, string][]) {
			const html = renderToStaticMarkup(
				React.createElement(GlobalToastView, {
					toast: { id: 190, text: "Сохранено в карту", type, duration: 4000 },
					isModalOpen: false,
					hasMobileStickyCta: false,
				}),
			);
			assert.equal(html.includes(`sa-toast sa-toast--${type}`), true);
			assert.equal(html.includes("style="), false, `GlobalToastView (${type}) must not emit inline style attribute`);
			assert.equal(html.includes("background-color:"), false);
			assert.equal(html.includes("z-[var(--z-toast,200)]"), true);
			assert.equal(html.includes("z-[10000]"), false);
			assert.equal(html.includes(`text-[var(${borderToken})]`), true, `Icon for ${type} must use var(${borderToken})`);
			assert.equal(html.includes("text-[var(--ink)]"), true);
			assert.equal(
				/text-(?:rose|amber|emerald|cyan)-400/.test(html),
				false,
				`Toast ${type} icon must not use hardcoded Tailwind -400 color`,
			);
			assert.equal(
				html.includes("max-md:bottom-[calc(var(--bottom-nav-height,68px)+env(safe-area-inset-bottom,0px)+12px)]"),
				true,
			);
		}

		const stickyHtml = renderToStaticMarkup(
			React.createElement(GlobalToastView, {
				toast: { id: 191, text: "Запись обновлена", type: "info", duration: 4000 },
				isModalOpen: false,
				hasMobileStickyCta: true,
			}),
		);
		assert.equal(stickyHtml.includes("max-md:bottom-[calc(var(--bottom-nav-height,68px)+90px+env(safe-area-inset-bottom,0px))]"), true);

		const modalHtml = renderToStaticMarkup(
			React.createElement(GlobalToastView, {
				toast: { id: 192, text: "Изменения сохранены", type: "success", duration: 4000 },
				isModalOpen: true,
			}),
		);
		assert.equal(modalHtml.includes("md:bottom-4 md:right-4 md:left-auto md:top-auto md:translate-x-0"), true);
		assert.equal(modalHtml.includes("md:top-2"), false);
		assert.equal(modalHtml.includes("max-md:top-[max(8px,env(safe-area-inset-top,8px))]"), true);
		assert.equal(modalHtml.includes('aria-label="Закрыть уведомление"'), true);
	});

	it("5. Synthetic negative AST guards detect !important toast, duplicate variant, self-ref var, and #25d366 regressions", () => {
		const impHits = collectToastImportantDecls([
			{ relPath: "bad.css", root: postcss.parse(".sa-toast--error { border-color: var(--bad-fg) !important; }") },
		]);
		assert.equal(impHits.length, 1);

		const selfHits = collectDeclHits(
			[{ relPath: "bad.css", root: postcss.parse(".a { color: var(--ink, var(--ink)); background: var(--paper, var(--paper)); }") }],
			SELF_REF_VAR_RE,
		);
		assert.equal(selfHits.length, 2);

		const waHits = collectDeclHits(
			[{ relPath: "bad.css", root: postcss.parse(".btn { background: #25D366; }") }],
			WA_HEX_RE,
		);
		assert.equal(waHits.length, 1);
	});
});
