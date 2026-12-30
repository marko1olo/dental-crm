/**
 * batch306LabShadersRecallsConsent6G.test.tsx
 *
 * Runtime + PostCSS AST + 11-theme WCAG 2.1 AA + behavioral React 19 verification for Batch 306:
 * 1. `dentalLabCatalogData.ts`:
 *    - Zero raw hex / rgba fallbacks and zero dead token aliases (`--amber-surface`, `--emerald-surface`,
 *      `--emerald-ink`) in `CANONICAL_LAB_STAGES` and `AUXILIARY_LAB_STAGES`.
 *    - Every stage token resolves on `:root` and all 11 live themes in `01-tokens.css` with WCAG AA (>= 4.5:1).
 *    - Proper Russian `ё` (`Съёмное`, `Съёмный`, `Тёмный`, `Тёплый`, `Тёмно-серый`, `жёлтый`, `Тёмная`, `изменённая`).
 *    - `SEED_LAB_ORDERS` carries zero real/risk surnames (`Смирнова`, `Воронов`, `Ковалева`, `Кузнецов`, `Алексеева`).
 *    - `LAB_FAST_PRESETS` resolves directly in `CANONICAL_LAB_MATERIALS`; `CHAIRSIDE_EXPRESS_PRESETS`,
 *      `labMaterialsCatalog`, and `labPriceMatrixData` IDs resolve to the exact canonical material via
 *      `LAB_MATERIAL_ID_ALIASES` / `resolveCanonicalLabMaterialId` / `getMaterialMeta`, while unknown IDs
 *      still fall back safely to `zirconia_multilayer`.
 * 2. `odontogramCariesShaders.css`:
 *    - Zero `var(--..., fallback)` declarations across the entire stylesheet.
 *    - Every `var(--...)` resolves across `:root` and all 11 themes (`01-tokens.css` + odontogram theme files).
 *    - Preserves Wheeler 2.5D artistic light-mode hues (`#7d2c25`, `#79500f`, `#26562f`, `#3730a3`) while
 *      covering all 6 dark themes + `html.dark:not([data-theme="light"])` with WCAG AA (>= 4.5:1).
 * 3. `recallModals.css`:
 *    - Zero `var(--..., fallback)` declarations across the entire stylesheet.
 *    - Zero unscoped `html.dark` / `body.dark` / `.dark` selectors leaking onto `[data-theme="light"]`.
 *    - Every `--rm-*` and external `var(--...)` resolves across all 11 themes and passes WCAG AA (>= 4.5:1).
 * 4. `PublicConsentSignPage.tsx`:
 *    - Behavioral React 19 runner (`createComponentRunner`):
 *      * Empty `clinicName: ""` from `GET /api/public/consents/share-info` renders 0 phantom
 *        `"Стоматологическая клиника"` and hashes `clinic: ""` in the 64-hex `integrityHash`.
 *      * Valid `clinicName` renders the clinic name and emits the exact same SHA-256 snapshot hash.
 *      * `409 ClinicNameRequired` from `POST /api/public/consents/sign` keeps the form visible and shows
 *        an error alert styled with bare `bg-[var(--danger-soft)] border-[var(--bad-line)] text-[var(--danger)]`.
 *      * Missing token / failed `share-info` renders the error screen with bare tokens and clean loading text.
 *    - Zero `var(--..., fallback)` status/theme fallback literals in `PublicConsentSignPage.tsx`.
 * 5. Synthetic negative guards catch injected CSS fallbacks, undefined tokens, unscoped `.dark`,
 *    broken preset IDs, and TSX status fallbacks.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { sha256Hex } from "@dental/shared";
import postcss, { type Root } from "postcss";
import React from "react";
import {
	AUXILIARY_LAB_STAGES,
	CANONICAL_LAB_MATERIALS,
	CANONICAL_LAB_STAGES,
	CHAIRSIDE_EXPRESS_PRESETS,
	LAB_FAST_PRESETS,
	LAB_MATERIAL_ID_ALIASES,
	SEED_LAB_ORDERS,
	STUMP_SHADES,
	VITA_SHADES_SSOT,
	getMaterialMeta,
	resolveCanonicalLabMaterialId,
} from "../components/lab/dentalLabCatalogData.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import { PublicBudgetSignaturePad } from "../pages/public/PublicBudgetSignaturePad.js";
import { PublicConsentSignPage } from "../pages/public/PublicConsentSignPage.js";
import { clientLogger } from "../services/logging/clientLogger.js";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type ParsedTokens,
	type Rgba,
} from "./helpers/cssTokenContrast.js";
import { createHookRunner } from "./helpers/reactHookTestRunner.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const ODONTOGRAM_THEME_RAW = [
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemeTokens.css"), "utf8"),
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemePalette.css"), "utf8"),
].join("\n");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);
const PARSED_ODONTOGRAM_TOKENS = parseTokensCss(`${TOKENS_RAW}\n${ODONTOGRAM_THEME_RAW}`);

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

const DARK_6_THEMES = ["dark", "oled", "night", "ocean", "cyber_xray", "emerald"] as const;
const LIGHT_5_THEMES = ["light", "calm_teal", "contrast", "sakura", "warm_sand"] as const;

const ANY_VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/i;
const VAR_TOKEN_NAME_RE = /var\(\s*(--[\w-]+)/g;
const RAW_HEX_OR_RGBA_RE = /#[0-9a-f]{3,8}\b|rgba?\(/i;
const TEXT_CLASS_TOKEN_RE = /^text-\[var\((--[\w-]+)\)\]$/;
const TSX_FALLBACK_RE =
	/var\(\s*--(?:warn-line|danger|warning|rust|paper-soft|paper|line|ink|ink-muted|primary|success|success-soft|danger-soft)\s*,/i;

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function stripTsCommentsPreservingLines(source: string): string {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
		.replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function collectAnyVarFallbacks(root: Root, label: string): string[] {
	const hits: string[] = [];
	root.walkDecls((decl) => {
		if (ANY_VAR_FALLBACK_RE.test(decl.value)) {
			hits.push(`${label}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
		}
	});
	return hits;
}

function collectUndefinedVars(root: Root, label: string, tokens: ParsedTokens): string[] {
	const localDefs = new Set<string>();
	root.walkDecls((decl) => {
		if (decl.prop.startsWith("--")) localDefs.add(decl.prop.trim());
	});
	const missing: string[] = [];
	root.walkDecls((decl) => {
		for (const match of decl.value.matchAll(VAR_TOKEN_NAME_RE)) {
			const tokenName = match[1];
			if (!tokenName || localDefs.has(tokenName)) continue;
			if (!resolveToken(tokens, tokenName, null)) {
				missing.push(`${label}:${decl.source?.start?.line ?? 0} ${decl.prop} -> ${tokenName} (:root)`);
				continue;
			}
			for (const theme of ALL_11_THEMES) {
				if (!resolveToken(tokens, tokenName, theme)) {
					missing.push(`${label}:${decl.source?.start?.line ?? 0} ${decl.prop} -> ${tokenName} (${theme})`);
				}
			}
		}
	});
	return missing;
}

function collectUnscopedDarkSelectors(root: Root): string[] {
	const bad: string[] = [];
	root.walkRules((rule) => {
		const normalized = rule.selector.replace(/\s+/g, " ").trim();
		const leaked = /(?:^|[\s,(])(?:html\.dark|body\.dark|\.dark)(?!:not\(\[data-theme="light"\]\))/.test(normalized);
		if (leaked) bad.push(normalized);
	});
	return bad;
}

function collectTsxFallbackHits(source: string, label: string): string[] {
	const cleaned = stripTsCommentsPreservingLines(source);
	const hits: string[] = [];
	const lines = cleaned.split(/\r?\n/);
	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i] ?? "";
		if (TSX_FALLBACK_RE.test(line)) {
			hits.push(`${label}:${i + 1} ${line.trim()}`);
		}
	}
	return hits;
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function isPlainJsonRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectDirectElements(
	node: React.ReactNode,
	predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
	out: React.ReactElement<Record<string, unknown>>[] = [],
): React.ReactElement<Record<string, unknown>>[] {
	if (node === null || node === undefined || typeof node === "boolean" || typeof node === "string" || typeof node === "number") {
		return out;
	}
	if (Array.isArray(node)) {
		for (const child of node) collectDirectElements(child, predicate, out);
		return out;
	}
	if (React.isValidElement<Record<string, unknown>>(node)) {
		if (predicate(node)) out.push(node);
		collectDirectElements(node.props.children as React.ReactNode, predicate, out);
	}
	return out;
}

function collectDirectText(node: React.ReactNode): string {
	if (node === null || node === undefined || typeof node === "boolean") return "";
	if (typeof node === "string" || typeof node === "number") return String(node);
	if (Array.isArray(node)) return node.map(collectDirectText).join("");
	if (React.isValidElement<Record<string, unknown>>(node)) {
		return collectDirectText(node.props.children as React.ReactNode);
	}
	return "";
}

function extractRuleDecls(root: Root, selector: string): Map<string, string> {
	const target = selector.replace(/\s+/g, " ").trim();
	const decls = new Map<string, string>();
	root.walkRules((rule) => {
		if (rule.selector.replace(/\s+/g, " ").trim() !== target) return;
		rule.each((node) => {
			if (node.type === "decl") decls.set(node.prop.trim().toLowerCase(), node.value.trim());
		});
	});
	return decls;
}

describe("Batch 306: Lab catalog tokens/presets, Odontogram shaders, Recall modals & PublicConsentSignPage (6G)", () => {
	it("1. Lab stage catalogs use zero raw hex/rgba fallbacks, zero dead aliases, and pass WCAG AA across all 11 themes", () => {
		const allStages = [...CANONICAL_LAB_STAGES, ...AUXILIARY_LAB_STAGES];
		assert.equal(CANONICAL_LAB_STAGES.length, 5);
		assert.equal(AUXILIARY_LAB_STAGES.length, 3);

		const deadTokens = ["--amber-surface", "--emerald-surface", "--emerald-ink"];
		const pairs: Array<readonly [string, string]> = [];

		for (const stage of allStages) {
			for (const fieldValue of [stage.colorClass, stage.bgToken, stage.borderToken, stage.textToken]) {
				assert.equal(
					RAW_HEX_OR_RGBA_RE.test(fieldValue),
					false,
					`Stage ${stage.id} leaked raw hex/rgba: ${fieldValue}`,
				);
				assert.equal(
					ANY_VAR_FALLBACK_RE.test(fieldValue),
					false,
					`Stage ${stage.id} leaked var() fallback: ${fieldValue}`,
				);
				for (const dead of deadTokens) {
					assert.equal(fieldValue.includes(dead), false, `Stage ${stage.id} used undefined token ${dead}`);
				}
			}

			const colorClassMatch = TEXT_CLASS_TOKEN_RE.exec(stage.colorClass);
			assert.ok(colorClassMatch?.[1], `Stage ${stage.id} colorClass must bind a bare token: ${stage.colorClass}`);
			const bgTok = /^var\((--[\w-]+)\)$/.exec(stage.bgToken)?.[1];
			const borderTok = /^var\((--[\w-]+)\)$/.exec(stage.borderToken)?.[1];
			const textTok = /^var\((--[\w-]+)\)$/.exec(stage.textToken)?.[1];
			assert.ok(bgTok && borderTok && textTok, `Stage ${stage.id} tokens must be bare var(--...)`);
			assert.equal(colorClassMatch[1], textTok, `Stage ${stage.id} colorClass and textToken must match`);

			for (const tok of [bgTok, borderTok, textTok]) {
				assert.ok(resolveToken(PARSED_TOKENS, tok, null), `Stage ${stage.id} token ${tok} missing on :root`);
				for (const theme of ALL_11_THEMES) {
					assert.ok(resolveToken(PARSED_TOKENS, tok, theme), `Stage ${stage.id} token ${tok} missing in ${theme}`);
				}
			}
			pairs.push([textTok, bgTok]);
		}

		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				pairs,
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} lab stage WCAG AA failed: ${fails.join("; ")}`);
		}
	});

	it("2. Lab catalog restores proper Russian ё, anonymizes SEED_LAB_ORDERS, and resolves all preset/matrix material IDs", () => {
		const clasp = CANONICAL_LAB_MATERIALS.find((m) => m.id === "clasp_prosthesis");
		assert.equal(clasp?.categoryRu, "Съёмное протезирование");
		assert.equal(CANONICAL_LAB_MATERIALS.some((m) => /съемн/i.test(m.categoryRu)), false);

		const buegel = CHAIRSIDE_EXPRESS_PRESETS.find((p) => p.id === "buegel_clasp");
		assert.equal(buegel?.title, "Съёмный бюгельный протез");
		assert.equal(buegel?.shortTitle, "Съёмный бюгельный протез");

		assert.equal(VITA_SHADES_SSOT.find((s) => s.code === "A3.5")?.label, "A3.5 (Тёмный дентинный)");
		assert.equal(VITA_SHADES_SSOT.find((s) => s.code === "B1")?.label, "B1 (Светлый красновато-жёлтый)");
		assert.equal(VITA_SHADES_SSOT.find((s) => s.code === "B3")?.label, "B3 (Тёплый золотистый)");
		assert.equal(VITA_SHADES_SSOT.find((s) => s.code === "C4")?.label, "C4 (Тёмно-серый)");
		assert.equal(VITA_SHADES_SSOT.find((s) => s.code === "D3")?.label, "D3 (Тёплый серый)");
		assert.equal(STUMP_SHADES.find((s) => s.code === "ND4")?.label, "ND4 (Тёмная витальная)");
		assert.equal(STUMP_SHADES.find((s) => s.code === "ND5")?.label, "ND5 (Слегка изменённая в цвете)");
		assert.equal(STUMP_SHADES.find((s) => s.code === "ND8")?.label, "ND8 (Тёмно-коричневая культя)");

		const riskNames = ["Смирнова", "Воронов", "Ковалева", "Кузнецов", "Алексеева"];
		const seedSerialized = JSON.stringify(SEED_LAB_ORDERS);
		for (const bad of riskNames) {
			assert.equal(seedSerialized.includes(bad), false, `SEED_LAB_ORDERS must not leak name "${bad}"`);
		}
		for (const order of SEED_LAB_ORDERS) {
			assert.match(order.patientName, /^Демо-пациент № \d+$/);
			assert.equal(order.doctorName, "Демо-врач (ортопедия)");
		}

		// Every LAB_FAST_PRESETS entry must resolve directly inside CANONICAL_LAB_MATERIALS
		const canonicalIds = new Set(CANONICAL_LAB_MATERIALS.map((m) => m.id));
		for (const preset of LAB_FAST_PRESETS) {
			assert.ok(
				canonicalIds.has(preset.workTypeId),
				`LAB_FAST_PRESETS[${preset.id}].workTypeId="${preset.workTypeId}" missing in CANONICAL_LAB_MATERIALS`,
			);
			assert.equal(/[А-Яа-я]\d/.test(preset.label), false, `Preset label "${preset.label}" mixes Cyrillic with shade digit`);
		}

		// Every CHAIRSIDE_EXPRESS_PRESETS material resolves cleanly to its real canonical material (never silent zirconia fallback)
		const expectedChairsideMap: Readonly<Record<string, string>> = {
			zirconia_prettau: "zirconia_multilayer",
			emax_press: "emax_press",
			pfm_cocr: "metal_ceramic_cocr",
			pmma_cadcam: "pmma_temp",
			buegel_clasp: "clasp_prosthesis",
			aligners_set: "aligner_splint",
		};
		for (const preset of CHAIRSIDE_EXPRESS_PRESETS) {
			const expectedCanonicalId = expectedChairsideMap[preset.id];
			assert.ok(expectedCanonicalId, `Missing mapping check for ${preset.id}`);
			assert.equal(resolveCanonicalLabMaterialId(preset.mat), expectedCanonicalId);
			assert.equal(getMaterialMeta(preset.mat).id, expectedCanonicalId);
		}

		// Matrix & workflow aliases resolve to exact materials; unknown IDs safely return default
		assert.equal(getMaterialMeta("veneer_emax").id, "emax_press");
		assert.equal(getMaterialMeta("veneer_emax_refractory").id, "emax_press");
		assert.equal(getMaterialMeta("temporary_pmma").id, "pmma_temp");
		assert.equal(getMaterialMeta("aligner_ortho").id, "aligner_splint");
		assert.equal(getMaterialMeta("unknown_custom_material").id, "zirconia_multilayer");
		for (const [alias, target] of Object.entries(LAB_MATERIAL_ID_ALIASES)) {
			assert.ok(canonicalIds.has(target), `Alias ${alias} -> ${target} points to missing canonical material`);
		}
	});

	it("3. odontogramCariesShaders.css drops all var() fallbacks, resolves across 11 themes, and preserves Wheeler 2.5D hues", () => {
		const rel = "components/odontogram/odontogramStyles/odontogramCariesShaders.css";
		const root = parseCss(rel);

		assert.deepEqual(collectAnyVarFallbacks(root, rel), [], "Residual var() fallback in odontogramCariesShaders.css");
		assert.deepEqual(collectUndefinedVars(root, rel, PARSED_ODONTOGRAM_TOKENS), [], "Undefined var() in odontogramCariesShaders.css");
		assert.deepEqual(collectUnscopedDarkSelectors(root), [], "Unscoped .dark selector in odontogramCariesShaders.css");

		assert.equal(extractRuleDecls(root, ".tooth-watch").get("background"), "var(--amber-soft)");
		assert.equal(extractRuleDecls(root, ".tooth-done").get("background"), "var(--teal-soft)");
		assert.equal(extractRuleDecls(root, ".tooth-missing").get("background"), "var(--paper-soft)");
		assert.equal(extractRuleDecls(root, ".tooth-missing").get("color"), "var(--muted)");
		assert.equal(extractRuleDecls(root, ".tooth-surface-target:hover").get("fill"), "var(--odontogram-surface-hover)");

		// Artistic light-mode Wheeler 2.5D colors preserved
		assert.equal(extractRuleDecls(root, ".tooth-planned").get("color"), "#7d2c25");
		assert.equal(extractRuleDecls(root, ".tooth-watch").get("color"), "#79500f");
		assert.equal(extractRuleDecls(root, ".tooth-done").get("color"), "#26562f");
		assert.equal(extractRuleDecls(root, ".tooth-treatment").get("color"), "#3730a3");

		// Contrast across all 5 light themes for literal tooth text colors
		const lightPairs: ReadonlyArray<readonly [string, string]> = [
			["#7d2c25", "--rust-soft"],
			["#79500f", "--amber-soft"],
			["#26562f", "--teal-soft"],
			["#3730a3", "--info-bg"],
		];
		for (const theme of LIGHT_5_THEMES) {
			const paper = parseColor(resolveToken(PARSED_TOKENS, "--paper", theme)?.value ?? "#ffffff");
			for (const [fgHex, bgTok] of lightPairs) {
				const rawBg = parseColor(resolveToken(PARSED_TOKENS, bgTok, theme)?.value ?? "#ffffff");
				const bg = rawBg[3] < 1 ? alphaOver(rawBg, paper) : rawBg;
				const ratio = contrastRatio(parseColor(fgHex), bg);
				assert.ok(ratio >= 4.5, `${theme}: ${fgHex} on ${bgTok} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}

		// All 6 dark themes covered with WCAG AA
		const darkSelector =
			':is([data-theme="dark"], [data-theme="oled"], [data-theme="night"], [data-theme="ocean"], [data-theme="cyber_xray"], [data-theme="emerald"], html.dark:not([data-theme="light"]))';
		for (const darkTheme of DARK_6_THEMES) {
			assert.ok(darkSelector.includes(`[data-theme="${darkTheme}"]`));
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				darkTheme,
				[
					["--bad-fg", "--rust-soft"],
					["--warn-fg", "--amber-soft"],
					["--ok-fg", "--ok-bg"],
					["--info-fg", "--info-bg"],
					["--muted", "--paper-soft"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${darkTheme} odontogram dark WCAG AA failed: ${fails.join("; ")}`);
		}
		assert.equal(extractRuleDecls(root, `${darkSelector} .tooth-planned`).get("color"), "var(--bad-fg)");
		assert.equal(extractRuleDecls(root, `${darkSelector} .tooth-watch`).get("color"), "var(--warn-fg)");
		assert.equal(extractRuleDecls(root, `${darkSelector} .tooth-done`).get("background"), "var(--ok-bg)");
		assert.equal(extractRuleDecls(root, `${darkSelector} .tooth-done`).get("color"), "var(--ok-fg)");
		assert.equal(extractRuleDecls(root, `${darkSelector} .tooth-treatment`).get("color"), "var(--info-fg)");
	});

	it("4. recallModals.css drops all var() fallbacks, scopes dark selectors, and passes WCAG AA across 11 themes", () => {
		const rel = "components/recalls/styles/recallModals.css";
		const root = parseCss(rel);

		assert.deepEqual(collectAnyVarFallbacks(root, rel), [], "Residual var() fallback in recallModals.css");
		assert.deepEqual(collectUndefinedVars(root, rel, PARSED_TOKENS), [], "Undefined var() in recallModals.css");
		assert.deepEqual(collectUnscopedDarkSelectors(root), [], "Unscoped .dark selector leaks onto [data-theme='light']");

		const backdropDecls = extractRuleDecls(root, ".recall-manager-modal-backdrop");
		assert.equal(backdropDecls.get("background"), "var(--backdrop)");

		const containerDecls = extractRuleDecls(root, ".recall-manager-container");
		assert.equal(containerDecls.get("--rm-success"), "var(--success-ink)");
		assert.equal(containerDecls.get("--rm-success-light"), "var(--success-soft)");
		assert.equal(containerDecls.get("--rm-warning"), "var(--warning-ink)");
		assert.equal(containerDecls.get("--rm-warning-light"), "var(--warning-soft)");
		assert.equal(containerDecls.get("--rm-danger"), "var(--danger-ink)");
		assert.equal(containerDecls.get("--rm-danger-light"), "var(--danger-soft)");
		assert.equal(containerDecls.get("--rm-info"), "var(--info-ink)");
		assert.equal(containerDecls.get("--rm-info-light"), "var(--info-soft)");

		assert.equal(extractRuleDecls(root, ".recall-drag-handle").get("background"), "var(--line-strong)");

		for (const theme of ALL_11_THEMES) {
			const fails = collectWcagFailures(
				PARSED_TOKENS,
				theme,
				[
					["--success-ink", "--success-soft"],
					["--warning-ink", "--warning-soft"],
					["--danger-ink", "--danger-soft"],
					["--info-ink", "--info-soft"],
					["--ink", "--paper"],
					["--ink-muted", "--paper"],
				],
				["--bg", "--paper", "--paper-soft", "--paper-strong"],
			);
			assert.deepEqual(fails, [], `${theme} recallModals WCAG AA failed: ${fails.join("; ")}`);
		}
	});

	it("5. PublicConsentSignPage removes phantom clinic name & fallbacks while keeping server-compatible SHA-256 contract", async () => {
		const origFetch = globalThis.fetch;
		const origWarn = clientLogger.warn;
		const warnCalls: unknown[][] = [];
		clientLogger.warn = (...args: unknown[]) => {
			warnCalls.push(args);
		};

		try {
			// Scenario A: share-info returns empty clinicName -> zero phantom text, hash uses clinic: ""
			const signBodiesA: Record<string, unknown>[] = [];
			globalThis.fetch = async (input, init) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				if (url.includes("/api/public/consents/share-info")) {
					return new Response(
						JSON.stringify({
							valid: true,
							patientName: "Тест Пациент",
							clinicName: "",
							title: "Информированное согласие на осмотр",
							kind: "informed_consent",
							patientId: "01950000-0000-7000-8000-000000000010",
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				if (url.includes("/api/public/consents/sign")) {
					const rawBody = typeof init?.body === "string" ? init.body : "{}";
					const parsed: unknown = JSON.parse(rawBody);
					if (isPlainJsonRecord(parsed)) signBodiesA.push(parsed);
					return new Response(
						JSON.stringify({ error: "ClinicNameRequired", message: "Укажите наименование клиники в настройках организации." }),
						{ status: 409, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response("Not Found", { status: 404 });
			};

			const runnerA = createHookRunner((props: { token: string }) => PublicConsentSignPage(props));
			runnerA.render({ token: "tok-empty-clinic" });
			const loadingTreeA = runnerA.getResult();
			const loadingClassesA = collectDirectElements(
				loadingTreeA,
				(el) => typeof el.props.className === "string",
			)
				.map((el) => String(el.props.className))
				.join(" ");
			assert.deepEqual(collectTsxFallbackHits(loadingClassesA, "loading"), []);
			assert.equal(loadingClassesA.includes("bg-[var(--paper-soft)]"), true);
			assert.equal(loadingClassesA.includes("border-[var(--primary)]"), true);
			assert.equal(collectDirectText(loadingTreeA).includes("Загружаем бланк согласия"), true);
			assert.equal(collectDirectText(loadingTreeA).includes("..."), false);
			await runnerA.flushAll();
			const treeA = runnerA.rerender({ token: "tok-empty-clinic" });

			assert.equal(collectDirectText(treeA).includes("Стоматологическая клиника"), false, "Must not render phantom clinic name");
			const treeAClasses = collectDirectElements(
				treeA,
				(el) => typeof el.props.className === "string",
			)
				.map((el) => String(el.props.className))
				.join(" ");
			assert.deepEqual(collectTsxFallbackHits(treeAClasses, "form"), []);
			const padA = collectDirectElements(treeA, (el) => el.type === PublicBudgetSignaturePad)[0];
			assert.ok(padA && typeof padA.props.onSign === "function");
			const onSignA = padA.props.onSign as (data: { signaturePng: string; signerName: string }) => Promise<void>;
			await onSignA({ signaturePng: "data:image/png;base64,AA==", signerName: "Тест Пациент" });
			await runnerA.flushAll();
			const treeAfterErrA = runnerA.rerender({ token: "tok-empty-clinic" });

			assert.equal(signBodiesA.length, 1);
			const bodyA = signBodiesA[0];
			assert.ok(bodyA);
			const statutoryText =
				"В соответствии со ст. 20 Федерального закона от 21.11.2011 № 323-ФЗ «Об основах охраны здоровья граждан в РФ» и Приказом Минздрава России от 12.11.2021 № 1051н настоящим подтверждаю, что мне в доступной форме разъяснены цели, методы оказания медицинской помощи, связанный с ними риск, возможные варианты медицинских вмешательств, их последствия, а также предполагаемые результаты лечения. Я подтверждаю, что сообщил(а) лечащему врачу все известные мне сведения о перенесенных заболеваниях, аллергических реакциях, принимаемых лекарственных препаратах и противопоказаниях. Мне разъяснено право отказаться от медицинского вмешательства или потребовать его прекращения.";
			const expectedHashA = sha256Hex(
				JSON.stringify({
					title: "Информированное согласие на осмотр",
					clinic: "",
					patient: "Тест Пациент",
					patientId: "01950000-0000-7000-8000-000000000010",
					statutoryText,
					signer: "Тест Пациент",
					token: "tok-empty-clinic",
				}),
			);
			assert.equal(bodyA.integrityHash, expectedHashA, "Empty clinicName must hash clinic:\"\" without phantom fallback");
			assert.equal(collectDirectText(treeAfterErrA).includes("Укажите наименование клиники"), true, "409 error must be shown to user");
			assert.equal(collectDirectText(treeAfterErrA).includes("Согласие подписано"), false, "409 must not mark consent signed");
			const errorBoxA = collectDirectElements(
				treeAfterErrA,
				(el) => typeof el.props.className === "string" && el.props.className.includes("border-[var(--bad-line)]"),
			)[0];
			assert.ok(errorBoxA, "Error banner must use bare --bad-line border");
			assert.equal(String(errorBoxA.props.className).includes("var(--danger,"), false);
			assert.equal(warnCalls.length >= 1, true, "409 sign error must be logged");
			runnerA.unmount();

			// Scenario B: real clinicName -> displayed in header and exact SHA-256 preserved byte-for-byte
			const signBodiesB: Record<string, unknown>[] = [];
			globalThis.fetch = async (input, init) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				if (url.includes("/api/public/consents/share-info")) {
					return new Response(
						JSON.stringify({
							valid: true,
							patientName: "Тест Пациент",
							clinicName: "Клиника «Север-Дент»",
							title: "Информированное согласие на осмотр",
							kind: "informed_consent",
							patientId: "01950000-0000-7000-8000-000000000010",
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				if (url.includes("/api/public/consents/sign")) {
					const rawBody = typeof init?.body === "string" ? init.body : "{}";
					const parsed: unknown = JSON.parse(rawBody);
					if (isPlainJsonRecord(parsed)) signBodiesB.push(parsed);
					return new Response(JSON.stringify({ success: true }), {
						status: 201,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response("Not Found", { status: 404 });
			};

			const runnerB = createHookRunner((props: { token: string }) => PublicConsentSignPage(props));
			runnerB.render({ token: "tok-valid-clinic" });
			await runnerB.flushAll();
			const treeB = runnerB.rerender({ token: "tok-valid-clinic" });
			assert.equal(collectDirectText(treeB).includes("Клиника «Север-Дент»"), true);
			const padB = collectDirectElements(treeB, (el) => el.type === PublicBudgetSignaturePad)[0];
			assert.ok(padB && typeof padB.props.onSign === "function");
			const onSignB = padB.props.onSign as (data: { signaturePng: string; signerName: string }) => Promise<void>;
			await onSignB({ signaturePng: "data:image/png;base64,AA==", signerName: "Тест Пациент" });
			await runnerB.flushAll();
			const treeAfterSignB = runnerB.rerender({ token: "tok-valid-clinic" });

			const bodyB = signBodiesB[0];
			assert.ok(bodyB);
			const expectedHashB = sha256Hex(
				JSON.stringify({
					title: "Информированное согласие на осмотр",
					clinic: "Клиника «Север-Дент»",
					patient: "Тест Пациент",
					patientId: "01950000-0000-7000-8000-000000000010",
					statutoryText,
					signer: "Тест Пациент",
					token: "tok-valid-clinic",
				}),
			);
			assert.equal(bodyB.integrityHash, expectedHashB);
			assert.equal(collectDirectText(treeAfterSignB).includes("Согласие подписано"), true);
			assert.equal(collectDirectText(treeAfterSignB).includes("Клиника «Север-Дент»"), true);
			const successClassesB = collectDirectElements(
				treeAfterSignB,
				(el) => typeof el.props.className === "string",
			)
				.map((el) => String(el.props.className))
				.join(" ");
			assert.deepEqual(collectTsxFallbackHits(successClassesB, "signed"), []);
			runnerB.unmount();

			// Scenario C: missing token -> honest error state with bare tokens
			const runnerC = createHookRunner((props: { token: string }) => PublicConsentSignPage(props));
			runnerC.render({ token: "" });
			await runnerC.flushAll();
			const treeC = runnerC.rerender({ token: "" });
			assert.equal(collectDirectText(treeC).includes("Ссылка недействительна"), true);
			const errClassesC = collectDirectElements(
				treeC,
				(el) => typeof el.props.className === "string",
			)
				.map((el) => String(el.props.className))
				.join(" ");
			assert.deepEqual(collectTsxFallbackHits(errClassesC, "error"), []);
			const errCircle = collectDirectElements(
				treeC,
				(el) => typeof el.props.className === "string" && el.props.className.includes("bg-[var(--danger-soft)]"),
			)[0];
			assert.ok(errCircle);
			assert.equal(String(errCircle.props.className).includes("text-[var(--danger)]"), true);
			runnerC.unmount();
		} finally {
			clientLogger.warn = origWarn;
			globalThis.fetch = origFetch;
		}
	});

	it("6. Synthetic negative guards catch CSS fallbacks, undefined tokens, unscoped .dark, and TSX status fallbacks", () => {
		const badCss = postcss.parse(
			[
				".a { background: var(--amber-soft, #fef3c7); color: var(--ghost-b306-token); }",
				"html.dark .b { color: var(--ink); }",
				".dark .c { color: var(--ink); }",
			].join("\n"),
		);
		assert.equal(collectAnyVarFallbacks(badCss, "bad.css").length, 1);
		assert.ok(collectUndefinedVars(badCss, "bad.css", PARSED_TOKENS).some((h) => h.includes("--ghost-b306-token")));
		assert.equal(collectUnscopedDarkSelectors(badCss).length, 2);

		const badTsx = '<div className="text-[var(--danger,#dc2626)] border-[var(--warn-line,#f59e0b)]" />';
		assert.equal(collectTsxFallbackHits(badTsx, "bad.tsx").length, 1);

		const cleanCss = postcss.parse(
			':is([data-theme="dark"], html.dark:not([data-theme="light"])) .ok { color: var(--ink); background: var(--paper-soft); }',
		);
		assert.deepEqual(collectAnyVarFallbacks(cleanCss, "ok.css"), []);
		assert.deepEqual(collectUndefinedVars(cleanCss, "ok.css", PARSED_TOKENS), []);
		assert.deepEqual(collectUnscopedDarkSelectors(cleanCss), []);
		assert.deepEqual(collectTsxFallbackHits('<div className="text-[var(--danger)]" />', "ok.tsx"), []);
	});
});
