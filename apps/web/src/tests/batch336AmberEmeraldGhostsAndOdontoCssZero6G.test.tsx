/**
 * batch336AmberEmeraldGhostsAndOdontoCssZero6G.test.tsx
 *
 * Comprehensive 6G verification for Batch 336:
 * 1. `ActionConfirmHeader`, `InsuranceGuaranteeLettersList`, `ChairsideSurgeryHubModal`,
 *    and consents style modules (`consentsDropdownStyles`, `consentsPackageBannerStyles`,
 *    `consentsPreviewStyles`) emit bare AA tokens (`--warn-bg`, `--warn-border`, `--warn-fg`,
 *    `--ok-bg`, `--ok-border`, `--ok-fg`), zero `--amber-surface`/`--emerald-surface` across
 *    all production files, scoped dark selectors, and WCAG 2.1 AA (>= 4.5:1) across all 11 themes.
 * 2. PostCSS AST checks for `odontogramEstimator.css`, `odontogramGrid.css`, `odontogramRestorations.css`,
 *    and `odontogramToolbarStamps.css`: zero dead hex or redundant `var(--line-strong, var(--odontogram-border))`
 *    fallbacks, and every referenced token resolves across `:root` and all 11 themes.
 * 3. SSR renders for `MoreMenuClinicalModules`, `MoreMenuDisplayModes`, and `OdontogramToolbarQuickActions`:
 *    zero `#64748b`/`#ffffff`/`#e2e8f0` fallbacks and bare `var(--odontogram-ink-muted)` / `var(--muted)` / `var(--paper)` / `var(--line)`.
 * 4. Layer-0 `@dental/shared`: `CLINIC_DOCUMENT_TEMPLATE_VARIABLES` has zero `"СтомХ"` brand,
 *    `createEmptyOrthodonticSession` and `orthodonticClinicalFindingsSchema` initialize unmeasured
 *    clinical fields to `null`/`""` (never `2.5`/`30`/fabricated diagnosis), and
 *    `renderOrthodonticPresentationHtml` renders `"—"` without leaking `"null"` or phantom diagnoses.
 * 5. Synthetic negative guards prove every detector catches injected regressions while sparing clean code.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	CLINIC_DOCUMENT_TEMPLATE_VARIABLES,
	createEmptyOrthodonticSession,
	orthodonticClinicalFindingsSchema,
	orthodonticPhotoSessionSchema,
	renderOrthodonticPresentationHtml,
} from "@dental/shared";
import postcss, { type Root } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ActionConfirmHeader } from "../components/copilot/actionConfirm/ActionConfirmHeader.js";
import { MoreMenuClinicalModules } from "../components/odontogram/MoreMenuClinicalModules.js";
import { MoreMenuDisplayModes } from "../components/odontogram/MoreMenuDisplayModes.js";
import { OdontogramToolbarQuickActions } from "../components/odontogram/OdontogramToolbarQuickActions.js";
import { InsuranceGuaranteeLettersList } from "../components/settings/insuranceModules/InsuranceGuaranteeLettersList.js";
import { ChairsideSurgeryHubModal } from "../components/surgery/ChairsideSurgeryHubModal.js";
import { CONSENTS_DROPDOWN_STYLES } from "../components/visit/consents/styles/consentsDropdownStyles.js";
import { CONSENTS_PACKAGE_BANNER_STYLES } from "../components/visit/consents/styles/consentsPackageBannerStyles.js";
import { CONSENTS_PREVIEW_STYLES } from "../components/visit/consents/styles/consentsPreviewStyles.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(WEB_SRC, "../../..");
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

const GHOST_SURFACE_RE = /--(?:amber-surface|emerald-surface)\b/;
const DEAD_CSS_FALLBACK_RE = /var\(\s*--(?:paper|paper-soft|paper-strong|line|line-strong|muted|odontogram-ink-muted)\s*,/i;
const DEAD_AMBER_EMERALD_TOKEN_RE = /--(?:amber-surface|emerald-surface|amber-soft|amber-dark|amber-ink)\b|\bvar\(\s*--(?:amber|emerald)\s*,/;
const VAR_NAME_RE = /var\(\s*(--[a-z0-9-]+)/gi;

const ODONTO_4_CSS_FILES = [
	"components/odontogram/odontogramStyles/odontogramEstimator.css",
	"components/odontogram/odontogramStyles/odontogramGrid.css",
	"components/odontogram/odontogramStyles/odontogramRestorations.css",
	"components/odontogram/odontogramStyles/odontogramToolbarStamps.css",
] as const;

const CONSENT_3_STYLES = [
	{ name: "consentsDropdownStyles.ts", css: CONSENTS_DROPDOWN_STYLES },
	{ name: "consentsPackageBannerStyles.ts", css: CONSENTS_PACKAGE_BANNER_STYLES },
	{ name: "consentsPreviewStyles.ts", css: CONSENTS_PREVIEW_STYLES },
] as const;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function walkProdFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "__tests__" || entry.name === "tests") {
				continue;
			}
			walkProdFiles(path.join(dir, entry.name), out);
		} else if (
			entry.isFile() &&
			/\.(?:ts|tsx|css|js|mjs)$/.test(entry.name) &&
			!entry.name.includes(".test.") &&
			!entry.name.includes(".spec.")
		) {
			out.push(path.join(dir, entry.name));
		}
	}
	return out;
}

function findGhostSurfaceHitsInProd(): string[] {
	const hits: string[] = [];
	for (const rootDir of ["apps/web/src", "apps/api/src", "packages/shared/src"]) {
		const absDir = path.join(REPO_ROOT, rootDir);
		for (const filePath of walkProdFiles(absDir)) {
			const content = readFileSync(filePath, "utf8");
			if (GHOST_SURFACE_RE.test(content)) {
				hits.push(path.relative(REPO_ROOT, filePath).replace(/\\/g, "/"));
			}
		}
	}
	return hits.sort();
}

function collectFallbackDecls(root: Root, label: string, re: RegExp): string[] {
	const hits: string[] = [];
	root.walkDecls((decl) => {
		if (re.test(decl.value)) {
			hits.push(`${label}:${decl.source?.start?.line ?? 0} ${decl.prop}: ${decl.value}`);
		}
	});
	return hits;
}

function collectUnscopedDarkRules(root: Root, label: string): string[] {
	const hits: string[] = [];
	root.walkRules((rule) => {
		const sel = rule.selector.replace(/\s+/g, " ").trim();
		if (/\[data-theme="dark"\]/.test(sel) && !/\[data-theme="oled"\]/.test(sel)) {
			hits.push(`${label}:${rule.source?.start?.line ?? 0} ${sel}`);
		}
	});
	return hits;
}

function assertTokensResolveEverywhere(tokens: Set<string>, parsed: ReturnType<typeof parseTokensCss>, context: string): void {
	for (const tok of tokens) {
		assert.ok(resolveToken(parsed, tok, null), `[${context}] Token ${tok} missing on :root`);
		for (const theme of ALL_11_THEMES) {
			assert.ok(resolveToken(parsed, tok, theme), `[${context}] Token ${tok} missing in theme ${theme}`);
		}
	}
}

const noop = () => {};

describe("Batch 336: Ghost --amber/--emerald-surface zero, odontogram CSS/TSX fallbacks & shared Layer-0 zero-phantom (6G)", () => {
	it("1. ActionConfirmHeader, InsuranceGuaranteeLettersList, ChairsideSurgeryHubModal & consents styles emit bare AA tokens with 0 ghost surfaces repo-wide", () => {
		assert.deepEqual(
			findGhostSurfaceHitsInProd(),
			[],
			"Expected zero --amber-surface/--emerald-surface hits across all prod sources",
		);

		const actionHtml = renderToStaticMarkup(
			React.createElement(ActionConfirmHeader, {
				actionTitle: "Обновление плана",
				isDestructive: true,
				isEditing: false,
				allergyWarningText: "Аллергия на лидокаин",
			}),
		);
		assert.equal(DEAD_AMBER_EMERALD_TOKEN_RE.test(actionHtml), false, "ActionConfirmHeader leaked dead amber/emerald token");
		assert.ok(actionHtml.includes("var(--warn-bg)"));
		assert.ok(actionHtml.includes("var(--warn-border)"));
		assert.ok(actionHtml.includes("var(--warn-fg)"));
		assert.equal(actionHtml.includes("данное действие"), false);
		assert.equal(actionHtml.includes("успешно"), false);

		const lettersHtml = renderToStaticMarkup(
			React.createElement(InsuranceGuaranteeLettersList, {
				letters: [
					{
						id: "gl-336",
						contractId: "c-336",
						patientId: "p-336",
						patientFullName: "Тестов Пациент",
						policyNumber: "П-336",
						insurerName: "Страховщик Тест",
						letterNumber: "ГП-336",
						validFrom: "2026-01-01",
						validUntil: "2026-12-31",
						maxCoverageRub: 50000,
						usedAmountRub: 10000,
						franchisePct: 15,
						status: "active",
					},
				],
			}),
		);
		assert.equal(DEAD_AMBER_EMERALD_TOKEN_RE.test(lettersHtml), false, "InsuranceGuaranteeLettersList leaked dead token");
		assert.ok(lettersHtml.includes("bg-[var(--warn-bg)]"));
		assert.ok(lettersHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(lettersHtml.includes("border-[var(--warn-border)]"));

		const surgeryHtml = renderToStaticMarkup(
			React.createElement(ChairsideSurgeryHubModal, {
				isOpen: true,
				onClose: noop,
				inventoryOverdraftActive: true,
			}),
		);
		assert.equal(DEAD_AMBER_EMERALD_TOKEN_RE.test(surgeryHtml), false, "ChairsideSurgeryHubModal leaked dead token");
		assert.ok(surgeryHtml.includes("bg-[var(--warn-bg)]"));
		assert.ok(surgeryHtml.includes("border-[var(--warn-border)]"));
		assert.ok(surgeryHtml.includes("text-[var(--warn-fg)]"));

		const consentTokens = new Set<string>();
		for (const { name, css } of CONSENT_3_STYLES) {
			const root = postcss.parse(css, { from: name });
			assert.deepEqual(
				collectFallbackDecls(root, name, DEAD_AMBER_EMERALD_TOKEN_RE),
				[],
				`${name} leaked dead amber/emerald token`,
			);
			assert.deepEqual(collectUnscopedDarkRules(root, name), [], `${name} dark rule must include [data-theme="oled"]`);
			root.walkDecls((decl) => {
				for (const m of decl.value.matchAll(VAR_NAME_RE)) {
					if (m[1]) consentTokens.add(m[1]);
				}
			});
		}
		assert.ok(consentTokens.has("--warn-bg") && consentTokens.has("--ok-bg"));
		assert.ok(consentTokens.has("--warn-border") && consentTokens.has("--ok-border"));
		assert.ok(consentTokens.has("--warn-fg") && consentTokens.has("--ok-fg"));
		assertTokensResolveEverywhere(consentTokens, PARSED_TOKENS, "consentsStyles");

		for (const theme of ALL_11_THEMES) {
			const paper = parseColor(resolveToken(PARSED_TOKENS, "--paper", theme)!.value);
			const ink = parseColor(resolveToken(PARSED_TOKENS, "--ink", theme)!.value);
			const warnBgRaw = parseColor(resolveToken(PARSED_TOKENS, "--warn-bg", theme)!.value);
			const warnFg = parseColor(resolveToken(PARSED_TOKENS, "--warn-fg", theme)!.value);
			const okBgRaw = parseColor(resolveToken(PARSED_TOKENS, "--ok-bg", theme)!.value);
			const okFg = parseColor(resolveToken(PARSED_TOKENS, "--ok-fg", theme)!.value);
			const warnBg = warnBgRaw[3] < 1 ? alphaOver(warnBgRaw, paper) : warnBgRaw;
			const okBg = okBgRaw[3] < 1 ? alphaOver(okBgRaw, paper) : okBgRaw;
			assert.ok(contrastRatio(warnFg, warnBg) >= 4.5, `${theme}: --warn-fg/--warn-bg < 4.5:1`);
			assert.ok(contrastRatio(ink, warnBg) >= 4.5, `${theme}: --ink/--warn-bg < 4.5:1`);
			assert.ok(contrastRatio(okFg, okBg) >= 4.5, `${theme}: --ok-fg/--ok-bg < 4.5:1`);
			assert.ok(contrastRatio(ink, okBg) >= 4.5, `${theme}: --ink/--ok-bg < 4.5:1`);
		}
	});

	it("2. 4 odontogramStyles/*.css files pass PostCSS AST with zero dead fallbacks across all 11 themes", () => {
		const referencedTokens = new Set<string>();
		for (const rel of ODONTO_4_CSS_FILES) {
			const root = postcss.parse(readFileSync(path.join(WEB_SRC, rel), "utf8"), { from: rel });
			assert.deepEqual(
				collectFallbackDecls(root, rel, DEAD_CSS_FALLBACK_RE),
				[],
				`${rel} still contains dead CSS var() fallback`,
			);
			root.walkDecls((decl) => {
				for (const m of decl.value.matchAll(VAR_NAME_RE)) {
					if (m[1]) referencedTokens.add(m[1]);
				}
			});
		}
		assert.ok(referencedTokens.has("--paper") && referencedTokens.has("--paper-soft"));
		assert.ok(referencedTokens.has("--line") && referencedTokens.has("--line-strong"));
		assertTokensResolveEverywhere(referencedTokens, PARSED_ODONTOGRAM_TOKENS, "odontogramStyles");
	});

	it("3. MoreMenuClinicalModules, MoreMenuDisplayModes & OdontogramToolbarQuickActions render bare tokens without dead hex fallbacks", () => {
		const menuClinicalHtml = renderToStaticMarkup(
			React.createElement(MoreMenuClinicalModules, {
				toggleVoiceEngine: noop,
				isVoiceListening: false,
				isPediatricEffective: false,
				setContextDrawerTooth: noop,
				setIsPlanWizardOpen: noop,
				isOrthoCephOpen: false,
				setIsOrthoCephOpen: noop,
				isSmartOpgOpen: false,
				setIsSmartOpgOpen: noop,
				onLoadRadiologyAiReport: noop,
				onCloseMenu: noop,
			}),
		);
		const menuDisplayHtml = renderToStaticMarkup(
			React.createElement(MoreMenuDisplayModes, {
				showWisdomTeeth: true,
				setShowWisdomTeeth: noop,
				activeMode: "anatomical_svg",
				showPulpAndCanals: false,
				setShowPulpAndCanals: noop,
				isFastExtractMode: false,
				setIsFastExtractMode: noop,
				isMultiSelectMode: false,
			}),
		);
		const quickActionsHtml = renderToStaticMarkup(
			React.createElement(OdontogramToolbarQuickActions, {
				isPediatricEffective: false,
				activeStampTool: null,
				selectedTeeth: [],
				onQuickStateChange: noop,
				handleMarkIntactDentition: noop,
				handleMarkWisdomTeethMissing: noop,
				handleMarkFrontalHygiene: noop,
				handleBatchSelectGroup: noop,
				setActiveJawModalTarget: noop,
				ADULT_Q1: [18, 17, 16, 15, 14, 13, 12, 11],
				ADULT_Q2: [21, 22, 23, 24, 25, 26, 27, 28],
				ADULT_Q3: [31, 32, 33, 34, 35, 36, 37, 38],
				ADULT_Q4: [48, 47, 46, 45, 44, 43, 42, 41],
				ADULT_FRONT: [13, 12, 11, 21, 22, 23, 43, 42, 41, 31, 32, 33],
				PEDIATRIC_Q5: [55, 54, 53, 52, 51],
				PEDIATRIC_Q6: [61, 62, 63, 64, 65],
				PEDIATRIC_Q7: [71, 72, 73, 74, 75],
				PEDIATRIC_Q8: [85, 84, 83, 82, 81],
				PEDIATRIC_FRONT: [53, 52, 51, 61, 62, 63, 83, 82, 81, 71, 72, 73],
			}),
		);

		for (const [label, html] of [
			["MoreMenuClinicalModules", menuClinicalHtml],
			["MoreMenuDisplayModes", menuDisplayHtml],
			["OdontogramToolbarQuickActions", quickActionsHtml],
		] as const) {
			assert.equal(html.includes("#64748b"), false, `[${label}] leaked #64748b fallback`);
			assert.equal(html.includes("#ffffff"), false, `[${label}] leaked #ffffff fallback`);
			assert.equal(html.includes("#e2e8f0"), false, `[${label}] leaked #e2e8f0 fallback`);
			assert.equal(DEAD_CSS_FALLBACK_RE.test(html), false, `[${label}] leaked dead var() fallback`);
			assert.ok(html.includes("var(--odontogram-ink-muted)"), `[${label}] must bind bare var(--odontogram-ink-muted)`);
		}
		assert.ok(quickActionsHtml.includes("var(--muted)"));
		assert.ok(quickActionsHtml.includes("var(--paper)"));
		assert.ok(quickActionsHtml.includes("var(--line)"));

		assertTokensResolveEverywhere(
			new Set(["--odontogram-ink-muted", "--muted", "--paper", "--line"]),
			PARSED_ODONTOGRAM_TOKENS,
			"odontogramMenuTsx",
		);
	});

	it("4. @dental/shared removes СтомХ brand and initializes orthodontic findings honestly without phantom measurements", () => {
		const clinicToken = CLINIC_DOCUMENT_TEMPLATE_VARIABLES.find((v) => v.token === "Клиника.Название");
		assert.ok(clinicToken);
		assert.equal(clinicToken.exampleValue, "Пример названия клиники");
		assert.equal(
			CLINIC_DOCUMENT_TEMPLATE_VARIABLES.some((v) => /стомх|стоматологическая клиника/i.test(v.exampleValue)),
			false,
			"CLINIC_DOCUMENT_TEMPLATE_VARIABLES must not contain СтомХ or 'Стоматологическая клиника'",
		);

		const emptySession = createEmptyOrthodonticSession({
			patientId: "pat-336",
			patientName: "Тестов Пациент",
			doctorName: "Тестов Врач",
		});
		assert.equal(emptySession.findings.overjetMm, null);
		assert.equal(emptySession.findings.overbiteMm, null);
		assert.equal(emptySession.findings.overbitePercentage, null);
		assert.equal(emptySession.findings.clinicalDiagnosisRu, "");
		assert.equal(emptySession.findings.recommendationsRu, "");

		const parsedSession = orthodonticPhotoSessionSchema.parse(emptySession);
		assert.equal(parsedSession.findings.overjetMm, null);
		assert.equal(parsedSession.findings.overbiteMm, null);
		assert.equal(parsedSession.findings.overbitePercentage, null);
		assert.equal(parsedSession.findings.clinicalDiagnosisRu, "");
		assert.equal(parsedSession.findings.recommendationsRu, "");

		const parsedEmptyFindings = orthodonticClinicalFindingsSchema.parse({});
		assert.equal(parsedEmptyFindings.overjetMm, null);
		assert.equal(parsedEmptyFindings.overbiteMm, null);
		assert.equal(parsedEmptyFindings.overbitePercentage, null);
		assert.equal(parsedEmptyFindings.clinicalDiagnosisRu, "");
		assert.equal(parsedEmptyFindings.recommendationsRu, "");

		// Explicit 0 mm / 0% measurements MUST be preserved, never coerced to null
		const zeroFindings = orthodonticClinicalFindingsSchema.parse({
			overjetMm: 0,
			overbiteMm: 0,
			overbitePercentage: 0,
			clinicalDiagnosisRu: "Диагноз врача",
			recommendationsRu: "Рекомендации врача",
		});
		assert.equal(zeroFindings.overjetMm, 0);
		assert.equal(zeroFindings.overbiteMm, 0);
		assert.equal(zeroFindings.overbitePercentage, 0);

		const html = renderOrthodonticPresentationHtml(emptySession);
		assert.equal(html.includes("null мм"), false);
		assert.equal(html.includes("null%"), false);
		assert.equal(html.includes("Аномалия прикуса, сужение зубных рядов"), false);
		assert.equal(html.includes("Аппаратурное ортодонтическое лечение"), false);
		assert.ok(html.includes("<td>—</td>"));
		assert.ok(html.includes("— Рекомендовано: —"));

		const zeroHtml = renderOrthodonticPresentationHtml({ ...emptySession, findings: zeroFindings });
		assert.ok(zeroHtml.includes("<td>0 мм</td>"));
		assert.ok(zeroHtml.includes("<td>0 мм (0%)</td>"));
		assert.ok(zeroHtml.includes("<em>Диагноз врача</em>. Рекомендовано: Рекомендации врача"));
	});

	it("5. Synthetic negative guards catch injected ghost tokens, dead fallbacks, and unscoped dark rules", () => {
		const badGhost = postcss.parse(
			".a { background: var(--amber-surface); border: 1px solid var(--emerald-surface); }",
		);
		assert.equal(collectFallbackDecls(badGhost, "badGhost.css", DEAD_AMBER_EMERALD_TOKEN_RE).length, 2);

		const badOdonto = postcss.parse(
			".a { background: var(--paper, #ffffff); border: 1px solid var(--line-strong, #cbd5e1); color: var(--odontogram-ink-muted, #64748b); }",
		);
		assert.equal(collectFallbackDecls(badOdonto, "badOdonto.css", DEAD_CSS_FALLBACK_RE).length, 3);

		const badDark = postcss.parse('[data-theme="dark"] .banner { background: var(--warn-bg); }');
		assert.equal(collectUnscopedDarkRules(badDark, "badDark.css").length, 1);

		const clean = postcss.parse(
			':is([data-theme="dark"], [data-theme="oled"], html.dark:not([data-theme="light"])) .banner { background: var(--warn-bg); border: 1px solid var(--warn-border); color: var(--odontogram-ink-muted); }',
		);
		assert.equal(collectFallbackDecls(clean, "clean.css", DEAD_AMBER_EMERALD_TOKEN_RE).length, 0);
		assert.equal(collectFallbackDecls(clean, "clean.css", DEAD_CSS_FALLBACK_RE).length, 0);
		assert.equal(collectUnscopedDarkRules(clean, "clean.css").length, 0);
	});
});
