/**
 * batch291CopilotWcagEndoDicomEmrDark6G.test.tsx
 *
 * PostCSS AST + 11-theme WCAG 2.1 AA + live React 19 SSR tests for Batch 291:
 * 1. `copilotActionConfirmCard.css`, `copilotProactiveAlertHeader.css`, and
 *    `copilotProactiveAlertBody.css`: 0 empty `{ }` blocks, 0 white-on-amber/rust/green/muted
 *    failures across all 11 live themes (every resolved fg/bg pair >= 4.5:1), plus negative
 *    control proving legacy `#ffffff` on dark `--amber`/`--rust` collapses below 4.5:1.
 * 2. `EndoCanalsTableSection`: mobile card matches desktop empty-length semantics
 *    (`""` + `placeholder="21"` + `"Не указана"`, never `"null мм"` / `"undefined мм"` / `0`),
 *    while preserving `"21.5 мм"`, `"Облитерирован"`, and explicit numeric `"0 мм"`.
 * 3. `DicomAiFindingsDrawer` (+ `DicomAiFindingsList` + `DicomAiFindingsFooter`): self-contained
 *    Darkroom token scope (`--palette-graphite-*` + `--palette-teal-300`), zero light-mode bleed
 *    (`#f6faf8`, `#fef3c7`, `#fee2e2`), zero legacy `#0f151b`/`#141c24`/`#1e2933`/`text-emerald-400`,
 *    all Darkroom fg/bg pairs >= 4.5:1, and `"Вносим в формулу"` without `"..."`.
 * 4. `analyticsStudio.css`, `emrDiagnosisAndBlack.css`, `emrObjectiveExam.css`: all 6 dark themes
 *    (`dark`, `night`, `oled`, `ocean`, `emerald`, `cyber_xray`) + `html.dark` + `.dark` covered,
 *    `.studio-overlay` binds `var(--backdrop)`, and EMR dark badges replace the failing `4.42:1`
 *    `#38bdf8` on `#0c4a6e` with WCAG AA `var(--info-bg)` / `var(--info-fg)` and `var(--ok-bg)` / `var(--ok-fg)`.
 * 5. `LostPatientsRiskList`: loading message uses calm verb without `"..."` / `"…"`.
 */

import type { EndoCanalData } from "@dental/shared";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LostPatientsRiskList } from "../components/analytics/lostPatientsModules/LostPatientsRiskList.js";
import { EndoCanalsTableSection } from "../components/endo/studioModules/EndoCanalsTableSection.js";
import { DicomAiFindingsDrawer } from "../components/imaging/DicomAiFindingsDrawer.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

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

const DARK_6_THEMES = [
	"dark",
	"night",
	"oled",
	"ocean",
	"emerald",
	"cyber_xray",
] as const;

const DARK_6_SELECTOR =
	':is([data-theme="dark"], [data-theme="night"], [data-theme="oled"], [data-theme="ocean"], [data-theme="emerald"], [data-theme="cyber_xray"], html.dark, .dark)';

const WHITE_LITERAL_RE = /^(?:#fff|#ffffff|white)$/i;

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

function normalizeSelector(selector: string): string {
	return selector.replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").trim();
}

function findRule(root: Root, selector: string): Rule | null {
	const target = normalizeSelector(selector);
	let matched: Rule | null = null;
	root.walkRules((rule) => {
		if (matched !== null) return;
		if (normalizeSelector(rule.selector) === target) {
			matched = rule;
		}
	});
	return matched;
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveCssColorExpr(expr: string, theme: Exclude<ThemeMode, "auto">): Rgba {
	const varMatch = /^var\(\s*(--[\w-]+)\s*\)$/.exec(expr.trim());
	if (varMatch?.[1]) {
		const tok = resolveToken(PARSED_TOKENS, varMatch[1], theme);
		assert.ok(tok, `Missing token ${varMatch[1]} in theme ${theme}`);
		return parseColor(tok.value);
	}
	return parseColor(expr);
}

function computeContrastOverPaperStrong(
	fgExpr: string,
	bgExpr: string,
	theme: Exclude<ThemeMode, "auto">,
): number {
	const backdrop = resolveCssColorExpr("var(--paper-strong)", theme);
	const rawBg = resolveCssColorExpr(bgExpr, theme);
	const bg = rawBg[3] < 1 ? alphaOver(rawBg, backdrop) : rawBg;
	const rawFg = resolveCssColorExpr(fgExpr, theme);
	const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
	return contrastRatio(fg, bg);
}

function makeCanalWithRuntimeLength(
	base: EndoCanalData,
	runtimeValue: unknown,
): EndoCanalData {
	const clone: EndoCanalData = { ...base };
	Object.defineProperty(clone, "workingLengthMm", {
		value: runtimeValue,
		enumerable: true,
		configurable: true,
		writable: true,
	});
	return clone;
}

function extractMobileSectionMarkup(fullHtml: string): string {
	const marker = 'class="md:hidden space-y-2.5"';
	const idx = fullHtml.indexOf(marker);
	assert.ok(idx >= 0, "Expected mobile EndoCanalsTableSection container in SSR markup");
	return fullHtml.slice(idx);
}

function parseInlineCssVarMap(html: string, testId: string): Map<string, string> {
	const anchor = `data-testid="${testId}"`;
	const start = html.indexOf(anchor);
	assert.ok(start >= 0, `Missing data-testid="${testId}"`);
	const tagEnd = html.indexOf(">", start);
	assert.ok(tagEnd > start);
	const openTag = html.slice(Math.max(0, start - 200), tagEnd);
	const styleMatch = /style="([^"]*)"/.exec(openTag);
	assert.ok(styleMatch?.[1], `Missing inline style scope on ${testId}`);
	const map = new Map<string, string>();
	for (const part of styleMatch[1].split(";")) {
		const colon = part.indexOf(":");
		if (colon < 0) continue;
		const key = part.slice(0, colon).trim();
		const val = part.slice(colon + 1).trim();
		if (key.startsWith("--") && val.length > 0) map.set(key, val);
	}
	return map;
}

function resolveScopedColor(
	scope: ReadonlyMap<string, string>,
	expr: string,
	depth = 0,
): Rgba {
	assert.ok(depth <= 6, `Cyclic CSS var resolution for ${expr}`);
	const varMatch = /^var\(\s*(--[\w-]+)\s*\)$/.exec(expr.trim());
	if (varMatch?.[1]) {
		const name = varMatch[1];
		const local = scope.get(name);
		if (local) return resolveScopedColor(scope, local, depth + 1);
		const tok = resolveToken(PARSED_TOKENS, name, "light");
		assert.ok(tok, `Missing token ${name} in Darkroom scope / :root`);
		return parseColor(tok.value);
	}
	return parseColor(expr);
}

describe("Batch 291: Copilot WCAG 11-theme, Endo mobile null, Dicom Darkroom, EMR/Analytics 6-dark & copy (6G)", () => {
	it("1. Copilot confirm card, alert header & alert body drop empty rules and pass WCAG 2.1 AA (>=4.5:1) across all 11 themes", () => {
		const confirmRoot = parseCss("components/copilot/actionStyles/copilotActionConfirmCard.css");
		const headerRoot = parseCss("components/copilot/cardsStyles/copilotProactiveAlertHeader.css");
		const bodyRoot = parseCss("components/copilot/cardsStyles/copilotProactiveAlertBody.css");

		// No empty `{ }` rules in copilotProactiveAlertHeader.css (or confirm/body)
		for (const [name, root] of [
			["copilotActionConfirmCard.css", confirmRoot],
			["copilotProactiveAlertHeader.css", headerRoot],
			["copilotProactiveAlertBody.css", bodyRoot],
		] as const) {
			root.walkRules((rule) => {
				assert.ok(
					rule.selector.trim().length > 0,
					`${name} contains an empty-selector rule at L${rule.source?.start?.line ?? 0}`,
				);
				assert.ok(
					(rule.nodes?.length ?? 0) > 0,
					`${name} contains an empty rule block "${rule.selector}" at L${rule.source?.start?.line ?? 0}`,
				);
			});
		}

		// Negative control: legacy #ffffff on dark --amber / --rust / --green / --muted fails AA (<4.5:1)
		for (const tok of ["--amber", "--rust", "--green", "--muted"] as const) {
			const darkBg = resolveToken(PARSED_TOKENS, tok, "dark");
			assert.ok(darkBg);
			const legacyRatio = contrastRatio(parseColor("#ffffff"), parseColor(darkBg.value));
			assert.ok(
				legacyRatio < 4.5,
				`Expected legacy #ffffff on dark ${tok} (${darkBg.value}) to fail AA, got ${legacyRatio.toFixed(2)}:1`,
			);
		}

		// All 4 confirm-card badge states
		const badgeBase = findRule(confirmRoot, ".copilot-action-confirm-badge");
		const badgeDestr = findRule(confirmRoot, ".copilot-action-confirm-card.destructive .copilot-action-confirm-badge");
		const badgeOk = findRule(confirmRoot, ".copilot-action-confirm-card.resolved-confirm .copilot-action-confirm-badge");
		const badgeRej = findRule(confirmRoot, ".copilot-action-confirm-card.resolved-reject .copilot-action-confirm-badge");
		assert.ok(badgeBase && badgeDestr && badgeOk && badgeRej);

		const badgeChecks = [
			["confirm-badge default", getDeclMap(badgeBase)],
			["confirm-badge destructive", getDeclMap(badgeDestr)],
			["confirm-badge resolved-confirm", getDeclMap(badgeOk)],
			["confirm-badge resolved-reject", getDeclMap(badgeRej)],
		] as const;

		// All 3 urgency pills
		const pillCrit = findRule(headerRoot, ".copilot-urgency-pill.critical");
		const pillUrg = findRule(headerRoot, ".copilot-urgency-pill.urgent");
		const pillNorm = findRule(headerRoot, ".copilot-urgency-pill.normal");
		assert.ok(pillCrit && pillUrg && pillNorm);

		// Proactive danger action button
		const dangerBtn = findRule(bodyRoot, ".copilot-proactive-action-btn.danger");
		assert.ok(dangerBtn);

		const allPairs = [
			...badgeChecks,
			["urgency-pill critical", getDeclMap(pillCrit)],
			["urgency-pill urgent", getDeclMap(pillUrg)],
			["urgency-pill normal", getDeclMap(pillNorm)],
			["proactive-action-btn danger", getDeclMap(dangerBtn)],
		] as const;

		for (const [label, decls] of allPairs) {
			const fg = decls.get("color") ?? "";
			const bg = decls.get("background-color") ?? decls.get("background") ?? "";
			assert.ok(fg.length > 0 && bg.length > 0, `${label} missing color/background-color`);
			assert.equal(WHITE_LITERAL_RE.test(fg), false, `${label} must not hardcode white foreground`);
			for (const theme of ALL_11_THEMES) {
				const ratio = computeContrastOverPaperStrong(fg, bg, theme);
				assert.ok(
					ratio >= 4.5,
					`${theme} ${label}: ${fg} on ${bg} over --paper-strong = ${ratio.toFixed(2)}:1 < 4.5:1`,
				);
			}
		}
	});

	it("2. EndoCanalsTableSection mobile matches desktop empty workingLengthMm (no null/undefined/0 phantom)", () => {
		const noop = () => {};
		const baseCanal: EndoCanalData = {
			id: "c1",
			canalName: "MB",
			referencePoint: "Бугор",
			workingLengthMm: 21.5,
			masterApicalFile: "#25.04",
			taper: ".04 (Конусность 4%)",
			obturationTechnique: "Гуттаперча + силер",
		};

		const renderMobile = (canal: EndoCanalData) =>
			extractMobileSectionMarkup(
				renderToStaticMarkup(
					React.createElement(EndoCanalsTableSection, {
						activeTooth: 36,
						canals: [canal],
						onApplyAllCanalsApex00: noop,
						onUpdateCanal: noop,
						onToggleObliteration: noop,
						onAdjustLength: noop,
						onUpdateCanalLength: noop,
						onRemoveCanal: noop,
					}),
				),
			);

		for (const emptyVal of [null, undefined, "", "   "] as const) {
			const mobileHtml = renderMobile(makeCanalWithRuntimeLength(baseCanal, emptyVal));
			assert.equal(mobileHtml.includes("null мм"), false, `Leaked "null мм" for ${String(emptyVal)}`);
			assert.equal(mobileHtml.includes("undefined мм"), false, `Leaked "undefined мм" for ${String(emptyVal)}`);
			assert.ok(mobileHtml.includes("Не указана"), `Expected "Не указана" for ${String(emptyVal)}`);
			assert.ok(mobileHtml.includes('placeholder="21"'), `Expected placeholder="21" for ${String(emptyVal)}`);
			assert.ok(mobileHtml.includes('value=""'), `Expected empty value="" instead of 0 for ${String(emptyVal)}`);
			assert.equal(mobileHtml.includes('aria-label="Рабочая длина канала (мм)" value="0"'), false);
		}

		const populatedHtml = renderMobile(baseCanal);
		assert.ok(populatedHtml.includes("21.5 мм"));
		assert.ok(populatedHtml.includes('value="21.5"'));

		const zeroHtml = renderMobile({ ...baseCanal, workingLengthMm: 0, isObliterated: false });
		assert.ok(zeroHtml.includes("0 мм"));
		assert.ok(zeroHtml.includes('value="0"'));

		const oblitHtml = renderMobile({ ...baseCanal, workingLengthMm: 20, isObliterated: true });
		assert.ok(oblitHtml.includes("Облитерирован"));
		assert.ok(oblitHtml.includes('value="0"'));
	});

	it("3. DicomAiFindingsDrawer isolates Darkroom tokens (no Light Mode bleed, AA >=4.5:1, zero ...)", () => {
		const noop = () => {};
		const html = renderToStaticMarkup(
			React.createElement(DicomAiFindingsDrawer, {
				isOpen: true,
				onClose: noop,
				plan: {
					groups: [
						{
							state: "Caries",
							teeth: [{ code: "36", raw: "caries" }],
						},
					],
					unreadableCodes: [],
					noFormulaStateCodes: ["46"],
				},
				selectedFindingCodes: new Set<string>(["36"]),
				setSelectedFindingCodes: noop,
				appliedToothCodes: ["36"],
				formulaFailure: "Не удалось записать статус",
				aiReport: "Тень в пришеечной области 36",
				isApplyingToChart: true,
				onApplyFindingsToChart: noop,
			}),
		);

		assert.ok(html.includes('data-radiology-darkroom="true"'));
		assert.equal(html.includes("#0f151b"), false);
		assert.equal(html.includes("#141c24"), false);
		assert.equal(html.includes("#1e2933"), false);
		assert.equal(html.includes("text-emerald-400"), false);
		assert.equal(html.includes("Внесение в формулу..."), false);
		assert.ok(html.includes("Вносим в формулу"));
		assert.ok(html.includes("text-[var(--palette-teal-300)]"));

		const scope = parseInlineCssVarMap(html, "dicom-ai-findings-drawer");
		for (const requiredVar of [
			"--paper",
			"--paper-soft",
			"--paper-strong",
			"--ink",
			"--ink-muted",
			"--line",
			"--primary",
			"--primary-fg",
			"--primary-text",
			"--warning",
			"--warning-soft",
			"--danger",
			"--danger-soft",
			"--bad-fg",
			"--ok-fg",
		]) {
			assert.ok(scope.has(requiredVar), `Darkroom drawer missing inline scope var ${requiredVar}`);
		}

		const paper = resolveScopedColor(scope, "var(--paper)");
		const paperSoft = resolveScopedColor(scope, "var(--paper-soft)");
		const paperStrong = resolveScopedColor(scope, "var(--paper-strong)");
		const ink = resolveScopedColor(scope, "var(--ink)");
		const inkMuted = resolveScopedColor(scope, "var(--ink-muted)");
		const warnFg = resolveScopedColor(scope, "var(--warning)");
		const warnBg = alphaOver(resolveScopedColor(scope, "var(--warning-soft)"), paper);
		const dangerFg = resolveScopedColor(scope, "var(--danger)");
		const dangerBg = alphaOver(resolveScopedColor(scope, "var(--danger-soft)"), paper);
		const primaryText = resolveScopedColor(scope, "var(--primary-text)");
		const primaryFill = resolveScopedColor(scope, "var(--primary)");
		const primaryFg = resolveScopedColor(scope, "var(--primary-fg)");

		// Must be dark surfaces (luminance < 0.05), never light-mode bleed
		assert.ok(paper[0] < 40 && paperSoft[0] < 50 && paperStrong[0] < 45);
		assert.ok(contrastRatio(ink, paper) >= 4.5);
		assert.ok(contrastRatio(inkMuted, paperStrong) >= 4.5);
		assert.ok(contrastRatio(warnFg, warnBg) >= 4.5);
		assert.ok(contrastRatio(dangerFg, dangerBg) >= 4.5);
		assert.ok(contrastRatio(primaryText, paperSoft) >= 4.5);
		assert.ok(contrastRatio(primaryFg, primaryFill) >= 4.5);
	});

	it("4. analyticsStudio, emrDiagnosisAndBlack & emrObjectiveExam cover all 6 dark themes and fix 4.42:1 EMR pending badge", () => {
		const analyticsRoot = parseCss("components/analytics/styles/analyticsStudio.css");
		const emrDiagRoot = parseCss("components/emr/emrStyles/emrDiagnosisAndBlack.css");
		const emrObjRoot = parseCss("components/emr/emrStyles/emrObjectiveExam.css");

		const overlay = findRule(analyticsRoot, ".studio-overlay");
		assert.ok(overlay);
		assert.equal(getDeclMap(overlay).get("background"), "var(--backdrop)");
		assert.equal(
			readFileSync(path.join(WEB_SRC, "components/analytics/styles/analyticsStudio.css"), "utf8").includes("rgba(2, 6, 23, 0.72)"),
			false,
		);

		for (const sel of [
			`${DARK_6_SELECTOR} .studio-footer`,
			`${DARK_6_SELECTOR} .studio-badge-norm-optimal`,
			`${DARK_6_SELECTOR} .studio-badge-norm-reserve`,
			`${DARK_6_SELECTOR} .studio-badge-norm-overload`,
		]) {
			const rule = findRule(analyticsRoot, sel);
			assert.ok(rule, `analyticsStudio.css missing 6-dark rule: ${sel}`);
			for (const theme of DARK_6_THEMES) {
				assert.ok(rule.selector.includes(`[data-theme="${theme}"]`));
			}
		}
		const darkFooter = findRule(analyticsRoot, `${DARK_6_SELECTOR} .studio-footer`);
		assert.ok(darkFooter);
		assert.equal(getDeclMap(darkFooter).get("background-color"), "var(--paper-strong)");

		for (const suffix of [
			".emr-studio-audit-status-banner",
			".emr-studio-audit-badge-icon.approved",
			".emr-studio-audit-badge-icon.pending",
		]) {
			const rule = findRule(emrDiagRoot, `${DARK_6_SELECTOR} ${suffix}`);
			assert.ok(rule, `emrDiagnosisAndBlack.css missing 6-dark rule for ${suffix}`);
		}
		const emrApproved = findRule(emrDiagRoot, ".emr-studio-audit-badge-icon.approved");
		const emrPending = findRule(emrDiagRoot, ".emr-studio-audit-badge-icon.pending");
		assert.ok(emrApproved && emrPending);
		assert.equal(getDeclMap(emrApproved).get("background"), "var(--ok-bg)");
		assert.equal(getDeclMap(emrApproved).get("color"), "var(--ok-fg)");
		assert.equal(getDeclMap(emrPending).get("background"), "var(--info-bg)");
		assert.equal(getDeclMap(emrPending).get("color"), "var(--info-fg)");

		// Verify previous #38bdf8 on #0c4a6e was genuinely < 4.5:1 and new tokens pass >= 4.5:1 on all 11 themes
		assert.ok(contrastRatio(parseColor("#38bdf8"), parseColor("#0c4a6e")) < 4.5);
		for (const theme of ALL_11_THEMES) {
			assert.ok(computeContrastOverPaperStrong("var(--ok-fg)", "var(--ok-bg)", theme) >= 4.5, theme);
			assert.ok(computeContrastOverPaperStrong("var(--info-fg)", "var(--info-bg)", theme) >= 4.5, theme);
		}

		// emrObjectiveExam.css :93 matches all 6 dark themes
		const objRowRule = findRule(emrObjRoot, `${DARK_6_SELECTOR} .emr-studio-objective-status-row`);
		assert.ok(objRowRule, "emrObjectiveExam.css missing 6-dark rule for .emr-studio-objective-status-row");
		assert.equal(getDeclMap(objRowRule).get("background"), "var(--paper-soft)");
	});

	it("5. LostPatientsRiskList loading state removes ellipsis", () => {
		const html = renderToStaticMarkup(
			React.createElement(LostPatientsRiskList, {
				loading: true,
				error: null,
				filteredPatients: [],
				openMenuPatientId: null,
				onToggleMenu: () => {},
				onOpenCard: () => {},
				onGenerateOffer: () => {},
			}),
		);
		assert.ok(html.includes("Загружаем список пациентов зоны риска"));
		assert.equal(html.includes("..."), false);
		assert.equal(html.includes("…"), false);
	});
});
