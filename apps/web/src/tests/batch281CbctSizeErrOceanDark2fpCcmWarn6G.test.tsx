/**
 * batch281CbctSizeErrOceanDark2fpCcmWarn6G.test.tsx
 *
 * Verification for Batch 281:
 * 1. CbctEmptyVolumeDropzone & sanitizeCbctLoadErrorDisplayRu preserve Russian size-limit
 *    messages (MB limits & filenames) even when filenames contain technical substrings
 *    ("HTTP 500", "NetworkError", "stack"), while still sanitizing raw errors & stack traces.
 * 2. realDicomWebClient.buildVolumeFromDicomweb preserves ResponseSizeLimitError (and picks
 *    the lowest taskIndex deterministically) when skipCorruptSlices: true yields 0 ready slices.
 * 3. workspace-continuity.css, button-primitives.css, button-tokens.css, canonicalButtons.css
 *    eliminate partial dark overrides, raw rgba(30, 41, 59, ...), and hardcoded button #ffffff,
 *    and pass WCAG 2.1 AA (>= 4.5:1) across all 11 live themes (including ocean/emerald/cyber_xray).
 * 4. Dead 2FP CSS selectors (._ccm-warn, ._ccm-btn-dot, ._ccm-dot-*) and dead token (--rose-soft)
 *    are absent across apps/web/src/styles/**, and VisitView.css drops the dead import.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ResponseSizeLimitError } from "../components/radiology/dicomLoader/realDicomTypes";
import { buildVolumeFromDicomweb } from "../components/radiology/dicomLoader/realDicomWebClient";
import { MAX_SINGLE_DICOM_FILE_BYTES } from "../components/radiology/dicomLoader/realDicomZipLoader";
import {
	CbctEmptyVolumeDropzone,
	sanitizeCbctLoadErrorDisplayRu,
} from "../components/radiology/mpr/CbctEmptyVolumeDropzone";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	collectWcagFailures,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STYLES_DIR = path.join(WEB_SRC, "styles");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(STYLES_DIR, "layers/01-tokens.css"), "utf8"),
);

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

const RAW_SLATE_RE = /rgba?\(\s*30\s*,\s*41\s*,\s*59\b/i;
const PARTIAL_DARK_WARN_RE = /rgba?\(\s*69\s*,\s*26\s*,\s*3\b|#fde68a/i;
const DEAD_CCM_SEL_RE = /\._ccm-(?:warn|btn-dot|dot-[a-z-]+)\b/;
const DEAD_ROSE_SOFT_RE = /--rose-soft\b/;

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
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

function getDeclMap(rule: Rule): Map<string, string> {
	const map = new Map<string, string>();
	rule.each((node) => {
		if (node.type === "decl") {
			map.set(node.prop.trim().toLowerCase(), node.value.trim());
		}
	});
	return map;
}

function findDeclHits(root: Root, re: RegExp): string[] {
	const hits: string[] = [];
	root.walkDecls((decl) => {
		if (re.test(decl.prop) || re.test(decl.value)) {
			hits.push(`${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
		}
	});
	return hits;
}

function findSelectorHits(root: Root, re: RegExp): string[] {
	const hits: string[] = [];
	root.walkRules((rule) => {
		if (re.test(rule.selector)) {
			hits.push(`${rule.source?.start?.line ?? 0} ${rule.selector}`);
		}
	});
	return hits;
}

function findAtRuleParamHits(root: Root, name: string, re: RegExp): string[] {
	const hits: string[] = [];
	root.walkAtRules(name, (atRule) => {
		if (re.test(atRule.params)) {
			hits.push(`${atRule.source?.start?.line ?? 0} @${name} ${atRule.params}`);
		}
	});
	return hits;
}

function parseCssDirectory(dir: string): Array<{ readonly relPath: string; readonly root: Root }> {
	return walkCssFiles(dir).map((fullPath) => ({
		relPath: path.relative(WEB_SRC, fullPath).replace(/\\/g, "/"),
		root: postcss.parse(readFileSync(fullPath, "utf8"), { from: fullPath }),
	}));
}

function makeTrackedStreamResponse(params: {
	readonly status?: number;
	readonly statusText?: string;
	readonly headers?: Record<string, string>;
	readonly chunks?: Uint8Array[];
}) {
	let cancelCalls = 0;
	let pullCalls = 0;
	let idx = 0;
	const chunks = params.chunks ?? [new Uint8Array(16)];
	const stream = new ReadableStream<Uint8Array>(
		{
			pull(controller) {
				pullCalls += 1;
				const next = chunks[idx++];
				if (!next) {
					controller.close();
					return;
				}
				controller.enqueue(next);
			},
			cancel() {
				cancelCalls += 1;
			},
		},
		{ highWaterMark: 0 },
	);
	const res = new Response(stream, {
		status: params.status ?? 200,
		statusText: params.statusText ?? "OK",
		...(params.headers ? { headers: params.headers } : {}),
	});
	return {
		res,
		getCancelCalls: () => cancelCalls,
		getPullCalls: () => pullCalls,
	};
}

describe("Batch 281: CBCT size-limit preservation, dark CSS tokens & 2FP dead selector removal", () => {
	it("1. CbctEmptyVolumeDropzone preserves Russian size-limit messages even when filename includes HTTP 500 / NetworkError / stack", () => {
		const trickyLimitErr = new ResponseSizeLimitError(
			"Файл «HTTP 500 NetworkError stack.dcm» превышает лимит 256 МБ (300 МБ). Выберите серию из отдельных срезов.",
		);
		const trickyMsg = trickyLimitErr.message;
		assert.equal(sanitizeCbctLoadErrorDisplayRu(trickyMsg), trickyMsg);

		const html = renderToStaticMarkup(
			React.createElement(CbctEmptyVolumeDropzone, {
				folderInputRef: { current: null },
				zipInputRef: { current: null },
				dicomLoadError: trickyMsg,
				onRetryDicomLoad: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="cbct-empty-load-error-banner"'));
		assert.ok(html.includes("256 МБ"));
		assert.ok(html.includes("300 МБ"));
		assert.equal(html.includes("Пропала связь с сервером"), false);
		assert.equal(html.includes("Не удалось открыть файл исследования"), false);

		const prefixMsg = "Превышен допустимый размер файла «NetworkError_stack.dcm» (300 МБ при лимите 256 МБ).";
		assert.equal(sanitizeCbctLoadErrorDisplayRu(prefixMsg), prefixMsg);

		const sliceMsg = "Срез КЛКТ №2 превышает лимит 256 МБ (266 МБ).";
		assert.equal(sanitizeCbctLoadErrorDisplayRu(sliceMsg), sliceMsg);

		const genericLimit =
			"Файл исследования превышает допустимый размер. Выберите серию из отдельных срезов или архив меньшего размера.";
		assert.equal(sanitizeCbctLoadErrorDisplayRu(genericLimit), genericLimit);

		// Raw technical errors and multiline stack traces MUST still be sanitized
		const rawHttp = sanitizeCbctLoadErrorDisplayRu("HTTP 500 при загрузке среза 190");
		assert.equal(rawHttp.includes("HTTP 500"), false);

		const fakePrefix = sanitizeCbctLoadErrorDisplayRu("HTTP 500: Internal Server Error stack превышает лимит");
		assert.equal(fakePrefix.includes("HTTP 500"), false);
		assert.equal(fakePrefix.includes("Internal Server Error"), false);

		const multilineStack = sanitizeCbctLoadErrorDisplayRu(
			"Файл «ok.dcm» превышает лимит 256 МБ.\n    at readSlice (loader.ts:42:5)",
		);
		assert.equal(multilineStack.includes("at readSlice"), false);
		assert.equal(multilineStack.includes("loader.ts"), false);

		const networkRaw = sanitizeCbctLoadErrorDisplayRu("Failed to fetch");
		assert.equal(networkRaw.includes("Failed to fetch"), false);
		assert.ok(networkRaw.includes("связь"));
	});

	it("2. realDicomWebClient with skipCorruptSlices: true preserves ResponseSizeLimitError when readyItems.length === 0", async () => {
		// 2a. Single oversized slice
		const singleMeta = [{ "00080018": { Value: ["1.2.826.0.1.3680043.281.1"] } }];
		const singleOversized = makeTrackedStreamResponse({
			headers: { "content-length": String(MAX_SINGLE_DICOM_FILE_BYTES + 10 * 1024 * 1024) },
			chunks: [new Uint8Array(32)],
		});
		await assert.rejects(
			() =>
				buildVolumeFromDicomweb("study-281-single", "series-1", {
					baseUrl: "http://mock.local",
					skipCorruptSlices: true,
					fetchFn: async (input) =>
						String(input).endsWith("/metadata")
							? new Response(JSON.stringify(singleMeta), {
									status: 200,
									headers: { "content-type": "application/json" },
								})
							: singleOversized.res,
				}),
			(err: unknown) => {
				assert.ok(err instanceof ResponseSizeLimitError);
				assert.equal(err.message, "Снимок КЛКТ превышает лимит 256 МБ (266 МБ).");
				assert.equal(err.message.includes("проверьте соединение"), false);
				return true;
			},
		);
		assert.equal(singleOversized.getCancelCalls(), 1);
		assert.equal(singleOversized.getPullCalls(), 0);

		// 2b. Mixed HTTP 500 + oversized slice: surfaces size limit and count of other failed slices
		const twoMeta = [
			{ "00080018": { Value: ["1.2.826.0.1.3680043.281.2a"] } },
			{ "00080018": { Value: ["1.2.826.0.1.3680043.281.2b"] } },
		];
		const bad500 = makeTrackedStreamResponse({ status: 500, statusText: "Server Error" });
		const bigSlice2 = makeTrackedStreamResponse({
			headers: { "content-length": String(MAX_SINGLE_DICOM_FILE_BYTES + 10 * 1024 * 1024) },
			chunks: [new Uint8Array(32)],
		});
		await assert.rejects(
			() =>
				buildVolumeFromDicomweb("study-281-mixed", "series-1", {
					baseUrl: "http://mock.local",
					skipCorruptSlices: true,
					concurrency: 1,
					fetchFn: async (input) => {
						const url = String(input);
						if (url.endsWith("/metadata")) {
							return new Response(JSON.stringify(twoMeta), {
								status: 200,
								headers: { "content-type": "application/json" },
							});
						}
						return url.endsWith("2a") ? bad500.res : bigSlice2.res;
					},
				}),
			(err: unknown) => {
				assert.ok(err instanceof ResponseSizeLimitError);
				assert.equal(
					err.message,
					"Срез КЛКТ №2 превышает лимит 256 МБ (266 МБ). Остальные срезы не загрузились (1).",
				);
				assert.equal(err.message.includes("проверьте соединение"), false);
				return true;
			},
		);

		// 2c. Deterministic lowest taskIndex when concurrency=2 and slice #1 fails before slice #2 (last-write-wins would wrongly pick #2)
		const bigFast1 = makeTrackedStreamResponse({
			headers: { "content-length": String(MAX_SINGLE_DICOM_FILE_BYTES + 5 * 1024 * 1024) },
		});
		const bigSlow2 = makeTrackedStreamResponse({
			headers: { "content-length": String(MAX_SINGLE_DICOM_FILE_BYTES + 20 * 1024 * 1024) },
		});
		await assert.rejects(
			() =>
				buildVolumeFromDicomweb("study-281-order", "series-1", {
					baseUrl: "http://mock.local",
					skipCorruptSlices: true,
					concurrency: 2,
					fetchFn: async (input) => {
						const url = String(input);
						if (url.endsWith("/metadata")) {
							return new Response(JSON.stringify(twoMeta), {
								status: 200,
								headers: { "content-type": "application/json" },
							});
						}
						if (url.endsWith("2b")) {
							await new Promise((resolve) => setTimeout(resolve, 25));
							return bigSlow2.res;
						}
						return bigFast1.res;
					},
				}),
			(err: unknown) => {
				assert.ok(err instanceof ResponseSizeLimitError);
				assert.equal(err.message, "Срез КЛКТ №1 превышает лимит 256 МБ (261 МБ).");
				return true;
			},
		);

		// 2d. Pure network failures still throw the connection guidance error
		const net1 = makeTrackedStreamResponse({ status: 502 });
		const net2 = makeTrackedStreamResponse({ status: 503 });
		await assert.rejects(
			() =>
				buildVolumeFromDicomweb("study-281-netonly", "series-1", {
					baseUrl: "http://mock.local",
					skipCorruptSlices: true,
					fetchFn: async (input) => {
						const url = String(input);
						if (url.endsWith("/metadata")) {
							return new Response(JSON.stringify(twoMeta), {
								status: 200,
								headers: { "content-type": "application/json" },
							});
						}
						return url.endsWith("2a") ? net1.res : net2.res;
					},
				}),
			(err: unknown) => {
				assert.ok(err instanceof Error);
				assert.equal(err instanceof ResponseSizeLimitError, false);
				assert.equal(
					err.message,
					"Не удалось загрузить ни одного среза КЛКТ — проверьте соединение с сервером.",
				);
				return true;
			},
		);
	});

	it("3. workspace-continuity, button-primitives, button-tokens & canonicalButtons use pure 01-tokens.css values passing 11-theme WCAG AA", () => {
		const workspaceRoot = parseCss("styles/modules/workspace-continuity.css");
		const primitivesRoot = parseCss("styles/modules/components/button-primitives.css");
		const tokensRoot = parseCss("styles/modules/components/button-tokens.css");
		const canonicalRoot = parseCss("styles/canonicalButtons.css");

		assert.deepEqual(findDeclHits(workspaceRoot, PARTIAL_DARK_WARN_RE), []);
		assert.deepEqual(findDeclHits(primitivesRoot, RAW_SLATE_RE), []);
		assert.deepEqual(findDeclHits(tokensRoot, RAW_SLATE_RE), []);
		assert.deepEqual(findDeclHits(canonicalRoot, RAW_SLATE_RE), []);

		// workspace-continuity: single semantic .hero-call-guidance rule, zero partial dark override
		const guidanceRules: Rule[] = [];
		workspaceRoot.walkRules((rule) => {
			if (rule.selector.includes(".hero-call-guidance")) guidanceRules.push(rule);
		});
		assert.equal(guidanceRules.length, 1);
		const guidanceDecls = getDeclMap(guidanceRules[0] as Rule);
		assert.equal(guidanceDecls.get("background"), "var(--warn-bg)");
		assert.equal(guidanceDecls.get("border"), "1px solid var(--warn-border)");
		assert.equal(guidanceDecls.get("color"), "var(--warn-fg)");

		// button-primitives: dark ghost uses var(--paper-soft), hover uses var(--teal-soft) & var(--teal-glow)
		let primGhostBg: string | undefined;
		let primGhostHoverBg: string | undefined;
		let primGhostHoverShadow: string | undefined;
		primitivesRoot.walkRules((rule) => {
			const sel = rule.selector.replace(/\s+/g, " ").trim();
			const decls = getDeclMap(rule);
			if (sel.includes('[data-theme="ocean"] .ghost-button') && !sel.includes(":hover")) {
				primGhostBg = decls.get("background");
			}
			if (sel.includes('[data-theme="ocean"] .ghost-button:hover:not(:disabled)')) {
				primGhostHoverBg = decls.get("background");
				primGhostHoverShadow = decls.get("box-shadow");
			}
		});
		assert.equal(primGhostBg, "var(--paper-soft)");
		assert.equal(primGhostHoverBg, "var(--teal-soft)");
		assert.equal(primGhostHoverShadow, "0 2px 8px var(--teal-glow)");

		// button-tokens: dark ghost & pill use var(--paper-soft) / var(--ink) / var(--ink-2)
		let tokGhostBg: string | undefined;
		let tokGhostColor: string | undefined;
		let tokPillBg: string | undefined;
		let tokPillColor: string | undefined;
		let tokPillHoverColor: string | undefined;
		tokensRoot.walkRules((rule) => {
			const sel = rule.selector.replace(/\s+/g, " ").trim();
			const decls = getDeclMap(rule);
			if (sel.includes('[data-theme="dark"] .btn-ghost') && !sel.includes(":hover")) {
				tokGhostBg = decls.get("background");
				tokGhostColor = decls.get("color");
			}
			if (sel.includes('[data-theme="dark"] .btn-pill') && !sel.includes(":hover") && !sel.includes(".active") && !sel.includes("data-active")) {
				tokPillBg = decls.get("background");
				tokPillColor = decls.get("color");
			}
			if (sel.includes('[data-theme="dark"] .btn-pill:hover:not(:disabled)')) {
				tokPillHoverColor = decls.get("color");
			}
		});
		assert.equal(tokGhostBg, "var(--paper-soft)");
		assert.equal(tokGhostColor, "var(--ink)");
		assert.equal(tokPillBg, "var(--paper-soft)");
		assert.equal(tokPillColor, "var(--ink-2)");
		assert.equal(tokPillHoverColor, "var(--ink)");

		// canonicalButtons: all 4 primary button rules use var(--primary-fg), zero raw #ffffff
		const primarySelectors = [
			".dente-btn-primary",
			".dente-btn-primary:hover:not(:disabled)",
			"html:not(.dente-tour-active) button.btn-primary, html:not(.dente-tour-active) button.btn-primary-cta, html:not(.dente-tour-active) button.primary-button:not(.dente-btn-danger):not(.danger-button)",
			"html:not(.dente-tour-active) button.btn-primary:hover:not(:disabled), html:not(.dente-tour-active) button.btn-primary-cta:hover:not(:disabled), html:not(.dente-tour-active) button.primary-button:hover:not(:disabled):not(.dente-btn-danger):not(.danger-button)",
		] as const;
		for (const targetSel of primarySelectors) {
			let colorVal: string | undefined;
			canonicalRoot.walkRules((rule) => {
				if (rule.selector.replace(/\s+/g, " ").trim() === targetSel) {
					colorVal = getDeclMap(rule).get("color");
				}
			});
			assert.equal(colorVal, "var(--primary-fg)", `Unexpected color on ${targetSel}`);
		}

		// Verify all tokens resolve & satisfy WCAG AA >= 4.5:1 across all 11 themes
		const requiredTokens = [
			"--primary-fg",
			"--primary",
			"--paper-soft",
			"--warn-bg",
			"--warn-border",
			"--warn-fg",
			"--teal-soft",
			"--teal-glow",
			"--teal-text",
			"--ink",
			"--ink-2",
		] as const;
		for (const tok of requiredTokens) {
			assert.ok(resolveToken(PARSED_TOKENS, tok, null), `Missing ${tok} on :root`);
			for (const theme of ALL_11_THEMES) {
				assert.ok(resolveToken(PARSED_TOKENS, tok, theme), `Missing ${tok} in ${theme}`);
			}
		}

		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--warn-fg", "--warn-bg"],
					["--ink", "--paper-soft"],
					["--ink-2", "--paper-soft"],
					["--teal-text", "--paper-soft"],
					["--teal-text", "--teal-soft"],
					["--primary-fg", "--primary"],
					["--primary-fg", "--primary-hover"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} WCAG AA failed: ${fails.join("; ")}`);
		}

		// Synthetic negative AST guard checks
		const badSlate = postcss.parse(".a { background: rgba(30, 41, 59, 0.5); }");
		assert.equal(findDeclHits(badSlate, RAW_SLATE_RE).length, 1);
		const badWarn = postcss.parse('.dark .hero-call-guidance { background: rgba(69, 26, 3, 0.4); color: #fde68a; }');
		assert.equal(findDeclHits(badWarn, PARTIAL_DARK_WARN_RE).length, 2);
	});

	it("4. Dead 2FP selectors (._ccm-warn, ._ccm-btn-dot, ._ccm-dot-*) and --rose-soft are removed across styles/**", () => {
		const allStyleFiles = parseCssDirectory(STYLES_DIR);
		assert.ok(allStyleFiles.length >= 200);

		const deadSelHits: string[] = [];
		const deadRoseHits: string[] = [];
		for (const { relPath, root } of allStyleFiles) {
			for (const hit of findSelectorHits(root, DEAD_CCM_SEL_RE)) {
				deadSelHits.push(`${relPath}:${hit}`);
			}
			for (const hit of findDeclHits(root, DEAD_ROSE_SOFT_RE)) {
				deadRoseHits.push(`${relPath}:${hit}`);
			}
		}
		assert.deepEqual(deadSelHits, []);
		assert.deepEqual(deadRoseHits, []);

		const visitViewRoot = parseCss("styles/VisitView.css");
		assert.deepEqual(findAtRuleParamHits(visitViewRoot, "import", /visitStatusDotsAndWarnings/i), []);

		// clinicalContextBody.css preserves non-target live rules
		const ccbRoot = parseCss("styles/modalStyles/clinicalContextBody.css");
		assert.equal(findSelectorHits(ccbRoot, /\._ccm-body-pane\b/).length, 1);
		assert.equal(findSelectorHits(ccbRoot, /\._ccm-action-item\b/).length >= 1, true);
		assert.equal(findSelectorHits(ccbRoot, /\._ccm-back-row\b/).length, 1);

		// Synthetic negative guards for dead selectors / tokens / @import
		const badDead = postcss.parse(
			'@import "./visitViewStyles/visitStatusDotsAndWarnings.css"; :root { --rose-soft: var(--rust-soft); } ._ccm-warn {} ._ccm-dot-idle {}',
		);
		assert.equal(findSelectorHits(badDead, DEAD_CCM_SEL_RE).length, 2);
		assert.equal(findDeclHits(badDead, DEAD_ROSE_SOFT_RE).length, 1);
		assert.equal(findAtRuleParamHits(badDead, "import", /visitStatusDotsAndWarnings/i).length, 1);
	});
});
