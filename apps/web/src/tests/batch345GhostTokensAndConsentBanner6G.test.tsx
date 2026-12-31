/**
 * batch345GhostTokensAndConsentBanner6G.test.tsx
 *
 * Comprehensive 6G verification for Batch 345:
 * 1. `01-tokens.css` mirrors every inline `index.html` `--boot-*` token across `:root` and all 11
 *    themes (`light`, `dark`, `night`, `oled`, `calm_teal`, `contrast`, `sakura`, `ocean`,
 *    `emerald`, `cyber_xray`, `warm_sand`), keeping dark-theme splash colors non-white and passing
 *    WCAG 2.1 AA (`>= 4.5:1`) for `--boot-title` and `--boot-subtitle`.
 * 2. Live SSR of `DemoCaseHeaderBar`, `DemoCaseTreatmentTimeline`, `MobileTabBar`,
 *    `PrescriptionValidationAlert`, `IncomingCallQuickBookingSection`,
 *    `ConsentScopeMismatchBanner`, `MobileQuadrantGrid`, `PediatricCariogramTab`,
 *    `PediatricMixedDentitionModal`, `PediatricArchVisualizer`, `PediatricFranklSection`,
 *    `PediatricQuickProtocols`, `PediatricResorptionTimeline`, plus `BUTTON_CLASSES`,
 *    `STAGE_CONFIG`, `STAMP_ITEMS`, `getDemoDashboardAnalytics`, and `getDemoShowcaseStaff`:
 *    emits canonical bare tokens and zero ghost tokens (`--brand-accent`, `--brand-accent-bg`,
 *    `--cyan`, `--cyan-fg`, `--purple-fg`, `--blue-fg`, `--orange-fg`, `--pink-fg`,
 *    `--surface-warning`, `--border-warning`, `--text-warning`, `--foreground`, `--line-dark`,
 *    `--paper-dark`, `--muted-light`, `--danger-strong`), zero inline amber/rgba in
 *    `ConsentScopeMismatchBanner`, and zero fallbacks on `--odontogram-ink-muted`.
 * 3. `MobileTabBar.css` covers all 6 dark themes (`dark`, `night`, `oled`, `ocean`, `emerald`,
 *    `cyber_xray`) with `var(--teal-soft)` and keeps `env(safe-area-inset-bottom)` and `>= 44px`.
 * 4. WCAG 2.1 AA contrast (`>= 4.5:1`) across all 11 themes for every token pair introduced.
 * 5. Repository-wide guard: zero undeclared `var(--x, #hex)` hits across `apps/web/src` (matching
 *    `B339` `ANTI_BLIND_GHOST_CSS_TOKEN_HEX_FALLBACK`) and synthetic negative checks verifying the
 *    detector catches injected ghost tokens and inline amber/rgba regressions.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { calculateCariogramRisk, calculateEruptionTimelineByAge } from "@dental/shared";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppLoadingState, AppUnlockState } from "../AppBootState.js";
import { AppBootSplash } from "../components/common/AppBootSplash.js";
import { DEMO_CLINICAL_CASES } from "../components/demo/caseViewerModal/types.js";
import { DemoCaseHeaderBar } from "../components/demo/caseViewerModal/DemoCaseHeaderBar.js";
import { DemoCaseTreatmentTimeline } from "../components/demo/caseViewerModal/DemoCaseTreatmentTimeline.js";
import { PrescriptionValidationAlert } from "../components/documents/forms/prescriptionOrder/PrescriptionValidationAlert.js";
import { MobileTabBar } from "../components/layout/MobileTabBar.js";
import { MobileQuadrantGrid } from "../components/odontogram/MobileQuadrantGrid.js";
import { buildMobileQuadrants } from "../components/odontogram/mobileQuadrantData.js";
import { STAMP_ITEMS } from "../components/odontogram/OdontogramViewTypes.js";
import { PediatricCariogramTab } from "../components/odontogram/PediatricCariogramTab.js";
import { PediatricMixedDentitionModal } from "../components/odontogram/PediatricMixedDentitionModal.js";
import { PediatricArchVisualizer } from "../components/odontogram/pediatricModal/PediatricArchVisualizer.js";
import { PediatricFranklSection } from "../components/odontogram/pediatricModal/PediatricFranklSection.js";
import { PediatricQuickProtocols } from "../components/odontogram/pediatricModal/PediatricQuickProtocols.js";
import { PediatricResorptionTimeline } from "../components/odontogram/pediatricModal/PediatricResorptionTimeline.js";
import { IncomingCallQuickBookingSection } from "../components/telephony/incomingCallPopupModules/IncomingCallQuickBookingSection.js";
import { ConsentScopeMismatchBanner } from "../components/visit/consents/ConsentScopeMismatchBanner.js";
import { BUTTON_CLASSES } from "../lib/buttonTokens.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import { STAGE_CONFIG } from "../pages/coordinator/pipeline/types.js";
import { getDemoDashboardAnalytics } from "../utils/demoModeModules/demoFinanceAndWarehouseBuilder.js";
import { getDemoShowcaseStaff } from "../utils/demoModeModules/demoScheduleAndStaffBuilder.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB_ROOT = path.resolve(WEB_SRC, "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const INDEX_HTML_RAW = readFileSync(path.join(WEB_ROOT, "index.html"), "utf8");
const MOBILE_TAB_BAR_CSS = readFileSync(path.join(WEB_SRC, "components/layout/MobileTabBar.css"), "utf8");
const ODONTO_THEME_RAW = [
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemeTokens.css"), "utf8"),
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemePalette.css"), "utf8"),
].join("\n");

const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);
const PARSED_ODONTO_TOKENS = parseTokensCss(`${TOKENS_RAW}\n${ODONTO_THEME_RAW}`);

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

const DARK_6_THEMES: readonly Exclude<ThemeMode, "auto">[] = [
	"dark",
	"night",
	"oled",
	"ocean",
	"emerald",
	"cyber_xray",
];

const BOOT_TOKEN_NAMES = [
	"--boot-bg",
	"--boot-title",
	"--boot-subtitle",
	"--boot-logo",
	"--boot-logo-bg",
	"--boot-logo-border",
] as const;

const GHOST_TOKEN_RE =
	/--(?:brand-accent-bg|brand-accent|purple-fg|blue-fg|orange-fg|pink-fg|cyan-fg|cyan|surface-warning|border-warning|text-warning|foreground|line-dark|paper-dark|muted-light|danger-strong)\b/;
const ODONTO_MUTED_FALLBACK_RE = /var\(\s*--odontogram-ink-muted\s*,/;
const GHOST_HEX_FALLBACK_RE = /var\(\s*(--[\w-]+)\s*,\s*#[0-9a-fA-F]{3,8}\s*\)/g;
const CSS_DECL_RE = /(?:^|[{;}])\s*(--[\w-]+)\s*:/g;
const CSS_AT_PROP_RE = /@property\s+(--[\w-]+)/g;
const JS_PROP_DECL_RE = /setProperty\(\s*["'`](--[\w-]+)["'`]|["'`](--[\w-]+)["'`]\s*:/g;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function stripCommentsPreserveLines(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
		.replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

function isTestPath(filePath: string): boolean {
	const norm = filePath.replace(/\\/g, "/");
	return (
		norm.includes("/__tests__/") ||
		norm.includes("/tests/") ||
		/\.(?:test|spec)\./.test(norm)
	);
}

function collectDeclaredCssTokens(dir: string, out = new Set<string>()): Set<string> {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "build") continue;
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			collectDeclaredCssTokens(full, out);
		} else if (entry.isFile()) {
			if (entry.name.endsWith(".css")) {
				const clean = stripCommentsPreserveLines(readFileSync(full, "utf8"));
				for (const m of clean.matchAll(CSS_DECL_RE)) {
					if (m[1]) out.add(m[1]);
				}
				for (const m of clean.matchAll(CSS_AT_PROP_RE)) {
					if (m[1]) out.add(m[1]);
				}
			} else if (/\.(?:tsx?|jsx?)$/.test(entry.name) && !isTestPath(full)) {
				const raw = readFileSync(full, "utf8");
				if (!raw.includes("--")) continue;
				const clean = stripCommentsPreserveLines(raw);
				for (const m of clean.matchAll(JS_PROP_DECL_RE)) {
					const tok = m[1] || m[2];
					if (tok) out.add(tok);
				}
			}
		}
	}
	return out;
}

function findGhostHexFallbacks(content: string, declared: ReadonlySet<string>): string[] {
	const clean = stripCommentsPreserveLines(content);
	const hits: string[] = [];
	GHOST_HEX_FALLBACK_RE.lastIndex = 0;
	let match: RegExpExecArray | null;
	while ((match = GHOST_HEX_FALLBACK_RE.exec(clean)) !== null) {
		const tokenName = match[1];
		if (tokenName && !declared.has(tokenName)) {
			hits.push(match[0]);
		}
	}
	return hits;
}

function scanWebSrcGhostHexFallbacks(dir: string, declared: ReadonlySet<string>, hits: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "build") continue;
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			scanWebSrcGhostHexFallbacks(full, declared, hits);
		} else if (entry.isFile() && /\.(?:css|tsx?|jsx?)$/.test(entry.name) && !isTestPath(full)) {
			const raw = readFileSync(full, "utf8");
			if (!raw.includes("var(")) continue;
			const fileHits = findGhostHexFallbacks(raw, declared);
			for (const h of fileHits) {
				hits.push(`${path.relative(WEB_ROOT, full).replace(/\\/g, "/")} -> ${h}`);
			}
		}
	}
	return hits;
}

function extractGradientStops(value: string): Rgba[] {
	const matches = value.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
	return matches.map((hex) => parseColor(hex));
}

function relativeLuminance(rgb: Rgba): number {
	const lin = (c: number) => {
		const s = c / 255;
		return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
	};
	return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

function assertCleanRenderedTokens(label: string, html: string): void {
	assert.equal(GHOST_TOKEN_RE.test(html), false, `[${label}] leaked ghost CSS token`);
	assert.equal(ODONTO_MUTED_FALLBACK_RE.test(html), false, `[${label}] leaked fallback on --odontogram-ink-muted`);
}

function assertBootThemeContrast(theme: Exclude<ThemeMode, "auto"> | null): void {
	const bgVal = resolveToken(PARSED_TOKENS, "--boot-bg", theme)?.value ?? "";
	const titleVal = resolveToken(PARSED_TOKENS, "--boot-title", theme)?.value ?? "";
	const subVal = resolveToken(PARSED_TOKENS, "--boot-subtitle", theme)?.value ?? "";
	assert.ok(bgVal && titleVal && subVal, `Missing --boot-* values for ${theme ?? ":root"}`);
	const stops = extractGradientStops(bgVal);
	assert.ok(stops.length >= 1, `Expected parseable color stops in --boot-bg for ${theme ?? ":root"}`);
	const titleColor = parseColor(titleVal);
	const subColor = parseColor(subVal);
	for (const bgStop of stops) {
		assert.ok(
			contrastRatio(titleColor, bgStop) >= 4.5,
			`${theme ?? ":root"}: --boot-title contrast < 4.5:1 against stop`,
		);
		assert.ok(
			contrastRatio(subColor, bgStop) >= 4.5,
			`${theme ?? ":root"}: --boot-subtitle contrast < 4.5:1 against stop`,
		);
	}
	if (theme && DARK_6_THEMES.includes(theme)) {
		for (const bgStop of stops) {
			assert.ok(relativeLuminance(bgStop) < 0.05, `${theme}: dark boot background stop must stay dark (no white flash)`);
		}
	}
}

const noop = () => {};

describe("Batch 345: Ghost CSS tokens zero, --boot-* parity, ConsentScopeMismatchBanner & pediatric tokens (6G)", () => {
	it("1. 01-tokens.css mirrors all inline index.html --boot-* tokens with zero dark-mode white flash and AA contrast across all 11 themes", () => {
		for (const tok of BOOT_TOKEN_NAMES) {
			assert.ok(INDEX_HTML_RAW.includes(`${tok}:`), `index.html missing inline ${tok}`);
			assert.ok(resolveToken(PARSED_TOKENS, tok, null), `01-tokens.css :root missing ${tok}`);
			for (const theme of ALL_11_THEMES) {
				assert.ok(resolveToken(PARSED_TOKENS, tok, theme), `01-tokens.css ${theme} missing ${tok}`);
			}
		}

		assertBootThemeContrast(null);
		for (const theme of ALL_11_THEMES) {
			assertBootThemeContrast(theme);
		}

		const splashHtml = renderToStaticMarkup(React.createElement(AppBootSplash));
		const loadingHtml = renderToStaticMarkup(React.createElement(AppLoadingState, { message: "Загрузка" }));
		const unlockHtml = renderToStaticMarkup(
			React.createElement(AppUnlockState, {
				accessMessage: "Доступ",
				adminSecretDraft: "",
				onAdminSecretChange: noop,
				onUnlock: noop,
			}),
		);
		for (const [label, html] of [
			["AppBootSplash", splashHtml],
			["AppLoadingState", loadingHtml],
			["AppUnlockState", unlockHtml],
		] as const) {
			assert.ok(html.includes("--boot-bg"), `[${label}] must bind --boot-bg`);
			assert.ok(html.includes("--boot-title"), `[${label}] must bind --boot-title`);
			assertCleanRenderedTokens(label, html);
		}
	});

	it("2. DemoCase, MobileTabBar, PrescriptionValidationAlert, IncomingCallQuickBookingSection, buttonTokens, pipeline & demo builders emit canonical tokens", () => {
		const demoCase = DEMO_CLINICAL_CASES.all_on_4;
		assert.ok(demoCase);
		const demoHeaderHtml = renderToStaticMarkup(
			React.createElement(DemoCaseHeaderBar, {
				activeRoleKey: "surgeon",
				selectedCaseId: "all_on_4",
				currentCase: demoCase,
				onSelectCase: noop,
				onClose: noop,
			}),
		);
		const demoTimelineHtml = renderToStaticMarkup(
			React.createElement(DemoCaseTreatmentTimeline, {
				stages: [
					{
						id: "st-1",
						stageNumber: 1,
						title: "Диагностика",
						doctorName: "Врач",
						durationDays: 1,
						stageCostRub: 5000,
						status: "completed",
						clinicalDescription: "Осмотр",
						nomenclatureCodes: ["A01.07.001"],
					},
					{
						id: "st-2",
						stageNumber: 2,
						title: "Ортодонтия",
						doctorName: "Врач",
						durationDays: 30,
						stageCostRub: 25000,
						status: "in_progress",
						clinicalDescription: "Капы",
						nomenclatureCodes: ["A16.07.048"],
					},
					{
						id: "st-3",
						stageNumber: 3,
						title: "Контроль",
						doctorName: "Врач",
						durationDays: 1,
						stageCostRub: 3000,
						status: "planned",
						clinicalDescription: "Проверка",
						nomenclatureCodes: ["A01.07.001"],
					},
				],
				activeRoleKey: "orthodontist",
				clinicalDetails: {
					orthoCase: {
						systemType: "Элайнеры",
						biteDiagnosisRu: "Скученность",
						angleClass: "I",
						currentAlignerTray: 3,
						totalAlignerTrays: 12,
						progressPercent: 25,
						attachmentTeeth: [13, 23],
						iprProtocolRu: "0.2 мм",
					},
				},
			}),
		);
		assert.ok(demoHeaderHtml.includes("var(--teal-surface)"));
		assert.ok(demoHeaderHtml.includes("var(--primary-text)"));
		assert.ok(demoTimelineHtml.includes("var(--ok-bg)"));
		assert.ok(demoTimelineHtml.includes("var(--ok-fg)"));
		assert.ok(demoTimelineHtml.includes("var(--primary-fg)"));
		assert.equal(demoTimelineHtml.includes("color:#ffffff"), false);
		assert.equal(demoTimelineHtml.includes("#6366f1"), false);
		assertCleanRenderedTokens("DemoCaseHeaderBar", demoHeaderHtml);
		assertCleanRenderedTokens("DemoCaseTreatmentTimeline", demoTimelineHtml);

		const hadDocument = Object.prototype.hasOwnProperty.call(globalThis, "document");
		const origDocument: unknown = Reflect.get(globalThis, "document");
		if (hadDocument) Reflect.deleteProperty(globalThis, "document");
		let mobileTabHtml = "";
		try {
			mobileTabHtml = renderToStaticMarkup(
				React.createElement(MobileTabBar, {
					currentView: "schedule",
					onSelectView: noop,
					initialMoreOpen: true,
				}),
			);
		} finally {
			if (hadDocument) Reflect.set(globalThis, "document", origDocument);
		}
		assert.ok(mobileTabHtml.includes("var(--violet-50)") && mobileTabHtml.includes("var(--violet-700)"));
		assert.ok(mobileTabHtml.includes("var(--info-bg)") && mobileTabHtml.includes("var(--info-fg)"));
		assert.ok(mobileTabHtml.includes("var(--warn-bg)") && mobileTabHtml.includes("var(--warn-fg)"));
		assert.ok(mobileTabHtml.includes("var(--ok-bg)") && mobileTabHtml.includes("var(--ok-fg)"));
		assert.ok(mobileTabHtml.includes("var(--teal-surface)") && mobileTabHtml.includes("var(--primary-text)"));
		assertCleanRenderedTokens("MobileTabBar", mobileTabHtml);

		const rxAlertHtml = renderToStaticMarkup(
			React.createElement(PrescriptionValidationAlert, {
				validation: {
					isValid: false,
					errors: ["Укажите дозировку препарата"],
					warnings: ["Проверьте кратность приёма"],
				},
			}),
		);
		assert.ok(rxAlertHtml.includes("var(--warn-bg)"));
		assert.ok(rxAlertHtml.includes("var(--warn-border)"));
		assert.ok(rxAlertHtml.includes("var(--warn-fg)"));
		assert.equal(rxAlertHtml.includes("#fffbeb"), false);
		assert.equal(rxAlertHtml.includes("#fef3c7"), false);
		assert.equal(rxAlertHtml.includes("#92400e"), false);
		assertCleanRenderedTokens("PrescriptionValidationAlert", rxAlertHtml);

		const quickBookingHtml = renderToStaticMarkup(
			React.createElement(IncomingCallQuickBookingSection, {
				ctrl: {
					somaticAlerts: [{ id: "pain-1", label: "Острая боль", category: "pain", severity: "high", icon: "" }],
					quickSlots: [
						{
							type: "today_urgent",
							title: "Сегодня 16:00",
							subtitle: "Окно",
							time: "16:00",
							badgeClass: "",
							buttonClass: "",
						},
					],
					showQuickBooking: false,
					setShowQuickBooking: noop,
					handleQuickBook: noop,
				},
			}),
		);
		assert.ok(quickBookingHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(quickBookingHtml.includes("border-[var(--bad-line)]"));
		assert.equal(quickBookingHtml.includes("text-white"), false);
		assertCleanRenderedTokens("IncomingCallQuickBookingSection", quickBookingHtml);

		for (const [k, cls] of Object.entries(BUTTON_CLASSES)) {
			assertCleanRenderedTokens(`BUTTON_CLASSES.${k}`, cls);
		}
		assert.ok(BUTTON_CLASSES.secondary.includes("text-[var(--ink)]"));

		assert.equal(STAGE_CONFIG.awaiting_decision.accentColor, "var(--info-fg)");
		assert.equal(STAGE_CONFIG.awaiting_decision.badgeBg, "var(--info-bg)");
		assert.equal(STAGE_CONFIG.awaiting_decision.badgeBorder, "var(--info-border)");
		assert.equal(STAGE_CONFIG.awaiting_decision.badgeText, "var(--info-fg)");
		assertCleanRenderedTokens("STAGE_CONFIG", JSON.stringify(STAGE_CONFIG));

		const missingStamp = STAMP_ITEMS.find((s) => s.state === "Missing");
		assert.ok(missingStamp);
		assert.equal(missingStamp.activeClass, "bg-[var(--muted)] text-[var(--paper)]");
		assert.ok(missingStamp.badgeClass.includes("text-[var(--ink-2)]"));
		assertCleanRenderedTokens("STAMP_ITEMS", JSON.stringify(STAMP_ITEMS));

		assertCleanRenderedTokens("getDemoDashboardAnalytics", JSON.stringify(getDemoDashboardAnalytics()));
		assertCleanRenderedTokens("getDemoShowcaseStaff", JSON.stringify(getDemoShowcaseStaff()));
	});

	it("3. ConsentScopeMismatchBanner & all pediatric modules emit bare semantic tokens without inline amber/rgba or --odontogram-ink-muted fallbacks", () => {
		const consentHtml = renderToStaticMarkup(
			React.createElement(ConsentScopeMismatchBanner, {
				mismatch: {
					hasMismatch: true,
					warningTitle: "Добавлена хирургическая процедура",
					uncoveredProcedureNames: ["Удаление зуба 48"],
					missingConsentKeys: ["surgery"],
					suggestedActionLabel: "Оформить доп. согласие",
				},
				onFormAddendumConsent: noop,
				onMarkAddendumSigned: noop,
			}),
		);
		assert.ok(consentHtml.includes("var(--warn-bg)"));
		assert.ok(consentHtml.includes("var(--warn-border)"));
		assert.ok(consentHtml.includes("var(--warn-fg)"));
		assert.equal(consentHtml.includes("rgba(217, 119, 6"), false);
		assert.equal(consentHtml.includes("--amber"), false);
		assert.equal(consentHtml.includes("#d97706"), false);
		assert.equal(consentHtml.includes("#b45309"), false);
		assertCleanRenderedTokens("ConsentScopeMismatchBanner", consentHtml);

		const timeline = calculateEruptionTimelineByAge(7.5);
		const cariogramInput = { cariesRiskLevel: "low" as const };
		const cariogramResult = calculateCariogramRisk(cariogramInput);
		const upperRow = [16, 55, 54, 53, 52, 51, 61, 62, 63, 64, 65, 26];
		const lowerRow = [46, 85, 84, 83, 82, 81, 71, 72, 73, 74, 75, 36];

		const pediatricRenders: ReadonlyArray<readonly [string, string]> = [
			[
				"MobileQuadrantGrid",
				renderToStaticMarkup(
					React.createElement(MobileQuadrantGrid, {
						quadrants: buildMobileQuadrants(false),
						currentQuadrant: "Q1",
						onSelectQuadrant: noop,
					}),
				),
			],
			[
				"PediatricCariogramTab",
				renderToStaticMarkup(
					React.createElement(PediatricCariogramTab, {
						cariogramInput,
						onCariogramInputChange: noop,
						cariogramResult,
						onInsertCariogramToMedicalCard: noop,
					}),
				),
			],
			[
				"PediatricMixedDentitionModal",
				renderToStaticMarkup(
					React.createElement(PediatricMixedDentitionModal, {
						isOpen: true,
						onClose: noop,
					}),
				),
			],
			[
				"PediatricArchVisualizer",
				renderToStaticMarkup(
					React.createElement(PediatricArchVisualizer, {
						selectedAge: 7.5,
						hasFirstPermanentMolars: true,
						upperRow,
						lowerRow,
						timelineAnalysis: timeline,
						onApplyAgeArch: noop,
					}),
				),
			],
			[
				"PediatricFranklSection",
				(() => {
					const full = renderToStaticMarkup(
						React.createElement(PediatricFranklSection, {
							rating: 3,
							onChangeRating: noop,
							onOpenParentMemo: noop,
						}),
					);
					const ownStart = full.indexOf("Рекомендации родителям");
					assert.ok(ownStart >= 0, "PediatricFranklSection missing own header");
					return full.slice(ownStart);
				})(),
			],
			[
				"PediatricQuickProtocols",
				renderToStaticMarkup(
					React.createElement(PediatricQuickProtocols, {
						onApplyPrimaryNorm: noop,
						onApplyFirstMolarNorm: noop,
						onApplyEarlyMixedNorm: noop,
						onApplyPermanentNorm: noop,
						onApplyProcedurePreset: noop,
						onInsertCariogramToClinicalNote: noop,
					}),
				),
			],
			[
				"PediatricResorptionTimeline",
				renderToStaticMarkup(
					React.createElement(PediatricResorptionTimeline, {
						selectedAge: 7.5,
						onSelectAge: noop,
						timelineAnalysis: timeline,
						hasFirstPermanentMolars: true,
						upperRow,
						lowerRow,
						onApplyAgeArch: noop,
					}),
				),
			],
		];

		for (const [label, html] of pediatricRenders) {
			assert.ok(html.includes("var(--odontogram-ink-muted)"), `[${label}] must bind bare var(--odontogram-ink-muted)`);
			assert.equal(html.includes("#64748b"), false, `[${label}] leaked #64748b`);
			assert.equal(html.includes("#f8fafc"), false, `[${label}] leaked #f8fafc`);
			assert.equal(html.includes("#e2e8f0"), false, `[${label}] leaked #e2e8f0`);
			assertCleanRenderedTokens(label, html);
		}
	});

	it("4. MobileTabBar.css covers all 6 dark themes with --teal-soft + safe-area & 11-theme WCAG AA holds for all migrated token pairs", () => {
		const ast = postcss.parse(MOBILE_TAB_BAR_CSS, { from: "MobileTabBar.css" });
		const darkIconWrapDecls: string[] = [];
		const darkSelectors: string[] = [];
		ast.walkRules((rule) => {
			if (rule.selector.includes(".mobile-tab-item.active .mobile-tab-icon-wrap") && rule.selector.includes("data-theme=")) {
				darkSelectors.push(rule.selector);
				rule.walkDecls("background", (d) => darkIconWrapDecls.push(d.value.trim()));
			}
		});
		assert.deepEqual(darkIconWrapDecls, ["var(--teal-soft)"]);
		for (const theme of DARK_6_THEMES) {
			assert.ok(
				darkSelectors.some((sel) => sel.includes(`[data-theme="${theme}"]`)),
				`MobileTabBar.css active icon wrap missing dark theme selector for ${theme}`,
			);
		}
		assert.ok(MOBILE_TAB_BAR_CSS.includes("env(safe-area-inset-bottom"));
		assert.ok(MOBILE_TAB_BAR_CSS.includes("min-height: 52px"));
		assert.ok(MOBILE_TAB_BAR_CSS.includes("min-width: 44px"));

		const pairs: ReadonlyArray<readonly [string, string, string]> = [
			["--primary-text", "--teal-surface", "--paper-soft"],
			["--violet-700", "--violet-50", "--paper-soft"],
			["--info-fg", "--info-bg", "--paper-soft"],
			["--warn-fg", "--warn-bg", "--paper-soft"],
			["--ok-fg", "--ok-bg", "--paper-soft"],
			["--bad-fg", "--bad-bg", "--paper"],
			["--muted", "--paper-soft", "--paper"],
			["--ink", "--paper", "--bg"],
			["--paper", "--muted", "--paper"],
			["--ink-2", "--paper-soft", "--paper"],
			["--primary-fg", "--primary", "--paper"],
			["--odontogram-ink-muted", "--odontogram-surface", "--odontogram-paper"],
			["--odontogram-ink-muted", "--odontogram-paper", "--odontogram-paper"],
		];
		for (const theme of ALL_11_THEMES) {
			for (const [fgTok, bgTok, underTok] of pairs) {
				const fgDef = resolveToken(PARSED_ODONTO_TOKENS, fgTok, theme);
				const bgDef = resolveToken(PARSED_ODONTO_TOKENS, bgTok, theme);
				const underDef = resolveToken(PARSED_ODONTO_TOKENS, underTok, theme);
				assert.ok(fgDef && bgDef && underDef, `${theme}: missing token in ${fgTok}/${bgTok}/${underTok}`);
				const underRaw = parseColor(underDef.value);
				const under = underRaw[3] < 1 ? alphaOver(underRaw, parseColor("#000000")) : underRaw;
				const bgRaw = parseColor(bgDef.value);
				const bg = bgRaw[3] < 1 ? alphaOver(bgRaw, under) : bgRaw;
				const fgRaw = parseColor(fgDef.value);
				const fg = fgRaw[3] < 1 ? alphaOver(fgRaw, bg) : fgRaw;
				assert.ok(
					contrastRatio(fg, bg) >= 4.5,
					`${theme}: ${fgTok} on ${bgTok} failed WCAG AA (${contrastRatio(fg, bg).toFixed(2)}:1)`,
				);
			}
		}
	});

	it("5. Repo-wide apps/web/src has 0 undeclared var(--x, #hex) hits and BUTTON_CLASSES passes ghost-token guard", () => {
		const declared = collectDeclaredCssTokens(WEB_SRC);
		const hits = scanWebSrcGhostHexFallbacks(WEB_SRC, declared);
		assert.deepEqual(hits, [], `Unexpected undeclared var(--x, #hex) hits:\n${hits.join("\n")}`);
		assert.deepEqual(findGhostHexFallbacks(Object.values(BUTTON_CLASSES).join(" "), declared), []);

		// Negative proof: ghost token detector catches injected regressions and ignores declared/commented tokens
		assert.deepEqual(
			findGhostHexFallbacks('style={{ color: "var(--brand-accent, #6366f1)" }}', declared),
			["var(--brand-accent, #6366f1)"],
		);
		assert.deepEqual(
			findGhostHexFallbacks('backgroundColor: "var(--surface-warning, #fffbeb)"', declared),
			["var(--surface-warning, #fffbeb)"],
		);
		assert.deepEqual(
			findGhostHexFallbacks('/* color: var(--brand-accent, #6366f1); */ color: var(--warn-fg, #92400e);', declared),
			[],
		);
		assert.throws(() => assertCleanRenderedTokens("SyntheticGhost", 'class="text-[var(--muted-light)]"'));
		assert.throws(() => assertCleanRenderedTokens("SyntheticOdonto", 'class="text-[var(--odontogram-ink-muted,var(--muted))]"'));
	});
});
