/**
 * apps/web/src/tests/batch391OdontogramEmeraldZeroPediatricVarZero6G.test.tsx
 *
 * 6G behavioral + 12-theme (13 CSS selector blocks) WCAG 2.1 AA suite for Batch391:
 * 1. LiveInvoiceDiscountToolbar, Tooth46ProstheticBar, Tooth46CariesBar, and OdontogramPrintTable
 *    have zero raw `emerald-600`/`amber-600` + `text-white` fills and preserve mobile >=44px + A4 print.
 * 2. Entire `components/pediatric/**` directory has zero `var(--*, var(--*))` nested token fallbacks;
 *    FranklStrategiesCard, PediatricSedationControls, and FRANKL_EXPRESS_ITEMS render bare semantic tokens.
 * 3. All 17 `TOOTH_STATE_ACTIONS` entries use 12-theme semantic tokens with distinct clinical styling
 *    across caries/pulpitis/periodontitis/calculus/restorations/prosthetics/implants/missing/retained.
 * 4. Exact WCAG 2.1 AA (>= 4.5:1) proof across all 13 selector blocks from `01-tokens.css`
 *    plus `odontogramThemeTokens.css` and `odontogramThemePalette.css`, with negative proofs for
 *    legacy `emerald-600`/`amber-600` white text and `cyber_xray` `--bad-fg` on `--warn-bg`.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { getFranklDefinition } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LiveInvoiceDiscountToolbar } from "../components/odontogram/LiveInvoiceDiscountToolbar.js";
import { Tooth46CariesBar } from "../components/odontogram/gate0/Tooth46CariesBar.js";
import { Tooth46ProstheticBar } from "../components/odontogram/gate0/Tooth46ProstheticBar.js";
import { DEFAULT_TOOTH46_LAYERS } from "../components/odontogram/gate0/tooth46Types.js";
import { TOOTH_STATE_ACTIONS } from "../components/odontogram/odontogramModuleConstants.js";
import { OdontogramPrintTable } from "../components/odontogram/print/OdontogramPrintTable.js";
import { FranklStrategiesCard } from "../components/pediatric/frankl/FranklStrategiesCard.js";
import { PediatricSedationControls } from "../components/pediatric/protocolWidget/PediatricSedationControls.js";
import { FRANKL_EXPRESS_ITEMS } from "../components/pediatric/protocolWidget/constants.js";
import { contrastRatio, parseColor, type Rgba } from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PEDIATRIC_DIR = path.join(WEB_SRC, "components/pediatric");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const ODONTO_THEME_CSS = [
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemeTokens.css"), "utf8"),
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemePalette.css"), "utf8"),
]
	.join("\n")
	.replace(/(?<!:root)\[data-theme="([^"]+)"\]/g, ':root[data-theme="$1"]');

const NESTED_VAR_RE = /var\(\s*--[\w-]+\s*,\s*var\(/;
const RAW_EMERALD_AMBER_600_RE = /\b(?:!)?(?:bg|text|border)-(?:emerald|amber)-600\b/;
const RAW_ACTION_PALETTE_RE = /\b(?:rose|blue|amber|slate|indigo|sky|purple)-\d{2,3}\b/;
const noop = () => {};

function collectPediatricNestedVarHits(dir: string, acc: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "__tests__") continue;
			collectPediatricNestedVarHits(full, acc);
		} else if (entry.isFile() && /\.(?:tsx?|css)$/.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)) {
			const content = readFileSync(full, "utf8");
			if (NESTED_VAR_RE.test(content)) {
				acc.push(path.relative(PEDIATRIC_DIR, full).replace(/\\/g, "/"));
			}
		}
	}
	return acc;
}

const PEDIATRIC_NESTED_VAR_HITS: readonly string[] = collectPediatricNestedVarHits(PEDIATRIC_DIR);

const ALL_13_SELECTORS = [
	":root",
	':root[data-theme="light"]',
	':root[data-theme="dark"]',
	"html.dark:not([data-theme])",
	':root[data-theme="night"]',
	':root[data-theme="oled"]',
	':root[data-theme="calm_teal"]',
	':root[data-theme="contrast"]',
	':root[data-theme="sakura"]',
	':root[data-theme="ocean"]',
	':root[data-theme="emerald"]',
	':root[data-theme="cyber_xray"]',
	':root[data-theme="warm_sand"]',
] as const;

type TokenMap = Record<string, string>;

function parseAllSelectors(css: string): { root: TokenMap; bySelector: Record<string, TokenMap> } {
	const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
	const root: TokenMap = {};
	const bySelector: Record<string, TokenMap> = {};
	for (const match of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		const selList = match[1]?.trim() ?? "";
		const body = match[2] ?? "";
		const decls: TokenMap = {};
		for (const chunk of body.split(";")) {
			const colon = chunk.indexOf(":");
			if (colon < 0) continue;
			const key = chunk.slice(0, colon).trim();
			const val = chunk.slice(colon + 1).trim();
			if (key.startsWith("--") && val.length > 0) decls[key] = val;
		}
		for (const sel of selList.split(",").map((s) => s.trim())) {
			if (sel === ":root") {
				Object.assign(root, decls);
			} else {
				bySelector[sel] = { ...(bySelector[sel] ?? {}), ...decls };
			}
		}
	}
	return { root, bySelector };
}

const PARSED_ALL = parseAllSelectors(`${TOKENS_CSS}\n${ODONTO_THEME_CSS}`);

function resolveForSelector(token: string, selector: string, depth = 0): string {
	assert.ok(depth <= 10, `Circular CSS token ref on ${token} in ${selector}`);
	const raw = (selector !== ":root" ? PARSED_ALL.bySelector[selector]?.[token] : undefined) ?? PARSED_ALL.root[token];
	assert.ok(raw, `Missing token ${token} in ${selector}`);
	const vm = /^var\(\s*(--[\w-]+)(?:\s*,\s*([^)]+))?\s*\)$/.exec(raw);
	if (vm && vm[1]) {
		return resolveForSelector(vm[1], selector, depth + 1);
	}
	return raw;
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

describe("Batch391: Odontogram emerald/amber-600 zero, Pediatric nested var zero & TOOTH_STATE_ACTIONS 12-theme AA (6G)", () => {
	it("1. LiveInvoiceDiscountToolbar emits semantic --ok-* for 100% warranty discount with >=44px mobile target", () => {
		const selected100 = renderToStaticMarkup(
			React.createElement(LiveInvoiceDiscountToolbar, {
				discountPercent: 100,
				isDiscountCustom: false,
				onSetQuickDiscount: noop,
			}),
		);
		assert.equal(RAW_EMERALD_AMBER_600_RE.test(selected100), false);
		assert.equal(selected100.includes("!text-white"), false);
		assert.ok(selected100.includes("!bg-[var(--ok-bg)] !text-[var(--ok-fg)] !border-[var(--ok-border)]"));
		assert.ok(selected100.includes('aria-pressed="true"'));
		assert.ok(selected100.includes("max-md:min-h-[44px]"));
		assert.ok(selected100.includes("100% (Гарантия)"));

		const selected10 = renderToStaticMarkup(
			React.createElement(LiveInvoiceDiscountToolbar, {
				discountPercent: 10,
				isDiscountCustom: false,
				onSetQuickDiscount: noop,
			}),
		);
		assert.ok(selected10.includes("!bg-[var(--teal-surface)] !border-[var(--primary)] !text-[var(--primary-text)]"));
		assert.equal(selected10.includes("!bg-[var(--ok-bg)]"), false);

		const custom100 = renderToStaticMarkup(
			React.createElement(LiveInvoiceDiscountToolbar, {
				discountPercent: 100,
				isDiscountCustom: true,
				onSetQuickDiscount: noop,
			}),
		);
		assert.equal(custom100.includes("!bg-[var(--ok-bg)]"), false, "Custom discount must not highlight 100% preset");
	});

	it("2. Tooth46ProstheticBar & Tooth46CariesBar replace emerald/amber-600 white text with AA semantic tokens", () => {
		const hiddenProsth = renderToStaticMarkup(
			React.createElement(Tooth46ProstheticBar, {
				layers: { ...DEFAULT_TOOTH46_LAYERS, zirconiaCrown: false, composite: false },
			}),
		);
		assert.equal(hiddenProsth, "");

		const intactProsth = renderToStaticMarkup(
			React.createElement(Tooth46ProstheticBar, {
				layers: {
					...DEFAULT_TOOTH46_LAYERS,
					zirconiaCrown: true,
					crownMaterial: "emax",
					crownCondition: "intact",
					composite: true,
					compositeCondition: "intact",
				},
			}),
		);
		assert.equal(RAW_EMERALD_AMBER_600_RE.test(intactProsth), false);
		assert.equal(intactProsth.includes("!text-white"), false);
		assert.ok(intactProsth.includes("Пресс-керамика"));
		assert.ok(intactProsth.includes("!bg-[var(--warn-bg)] !text-[var(--warn-fg)] !border-[var(--warn-fg)]"));
		assert.ok(intactProsth.includes('aria-pressed="true"'));
		assert.equal(
			(intactProsth.match(/!bg-\[var\(--ok-bg\)\] !text-\[var\(--ok-fg\)\] !border-\[var\(--ok-border\)\]/g) ?? []).length,
			2,
			"Both intact crown and composite buttons must emit --ok-* tokens",
		);

		const defectiveProsth = renderToStaticMarkup(
			React.createElement(Tooth46ProstheticBar, {
				layers: {
					...DEFAULT_TOOTH46_LAYERS,
					zirconiaCrown: true,
					crownCondition: "defective",
					composite: true,
					compositeCondition: "defective",
				},
			}),
		);
		assert.equal(defectiveProsth.includes("!bg-[var(--ok-bg)]"), false);
		assert.ok(defectiveProsth.includes("Несостоятельная (скол)"));
		assert.ok(defectiveProsth.includes("Несостоятельная (вторичный кариес)"));

		const hiddenCaries = renderToStaticMarkup(
			React.createElement(Tooth46CariesBar, {
				layers: { ...DEFAULT_TOOTH46_LAYERS, caries: false },
			}),
		);
		assert.equal(hiddenCaries, "");

		const anteriorCaries = renderToStaticMarkup(
			React.createElement(Tooth46CariesBar, {
				toothNumber: 11,
				layers: { ...DEFAULT_TOOTH46_LAYERS, caries: true, cariesType: "class3", cariesDepth: "profunda" },
			}),
		);
		assert.equal(RAW_EMERALD_AMBER_600_RE.test(anteriorCaries), false);
		assert.ok(anteriorCaries.includes("!bg-[var(--warn-bg)] !text-[var(--warn-fg)] !border-[var(--warn-fg)]"));
		assert.ok(anteriorCaries.includes('aria-pressed="true"'));
		assert.ok(anteriorCaries.includes("max-md:min-w-[44px]"));
		assert.ok(anteriorCaries.includes("min-h-[44px]"));
		assert.ok(anteriorCaries.includes('data-caries-class="III"'));
	});

	it("3. OdontogramPrintTable preserves A4 print semantics with zero bg-emerald-600", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(OdontogramPrintTable, { teethData: [{ toothNumber: 11, state: "Healthy" }] }),
		);
		assert.equal(RAW_EMERALD_AMBER_600_RE.test(emptyHtml), false);
		assert.ok(emptyHtml.includes("bg-[var(--ok-fg)] print:bg-emerald-700"));
		assert.ok(emptyHtml.includes("print:border-slate-400"));
		assert.ok(emptyHtml.includes("Все зубы зубного ряда интактны"));

		const populatedHtml = renderToStaticMarkup(
			React.createElement(OdontogramPrintTable, {
				teethData: [{ toothNumber: 46, state: "Caries", surfaces: ["O", "D"] }],
			}),
		);
		assert.equal(RAW_EMERALD_AMBER_600_RE.test(populatedHtml), false);
		assert.ok(populatedHtml.includes("46"));
		assert.ok(populatedHtml.includes("O, D"));
	});

	it("4. Entire components/pediatric/** has zero var(--*, var(--*)) fallbacks and renders bare semantic tokens", () => {
		assert.deepEqual(
			PEDIATRIC_NESTED_VAR_HITS,
			[],
			`Residual nested var(--*, var(--*)) in pediatric: ${PEDIATRIC_NESTED_VAR_HITS.join(", ")}`,
		);

		const frankl4 = renderToStaticMarkup(
			React.createElement(FranklStrategiesCard, {
				rating: 4,
				activeDef: getFranklDefinition(4),
				onChange: noop,
			}),
		);
		// FranklStrategiesCard's own JSX has zero nested fallbacks; inline activeDef.badgeBorder comes from
		// out-of-scope stop-zone packages/shared/src/clinical/pediatric/franklScale.ts:45,67,110.
		const franklOwnMarkup = frankl4.slice(frankl4.indexOf('data-testid="frankl-one-click-btn"'));
		assert.equal(NESTED_VAR_RE.test(franklOwnMarkup), false, "FranklStrategiesCard own markup must have zero nested var");
		assert.ok(frankl4.includes("border-[var(--success-line)] text-[var(--success-ink)]"));
		assert.ok(frankl4.includes("Применено"));
		assert.equal(
			NESTED_VAR_RE.test(getFranklDefinition(4).badgeBorder),
			true,
			"Upstream franklScale.ts:110 still carries nested fallback (documented in Blast-Radius for L1)",
		);

		const frankl2 = renderToStaticMarkup(
			React.createElement(FranklStrategiesCard, {
				rating: 2,
				activeDef: getFranklDefinition(2),
				onChange: noop,
			}),
		);
		assert.equal(frankl2.includes("Применено"), false);
		assert.ok(frankl2.includes("Выбрать"));

		const sedationSafe = renderToStaticMarkup(
			React.createElement(PediatricSedationControls, {
				sedation: {
					enabled: true,
					gasRatioN2O: 30,
					gasRatioO2: 70,
					spO2Percent: 98,
					pulseBpm: 90,
					durationMinutes: 20,
					postOxygenationMinutes: 5,
				},
				onSedationChange: noop,
			}),
		);
		assert.equal(NESTED_VAR_RE.test(sedationSafe), false);
		assert.ok(sedationSafe.includes("text-[var(--success-ink)]"));
		assert.ok(sedationSafe.includes("SpO2 &gt;= 95%"));

		const sedationLow = renderToStaticMarkup(
			React.createElement(PediatricSedationControls, {
				sedation: {
					enabled: true,
					gasRatioN2O: 50,
					gasRatioO2: 50,
					spO2Percent: 92,
					pulseBpm: 112,
					durationMinutes: 25,
					postOxygenationMinutes: 5,
				},
				onSedationChange: noop,
			}),
		);
		assert.ok(sedationLow.includes("text-[var(--danger)]"));
		assert.ok(sedationLow.includes("Сатурация &lt; 95%"));

		for (const item of FRANKL_EXPRESS_ITEMS) {
			assert.equal(NESTED_VAR_RE.test(item.activeClass), false, `Frankl ${item.rating} activeClass nested var`);
			assert.equal(NESTED_VAR_RE.test(item.badgeClass), false, `Frankl ${item.rating} badgeClass nested var`);
		}
		assert.ok(FRANKL_EXPRESS_ITEMS[0].activeClass.includes("text-[var(--danger-ink)]"));
		assert.ok(FRANKL_EXPRESS_ITEMS[1].activeClass.includes("text-[var(--warning-ink)]"));
		assert.ok(FRANKL_EXPRESS_ITEMS[3].activeClass.includes("text-[var(--success-ink)]"));
	});

	it("5. TOOTH_STATE_ACTIONS covers all 18 distinct clinical states using only 12-theme semantic tokens", () => {
		assert.equal(TOOTH_STATE_ACTIONS.length, 18);
		const seenStates = new Set<string>();
		const classByState = new Map<string, string>();
		for (const action of TOOTH_STATE_ACTIONS) {
			assert.equal(seenStates.has(action.state), false, `Duplicate TOOTH_STATE_ACTIONS state: ${action.state}`);
			seenStates.add(action.state);
			classByState.set(action.state, action.className);
			assert.equal(
				RAW_ACTION_PALETTE_RE.test(action.className),
				false,
				`${action.state} leaked raw Tailwind palette class: ${action.className}`,
			);
			assert.ok(action.className.includes("bg-[var(--"), `${action.state} missing semantic bg token`);
			assert.ok(action.className.includes("text-[var(--"), `${action.state} missing semantic text token`);
			assert.ok(action.className.includes("border-[var(--"), `${action.state} missing semantic border token`);
		}

		// Adjacent clinical statuses must stay visually distinct (different border/weight/surface/dash tokens)
		const distinctGroups: readonly (readonly [string, string])[] = [
			["Caries", "Defective_Restoration"],
			["Caries", "Pulpitis"],
			["Pulpitis", "Root"],
			["Caries", "Root"],
			["Periodontitis", "Calculus"],
			["Periodontitis", "Defective_Restoration"],
			["Defective_Restoration", "Calculus"],
			["Filled", "Veneer"],
			["Filled", "Inlay"],
			["Crown", "Bridge"],
			["Crown", "Planned_Crown"],
			["Planned_Crown", "Implant"],
			["Planned_Crown", "Planned_Implant"],
			["Crown", "Implant"],
			["Implant", "Planned_Implant"],
			["Planned_Implant", "Retained"],
			["Healthy", "Missing"],
		];
		for (const [a, b] of distinctGroups) {
			assert.notEqual(
				classByState.get(a),
				classByState.get(b),
				`Clinical states ${a} and ${b} must remain visually distinct`,
			);
		}
		assert.ok(
			classByState.get("Defective_Restoration")?.includes("border-[var(--warn-fg)]/70"),
			"Defective_Restoration must carry crisp warn-fg/70 outline against paper-soft",
		);
	});

	it("6. All Batch391 semantic token pairs pass WCAG 2.1 AA (>= 4.5:1) across all 13 theme selectors", () => {
		// Negative proofs on legacy fills that Batch391 removed
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#059669")) < 4.5, "emerald-600 white must fail AA");
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#d97706")) < 4.5, "amber-600 white must fail AA");
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#047857")) >= 4.5, "emerald-700 print swatch must pass AA");

		const pairs: ReadonlyArray<readonly [string, string, readonly string[]]> = [
			["--ok-fg", "--ok-bg", ["--paper", "--paper-soft", "--paper-strong", "--odontogram-paper", "--odontogram-surface"]],
			["--success-ink", "--success-soft", ["--paper", "--paper-soft", "--paper-strong"]],
			["--warn-fg", "--warn-bg", ["--paper", "--paper-soft", "--paper-strong", "--odontogram-paper", "--odontogram-surface"]],
			["--warning-ink", "--warning-soft", ["--paper", "--paper-soft", "--paper-strong"]],
			["--bad-fg", "--bad-bg", ["--paper", "--paper-soft", "--paper-strong", "--odontogram-paper", "--odontogram-surface"]],
			["--danger-ink", "--danger-soft", ["--paper", "--paper-soft", "--paper-strong"]],
			["--info-fg", "--info-bg", ["--paper", "--paper-soft", "--paper-strong", "--odontogram-paper", "--odontogram-surface"]],
			["--primary-text", "--teal-soft", ["--paper", "--paper-soft", "--paper-strong"]],
			["--primary-text", "--teal-surface", ["--paper", "--paper-soft", "--paper-strong"]],
			["--violet-700", "--violet-50", ["--paper", "--paper-soft", "--paper-strong"]],
			["--warn-fg", "--paper-soft", ["--paper-soft"]],
			["--info-fg", "--paper-soft", ["--paper-soft"]],
			["--primary-text", "--paper-soft", ["--paper-soft"]],
			["--muted", "--paper-soft", ["--paper-soft"]],
			["--success-ink", "--paper-soft", ["--paper-soft"]],
		];

		for (const selector of ALL_13_SELECTORS) {
			for (const [fgTok, bgTok, backdrops] of pairs) {
				const fgRaw = parseColor(resolveForSelector(fgTok, selector));
				const bgRaw = parseColor(resolveForSelector(bgTok, selector));
				if (bgRaw[3] < 1) {
					for (const via of backdrops) {
						const bg = alphaOver(bgRaw, parseColor(resolveForSelector(via, selector)));
						const fg = fgRaw[3] < 1 ? alphaOver(fgRaw, bg) : fgRaw;
						const r = contrastRatio(fg, bg);
						assert.ok(r >= 4.5, `${selector}: ${fgTok} on ${bgTok} over ${via} = ${r.toFixed(2)}:1 < 4.5:1`);
					}
				} else {
					const r = contrastRatio(fgRaw, bgRaw);
					assert.ok(r >= 4.5, `${selector}: ${fgTok} on ${bgTok} = ${r.toFixed(2)}:1 < 4.5:1`);
				}
			}

			// Double-alpha check for FranklStrategiesCard "Применено" badge inside active rating=4 button
			const base = parseColor(resolveForSelector("--paper-soft", selector));
			const outerBg = alphaOver(parseColor(resolveForSelector("--success-soft", selector)), base);
			const innerBg = alphaOver(parseColor(resolveForSelector("--success-soft", selector)), outerBg);
			const doubleRatio = contrastRatio(parseColor(resolveForSelector("--success-ink", selector)), innerBg);
			assert.ok(doubleRatio >= 4.5, `${selector}: Frankl double --success-soft = ${doubleRatio.toFixed(2)}:1 < 4.5:1`);
		}

		// Negative proof: cyber_xray --bad-fg on --warn-bg must stay rejected (avoid mixing bad text on warn fill)
		const cxBg = alphaOver(
			parseColor(resolveForSelector("--warn-bg", ':root[data-theme="cyber_xray"]')),
			parseColor(resolveForSelector("--paper-strong", ':root[data-theme="cyber_xray"]')),
		);
		const cxFg = parseColor(resolveForSelector("--bad-fg", ':root[data-theme="cyber_xray"]'));
		assert.ok(contrastRatio(cxFg, cxBg) < 4.5, "cyber_xray --bad-fg on --warn-bg should fail AA");
	});
});
