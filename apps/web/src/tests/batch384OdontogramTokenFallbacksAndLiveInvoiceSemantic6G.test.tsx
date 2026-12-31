/**
 * apps/web/src/tests/batch384OdontogramTokenFallbacksAndLiveInvoiceSemantic6G.test.tsx
 *
 * 6G behavioral, PostCSS AST, and 11-theme WCAG 2.1 AA suite for Batch384:
 * 1. All 18 target files in `components/odontogram/` emit bare semantic CSS variables
 *    with zero redundant `var(--*, var(--*))` token-to-token fallbacks.
 * 2. LiveInvoice*, TOOTH_STATE_ACTIONS ("Healthy"/"Root_Canal_Treated"), and
 *    `buildPrimaryRadialItems` ("healthy") emit semantic `--ok-*` / `--info-*` tokens
 *    (zero raw Tailwind `emerald-*` / `cyan-*` utilities) with `shrink-0 text-current` icons.
 * 3. `odontogramMobileQuadrants.css` parses cleanly via PostCSS AST with bare
 *    `--odontogram-border-subtle`, `--odontogram-paper`, `--odontogram-ink` declarations.
 * 4. Every semantic color pair used by `LiveInvoice*`, `TOOTH_STATE_ACTIONS`,
 *    `odontogramMobileQuadrants.css`, and `Pediatric*` meets WCAG 2.1 AA (`>= 4.5:1`)
 *    across all 11 clinical themes (`light`, `dark`, `night`, `oled`, `calm_teal`,
 *    `contrast`, `sakura`, `ocean`, `emerald`, `cyber_xray`, `warm_sand`).
 * 5. `AiAnalysisMenuButtons` preserves Mandate 8e clinical autonomy on idle and on
 *    all sibling actions while guarding duplicate clicks on the in-flight secondary
 *    radiology AI report request via `aria-busy="true"`.
 *
 * NOTE: zero `readFileSync` inside `it(...)` (stylesheet reads run once at module load).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { calculateCariogramRisk, calculateEruptionTimelineByAge } from "@dental/shared";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AiAnalysisImagingButtons } from "../components/odontogram/AiAnalysisImagingButtons.js";
import { AiAnalysisMenuButtons } from "../components/odontogram/AiAnalysisMenuButtons.js";
import { ClinicalPlanningButtons } from "../components/odontogram/ClinicalPlanningButtons.js";
import { LiveInvoiceCategoryBreakdown } from "../components/odontogram/LiveInvoiceCategoryBreakdown.js";
import { LiveInvoiceHeader } from "../components/odontogram/LiveInvoiceHeader.js";
import { LiveInvoiceItemRow } from "../components/odontogram/LiveInvoiceItemRow.js";
import { LiveInvoiceItemsList } from "../components/odontogram/LiveInvoiceItemsList.js";
import { LiveInvoiceSummaryFooter } from "../components/odontogram/LiveInvoiceSummaryFooter.js";
import { MobileQuadrantGrid } from "../components/odontogram/MobileQuadrantGrid.js";
import { MobileQuadrantTabs } from "../components/odontogram/MobileQuadrantTabs.js";
import { MobileQuadrantTopBar } from "../components/odontogram/MobileQuadrantTopBar.js";
import { OdontogramModule, TOOTH_STATE_ACTIONS } from "../components/odontogram/OdontogramModule.js";
import { OdontogramStampPalette } from "../components/odontogram/OdontogramStampPalette.js";
import { PediatricCariogramTab } from "../components/odontogram/PediatricCariogramTab.js";
import { ToothStateAuditPanel } from "../components/odontogram/ToothStateAuditPanel.js";
import { WheelerToothArch } from "../components/odontogram/WheelerToothArch.js";
import { Tooth46StandToggles } from "../components/odontogram/gate0/Tooth46StandToggles.js";
import { buildMobileQuadrants } from "../components/odontogram/mobileQuadrantData.js";
import { PediatricArchVisualizer } from "../components/odontogram/pediatricModal/PediatricArchVisualizer.js";
import { PediatricFranklSection } from "../components/odontogram/pediatricModal/PediatricFranklSection.js";
import { PediatricQuickProtocols } from "../components/odontogram/pediatricModal/PediatricQuickProtocols.js";
import { PediatricResorptionTimeline } from "../components/odontogram/pediatricModal/PediatricResorptionTimeline.js";
import { ToothRadialResorptionBar } from "../components/odontogram/radialMenu/ToothRadialResorptionBar.js";
import { buildPrimaryRadialItems } from "../components/odontogram/radialMenu/radialMenuPresets.js";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext.js";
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
const ODONTO_THEME_RAW = [
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemeTokens.css"), "utf8"),
	readFileSync(path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramThemePalette.css"), "utf8"),
].join("\n");
const MOBILE_QUADRANTS_CSS_RAW = readFileSync(
	path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramMobileQuadrants.css"),
	"utf8",
);
const NORMALIZED_ODONTO_THEME_RAW = ODONTO_THEME_RAW.replace(
	/(?<!:root)\[data-theme="([^"]+)"\]/g,
	':root[data-theme="$1"]',
);
const PARSED_TOKENS = parseTokensCss(`${TOKENS_RAW}\n${NORMALIZED_ODONTO_THEME_RAW}`);
const MOBILE_QUADRANTS_AST = postcss.parse(MOBILE_QUADRANTS_CSS_RAW, {
	from: "odontogramMobileQuadrants.css",
});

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

const TOKEN_TO_TOKEN_FALLBACK_RE = /var\(\s*--[\w-]+\s*,\s*var\(/;
const RAW_EMERALD_CYAN_RE = /\b(?:text|bg|border|hover:border|dark:text)-(?:emerald|cyan)-\d{2,3}(?:\/\d+)?\b/;
const noop = () => {};

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

describe("Batch384: odontogram token-to-token fallback purge & LiveInvoice semantic tokens (6G)", () => {
	it("1. All 17 SSR-rendered odontogram components emit zero var(--*, var(--*)) fallbacks", () => {
		const cariogramInput = { cariesRiskLevel: "high" as const };
		const cariogramResult = calculateCariogramRisk(cariogramInput);
		const timeline = calculateEruptionTimelineByAge(7.0);
		const quadrants = buildMobileQuadrants(false);
		const mockCtx: Partial<AppLogicContextType> = {
			odontogramUseSurfaces: true,
			activePatient: null,
			activeDoctor: null,
			auth: null,
		};

		const surfaces: ReadonlyArray<readonly [string, string]> = [
			[
				"AiAnalysisImagingButtons",
				renderToStaticMarkup(
					React.createElement(AiAnalysisImagingButtons, {
						isSmartOpgOpen: true,
						setIsSmartOpgOpen: noop,
						isOrthoCephOpen: false,
						setIsOrthoCephOpen: noop,
						onPrintOdontogramA4: noop,
						onCloseMenu: noop,
					}),
				),
			],
			[
				"AiAnalysisMenuButtons",
				renderToStaticMarkup(
					React.createElement(AiAnalysisMenuButtons, {
						isSmartOpgOpen: true,
						setIsSmartOpgOpen: noop,
						isOrthoCephOpen: false,
						setIsOrthoCephOpen: noop,
						onOpenPediatricModal: noop,
						onLoadRadiologyAiReport: noop,
						radiologyAiLoading: false,
						onPrintOdontogramA4: noop,
						onCloseMenu: noop,
					}),
				),
			],
			[
				"ClinicalPlanningButtons",
				renderToStaticMarkup(
					React.createElement(ClinicalPlanningButtons, {
						onOneClickLabOrder: noop,
						selectedTeeth: [16],
						setIsPlanWizardOpen: noop,
						onToggleEstimator: noop,
						isEstimatorOpen: true,
						onCloseMenu: noop,
					}),
				),
			],
			[
				"MobileQuadrantGrid",
				renderToStaticMarkup(
					React.createElement(MobileQuadrantGrid, {
						quadrants,
						currentQuadrant: "Q1",
						onSelectQuadrant: noop,
					}),
				),
			],
			[
				"MobileQuadrantTabs",
				renderToStaticMarkup(
					React.createElement(MobileQuadrantTabs, {
						currentQuadrant: "Q2",
						onSelectQuadrant: noop,
						isPediatricEffective: false,
					}),
				),
			],
			[
				"MobileQuadrantTopBar",
				renderToStaticMarkup(
					React.createElement(MobileQuadrantTopBar, {
						currentQuadrant: "all",
						allTeethCount: "32",
						onSelectQuadrant: noop,
					}),
				),
			],
			[
				"OdontogramModule",
				renderToStaticMarkup(
					React.createElement(
						AppLogicProvider,
						{ value: mockCtx as AppLogicContextType },
						React.createElement(OdontogramModule, { patientId: "pat-b384" }),
					),
				),
			],
			[
				"OdontogramStampPalette",
				renderToStaticMarkup(
					React.createElement(OdontogramStampPalette, {
						activeStampTool: null,
						setActiveStampTool: noop,
						handleQuickTriggerState: noop,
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
						pediatricIndicesError: "Нет связи с сервером",
						onRetryPediatricIndices: noop,
						pediatricIndices: {
							patientId: "pat-b384",
							calculatedAt: "2026-12-31T00:00:00Z",
							indices: {
								cariesActivity: "high",
								primary: { kp: 2, k: 1, p: 1 },
								permanent: { kpuZ: 1, k: 1, p: 0, u: 0 },
								totalMixedIndex: 3,
								fedorovVolodkina: { score: 2.2, ratingText: "удовлетворительная" },
							},
						} as never,
						onInsertCariogramToMedicalCard: noop,
					}),
				),
			],
			[
				"ToothStateAuditPanel",
				renderToStaticMarkup(
					React.createElement(ToothStateAuditPanel, {
						patientId: "pat-b384",
						toothNumber: 16,
					}),
				),
			],
			[
				"WheelerToothArch",
				renderToStaticMarkup(
					React.createElement(WheelerToothArch, {
						mode: "history",
						teethData: [{ toothNumber: 16, state: "Missing" }],
						renderMode: "vector25d",
					}),
				),
			],
			[
				"Tooth46StandToggles",
				renderToStaticMarkup(
					React.createElement(Tooth46StandToggles, {
						layers: { roots: true, enamel: true, pulp: true, canals: true, caries: false },
						activePreset: null,
						onSelectPreset: noop,
						onToggle: noop,
					}),
				),
			],
			[
				"PediatricArchVisualizer",
				renderToStaticMarkup(
					React.createElement(PediatricArchVisualizer, {
						selectedAge: 7.0,
						hasFirstPermanentMolars: true,
						upperRow: [55, 54, 53, 52, 51, 61, 62, 63, 64, 65, 16, 26],
						lowerRow: [85, 84, 83, 82, 81, 71, 72, 73, 74, 75, 46, 36],
						timelineAnalysis: timeline,
						onApplyAgeArch: noop,
					}),
				),
			],
			[
				"PediatricFranklSection",
				renderToStaticMarkup(
					React.createElement(PediatricFranklSection, {
						rating: 4,
						onChangeRating: noop,
						onOpenParentMemo: noop,
					}),
				),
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
						selectedAge: 7.0,
						onSelectAge: noop,
						timelineAnalysis: timeline,
						hasFirstPermanentMolars: true,
						upperRow: [55, 54, 53, 52, 51, 61, 62, 63, 64, 65, 16, 26],
						lowerRow: [85, 84, 83, 82, 81, 71, 72, 73, 74, 75, 46, 36],
						onApplyAgeArch: noop,
					}),
				),
			],
			[
				"ToothRadialResorptionBar",
				renderToStaticMarkup(
					React.createElement(ToothRadialResorptionBar, {
						isPrimary: true,
						iropz: 0.75,
						currentState: "Caries",
						onSelectState: noop,
						onClose: noop,
					}),
				),
			],
		];

		for (const [label, html] of surfaces) {
			// PediatricFranklSection's out-of-scope child FranklStrategiesCard lives in components/pediatric/;
			// slice to PediatricFranklSection's own chrome (matching Batch118's convention) and report child in Blast-Radius.
			const slice =
				label === "PediatricFranklSection"
					? html.slice(html.indexOf("Рекомендации родителям"))
					: html;
			assert.equal(
				TOKEN_TO_TOKEN_FALLBACK_RE.test(slice),
				false,
				`[${label}] leaked redundant var(--*, var(--*)) fallback`,
			);
		}

		// Positive check: key bare variables actually rendered
		const cariogramHtml = surfaces.find(([l]) => l === "PediatricCariogramTab")?.[1] ?? "";
		assert.ok(cariogramHtml.includes("border-[var(--danger-line)]"));
		assert.ok(cariogramHtml.includes("text-[var(--danger-ink)]"));
		assert.ok(cariogramHtml.includes("bg-[var(--odontogram-surface)]"));
		const radialHtml = surfaces.find(([l]) => l === "ToothRadialResorptionBar")?.[1] ?? "";
		assert.ok(radialHtml.includes("text-[var(--warning-ink)]"));
		assert.ok(radialHtml.includes("border-[var(--warning-line)]"));
		const wheelerHtml = surfaces.find(([l]) => l === "WheelerToothArch")?.[1] ?? "";
		assert.ok(wheelerHtml.includes("border-[var(--line-strong)]"));
	});

	it("2. LiveInvoice*, TOOTH_STATE_ACTIONS, and radialMenuPresets use semantic --ok-*/--info-* tokens and text-current icons", () => {
		const liveInvoiceRendered: ReadonlyArray<readonly [string, string]> = [
			[
				"LiveInvoiceCategoryBreakdown",
				renderToStaticMarkup(
					React.createElement(LiveInvoiceCategoryBreakdown, {
						categoryBreakdown: { Терапия: { count: 2, subtotal: 9000 } },
					}),
				),
			],
			[
				"LiveInvoiceHeader",
				renderToStaticMarkup(
					React.createElement(LiveInvoiceHeader, { itemsCount: 3, onClose: noop }),
				),
			],
			[
				"LiveInvoiceItemRow",
				renderToStaticMarkup(
					React.createElement(LiveInvoiceItemRow, {
						item: {
							toothNumber: 26,
							code: "A16.07.002",
							category: "Терапия",
							title: "Восстановление пломбой",
							price: 4500,
							amountKopecks: 450000,
							quantity: 1,
						},
						onUpdateQty: noop,
						onExcludeItem: noop,
					}),
				),
			],
			[
				"LiveInvoiceItemsList(empty)",
				renderToStaticMarkup(
					React.createElement(LiveInvoiceItemsList, {
						baseItems: [],
						visibleBaseItems: [],
						visibleItemsLimit: 30,
						onSetVisibleItemsLimit: noop,
						onUpdateQty: noop,
						onExcludeItem: noop,
					}),
				),
			],
			[
				"LiveInvoiceSummaryFooter",
				renderToStaticMarkup(
					React.createElement(LiveInvoiceSummaryFooter, {
						grossTotalPrice: 9000,
						totalDiscountKopecks: 90000,
						netTotalPrice: 8100,
						discountPercent: 10,
						onCreateInvoice: noop,
						onOpenFiscalModal: noop,
						onExportToPlan: noop,
						onPrint: noop,
					}),
				),
			],
		];

		for (const [label, html] of liveInvoiceRendered) {
			assert.equal(RAW_EMERALD_CYAN_RE.test(html), false, `[${label}] leaked raw emerald/cyan Tailwind utility`);
		}

		const headerHtml = liveInvoiceRendered.find(([l]) => l === "LiveInvoiceHeader")?.[1] ?? "";
		assert.ok(headerHtml.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)]"));
		assert.ok(headerHtml.includes("bg-[var(--info-bg)] text-[var(--info-fg)]"));
		assert.ok(headerHtml.includes("shrink-0 text-current"));

		const rowHtml = liveInvoiceRendered.find(([l]) => l === "LiveInvoiceItemRow")?.[1] ?? "";
		assert.ok(rowHtml.includes("text-[var(--info-fg)] bg-[var(--info-bg)]"));
		assert.ok(rowHtml.includes("hover:border-[var(--info-border)]/60"));

		const footerHtml = liveInvoiceRendered.find(([l]) => l === "LiveInvoiceSummaryFooter")?.[1] ?? "";
		assert.ok(footerHtml.includes("text-[var(--ok-fg)]"));

		// TOOTH_STATE_ACTIONS semantic check
		for (const state of ["Healthy", "Root_Canal_Treated"] as const) {
			const action = TOOTH_STATE_ACTIONS.find((a) => a.state === state);
			assert.ok(action, `Missing TOOTH_STATE_ACTIONS entry for ${state}`);
			assert.equal(RAW_EMERALD_CYAN_RE.test(action.className), false, `${state} leaked raw emerald/cyan`);
			assert.ok(action.className.includes("bg-[var(--ok-bg)]"));
			assert.ok(action.className.includes("text-[var(--ok-fg)]"));
		}

		// radialMenuPresets check (both adult and deciduous icons)
		for (const isPrimary of [false, true]) {
			const healthy = buildPrimaryRadialItems(isPrimary).find((item) => item.id === "healthy");
			assert.ok(healthy, `Missing healthy radial item (isPrimary=${isPrimary})`);
			assert.equal(healthy.color, "text-[var(--ok-fg)]");
			const iconMarkup = renderToStaticMarkup(React.createElement(React.Fragment, null, healthy.icon));
			assert.equal(RAW_EMERALD_CYAN_RE.test(iconMarkup), false);
			assert.ok(iconMarkup.includes("text-current shrink-0"));
		}
	});

	it("3. odontogramMobileQuadrants.css emits bare semantic variables via PostCSS AST", () => {
		const seen = new Map<string, string>();
		MOBILE_QUADRANTS_AST.walkRules(".gost-keypad-btn", (rule) => {
			rule.walkDecls((decl) => {
				seen.set(decl.prop, decl.value.trim());
				assert.equal(
					TOKEN_TO_TOKEN_FALLBACK_RE.test(decl.value),
					false,
					`Unexpected fallback in ${decl.prop}: ${decl.value}`,
				);
			});
		});
		assert.equal(seen.get("border"), "1px solid var(--odontogram-border-subtle)");
		assert.equal(seen.get("background"), "var(--odontogram-paper)");
		assert.equal(seen.get("color"), "var(--odontogram-ink)");
	});

	it("4. Semantic tokens used by Batch384 pass WCAG 2.1 AA (>= 4.5:1) across all 11 themes", () => {
		const requiredTokens = [
			"--ok-bg",
			"--ok-fg",
			"--ok-border",
			"--info-bg",
			"--info-fg",
			"--info-border",
			"--danger-line",
			"--danger-ink",
			"--danger-soft",
			"--warning-line",
			"--warning-ink",
			"--warning-soft",
			"--odontogram-surface",
			"--odontogram-surface-hover",
			"--odontogram-border-subtle",
			"--odontogram-paper",
			"--odontogram-ink",
			"--odontogram-ink-muted",
			"--primary-text",
			"--line-strong",
		] as const;

		const pairs: ReadonlyArray<readonly [string, string, string?]> = [
			["--ok-fg", "--paper"],
			["--ok-fg", "--paper-soft"],
			["--ok-fg", "--paper-strong"],
			["--ok-fg", "--ok-bg", "--paper-soft"],
			["--ok-fg", "--ok-bg", "--paper-strong"],
			["--info-fg", "--info-bg", "--paper-soft"],
			["--info-fg", "--info-bg", "--paper-strong"],
			["--info-fg", "--paper-soft"],
			["--danger-ink", "--danger-soft", "--paper"],
			["--warning-ink", "--warning-soft", "--paper"],
			["--odontogram-ink", "--odontogram-paper"],
			["--odontogram-ink", "--odontogram-surface"],
			["--odontogram-ink-muted", "--odontogram-paper"],
			["--odontogram-ink-muted", "--odontogram-surface"],
		];

		for (const theme of ALL_11_THEMES) {
			for (const tok of requiredTokens) {
				assert.ok(resolveToken(PARSED_TOKENS, tok, theme), `${theme}: missing token ${tok}`);
			}
			for (const [fgTok, bgTok, viaTok] of pairs) {
				const fg = parseColor(resolveToken(PARSED_TOKENS, fgTok, theme)!.value);
				let bg = parseColor(resolveToken(PARSED_TOKENS, bgTok, theme)!.value);
				if (bg[3] < 1) {
					bg = alphaOver(bg, parseColor(resolveToken(PARSED_TOKENS, viaTok ?? "--paper", theme)!.value));
				}
				const ratio = contrastRatio(fg, bg);
				assert.ok(ratio >= 4.5, `${theme}: ${fgTok} on ${bgTok} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}
	});

	it("5. AiAnalysisMenuButtons preserves Mandate 8e autonomy (idle + sibling CTAs unlocked, in-flight secondary guarded)", () => {
		const idleHtml = renderToStaticMarkup(
			React.createElement(AiAnalysisMenuButtons, {
				isSmartOpgOpen: false,
				setIsSmartOpgOpen: noop,
				isOrthoCephOpen: false,
				setIsOrthoCephOpen: noop,
				onOpenPediatricModal: noop,
				onLoadRadiologyAiReport: noop,
				radiologyAiLoading: false,
				onPrintOdontogramA4: noop,
				onCloseMenu: noop,
			}),
		);
		assert.equal(/disabled=""/.test(idleHtml), false, "No button may be disabled when idle");
		assert.equal(idleHtml.includes('aria-busy="true"'), false);

		const busyHtml = renderToStaticMarkup(
			React.createElement(AiAnalysisMenuButtons, {
				isSmartOpgOpen: false,
				setIsSmartOpgOpen: noop,
				isOrthoCephOpen: false,
				setIsOrthoCephOpen: noop,
				onOpenPediatricModal: noop,
				onLoadRadiologyAiReport: noop,
				radiologyAiLoading: true,
				onPrintOdontogramA4: noop,
				onCloseMenu: noop,
			}),
		);
		assert.ok(busyHtml.includes('aria-busy="true"'));
		assert.ok(busyHtml.includes("Загружаем отчёт"));
		assert.doesNotMatch(
			busyHtml,
			/<button[^>]*disabled=""[^>]*data-testid="(?:btn-open-smart-opg|btn-open-ortho-ceph|btn-more-menu-pediatric|print-odontogram-a4-btn)"/,
		);
	});
});
