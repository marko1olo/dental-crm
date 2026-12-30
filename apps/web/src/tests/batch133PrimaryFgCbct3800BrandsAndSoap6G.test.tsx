/**
 * batch133PrimaryFgCbct3800BrandsAndSoap6G.test.tsx
 *
 * Verifies Batch133 fixes:
 * 1. PostCSS AST + WCAG 2.1 AA across all 11 themes + OLED for `--primary-fg` on `--primary`
 *    and `--primary-hover` (including `ocean`, `emerald`, `cyber_xray`), plus `uiPrimitives.css`
 *    `.dnt-cc-btn--primary` and `anamnesisVariantsTopButtons.css` `.anamnesis-top-btn--norm`.
 * 2. Live SSR of `DenteButton`, `DenteCheckbox` using `text-[var(--primary-fg)]` (no hardcoded `text-white`).
 * 3. Live SSR of `DiagnosticsCbctSection` — zero hardcoded `3 800 ₽` or `Picasso`/`Ez3D`, shows live
 *    `formatKopecksToRub` price when present in localStorage pricelist and clean Day-1 label otherwise.
 * 4. Live SSR of `EmkObjectiveStatusSection` and `ChairsideProtocolsSection` — zero brands
 *    (`OptiDam`, `Sanctuary`, `Prime&Bond`, `Harmonize A3`, `Enhance`) when applying presets.
 * 5. Live SSR of `VisitAnamnesisTab` (`SomaticQuickNormBar` + `AnamnesisBottomBar`) — strictly
 *    1 `variant="primary"` (`bg-[var(--primary)]`) button on the screen (Mandate 8am).
 * 6. Live SSR of `ClinicalPresetsModeTabs` — zero `"SOAP"` jargon in visible UI labels.
 * 7. `getHygieneRecommendations` / `getHygienePlanText` — zero `"Air-Flow"`, uses `"воздушно-абразивная полировка"`.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CANONICAL_OUTPATIENT_TEMPLATES_INDEX, formatKopecksToRub } from "@dental/shared";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	getHygienePlanText,
	getHygieneRecommendations,
} from "../../../api/src/services/periodontogramIndices";
import { resolvePricelistStorageKey } from "../components/catalog/pricelist/pricelistCatalogStorage";
import type { PricelistStudioItem } from "../components/catalog/pricelist/pricelistCatalogTypes";
import { DenteButton, DenteCheckbox } from "../components/ui";
import { AnamnesisBottomBar } from "../components/visit/anamnesisTab/AnamnesisBottomBar";
import { SomaticQuickNormBar } from "../components/visit/anamnesisTab/SomaticQuickNormBar";
import { DiagnosticsCbctSection } from "../components/visit/diagnosticsTab/DiagnosticsCbctSection";
import { EmkObjectiveStatusSection } from "../components/visit/emk/EmkObjectiveStatusSection";
import { ChairsideProtocolsSection } from "../components/visit/mobileChairside/ChairsideProtocolsSection";
import { ClinicalPresetsModeTabs } from "../components/visit/presets/ClinicalPresetsModeTabs";
import { setRuntimeDemoMode } from "../lib/demoMode";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "./helpers/cssTokenContrast";
import { createComponentRunner, extractReactTreeText } from "./helpers/reactHookTestRunner";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const UI_PRIMITIVES_CSS = readFileSync(path.join(WEB_SRC, "components/ui/uiPrimitives.css"), "utf8");
const ANAMNESIS_VARIANTS_CSS = readFileSync(
	path.join(WEB_SRC, "components/visit/anamnesisTab/styles/anamnesisVariantsTopButtons.css"),
	"utf8",
);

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

const mockStorage = new Map<string, string>();
const prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
const prevDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");

function installMockWindow() {
	mockStorage.clear();
	const win = {
		localStorage: {
			getItem: (k: string) => mockStorage.get(k) ?? null,
			setItem: (k: string, v: string) => {
				mockStorage.set(k, String(v));
			},
			removeItem: (k: string) => {
				mockStorage.delete(k);
			},
			clear: () => mockStorage.clear(),
		},
		dispatchEvent: () => true,
		addEventListener: () => {},
		removeEventListener: () => {},
	};
	const doc = {
		visibilityState: "visible",
		addEventListener: () => {},
		removeEventListener: () => {},
	};
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		writable: true,
		value: win,
	});
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		writable: true,
		value: doc,
	});
}

function restoreWindow() {
	if (prevWindowDescriptor) {
		Object.defineProperty(globalThis, "window", prevWindowDescriptor);
	} else {
		Reflect.deleteProperty(globalThis, "window");
	}
	if (prevDocumentDescriptor) {
		Object.defineProperty(globalThis, "document", prevDocumentDescriptor);
	} else {
		Reflect.deleteProperty(globalThis, "document");
	}
}

describe("Batch133 — UI Primary FG WCAG, CBCT Day-1 Price, Visit Brands, Anamnesis pCTA=1 & Perio Air-Flow (6G)", () => {
	beforeEach(() => {
		setRuntimeDemoMode(false);
		installMockWindow();
	});

	afterEach(() => {
		setRuntimeDemoMode(false);
		restoreWindow();
	});

	it("1. PostCSS AST verifies --primary-fg on --primary & --primary-hover >= 4.5:1 across all 11 themes + OLED (incl. ocean, emerald, cyber_xray) and uiPrimitives.css uses var(--primary-fg)", () => {
		const parsed = parseTokensCss(TOKENS_CSS);
		const failures: string[] = [];
		for (const theme of ALL_11_THEMES) {
			failures.push(
				...collectWcagFailures(parsed, theme, [
					["--primary-fg", "--primary"],
					["--primary-fg", "--primary-hover"],
				]),
			);
			const fg = resolveToken(parsed, "--primary-fg", theme);
			const primary = resolveToken(parsed, "--primary", theme);
			assert.ok(fg && primary, `Missing --primary-fg or --primary in ${theme}`);
			assert.ok(
				contrastRatio(parseColor(fg.value), parseColor(primary.value)) >= 4.5,
				`${theme}: --primary-fg (${fg.value}) on --primary (${primary.value}) must be >= 4.5:1`,
			);
		}
		assert.deepEqual(failures, [], `WCAG failures:\n${failures.join("\n")}`);

		// Verify negative contrast guard: legacy --teal in dark themed ocean/emerald/cyber_xray fails with #ffffff
		const white = parseColor("#ffffff");
		for (const theme of ["ocean", "emerald", "cyber_xray"] as const) {
			const tealTok = resolveToken(parsed, "--teal", theme);
			assert.ok(tealTok);
			assert.ok(
				contrastRatio(white, parseColor(tealTok.value)) < 4.5,
				`${theme}: #ffffff on --teal (${tealTok.value}) should fail WCAG AA`,
			);
		}

		// Verify uiPrimitives.css `.dnt-cc-btn--primary` uses var(--primary-fg), never hardcoded #ffffff
		const uiAst = postcss.parse(UI_PRIMITIVES_CSS, { from: "uiPrimitives.css" });
		let foundPrimaryRule = false;
		uiAst.walkRules((rule) => {
			if (!rule.selector.includes(".dnt-cc-btn--primary") || rule.selector.includes(":hover")) {
				return;
			}
			foundPrimaryRule = true;
			rule.walkDecls("color", (decl) => {
				assert.equal(decl.value.trim(), "var(--primary-fg)");
			});
		});
		assert.equal(foundPrimaryRule, true, "Missing .dnt-cc-btn--primary rule");

		// Verify anamnesisVariantsTopButtons.css `.anamnesis-top-btn--norm` is secondary accent (not solid --primary)
		const anamAst = postcss.parse(ANAMNESIS_VARIANTS_CSS, { from: "anamnesisVariantsTopButtons.css" });
		let foundNormBase = false;
		anamAst.walkRules((rule) => {
			if (rule.selector.trim() === ".anamnesis-top-btn--norm") {
				foundNormBase = true;
				rule.walkDecls("background", (decl) => {
					assert.equal(decl.value.trim(), "var(--teal-soft)");
				});
			}
		});
		assert.equal(foundNormBase, true, "Missing .anamnesis-top-btn--norm rule");
	});

	it("2. DenteButton (primary) and DenteCheckbox (checked & indeterminate) emit text-[var(--primary-fg)] instead of hardcoded text-white", () => {
		const btnHtml = renderToStaticMarkup(
			React.createElement(DenteButton, { variant: "primary" }, "Сохранить"),
		);
		assert.equal(btnHtml.includes("bg-[var(--primary)]"), true);
		assert.equal(btnHtml.includes("text-[var(--primary-fg)]"), true);
		assert.equal(btnHtml.includes("text-white"), false);

		const chkHtml = renderToStaticMarkup(
			React.createElement(DenteCheckbox, { checked: true, label: "Выбрано", onChange: () => {} }),
		);
		assert.equal(chkHtml.includes("bg-[var(--primary)]"), true);
		assert.equal(chkHtml.includes("text-[var(--primary-fg)]"), true);
		assert.equal(chkHtml.includes("text-white"), false);

		const indetHtml = renderToStaticMarkup(
			React.createElement(DenteCheckbox, {
				checked: false,
				indeterminate: true,
				label: "Частично",
				onChange: () => {},
			}),
		);
		assert.equal(indetHtml.includes("text-[var(--primary-fg)]"), true);
		assert.equal(indetHtml.includes("text-white"), false);
	});

	it("3. DiagnosticsCbctSection drops hardcoded 3 800 ₽ & Picasso/Ez3D; renders live pricelist price when available and clean Day-1 CTA when empty", () => {
		const noop = () => {};
		const day1Html = renderToStaticMarkup(
			React.createElement(DiagnosticsCbctSection, {
				isVisible: true,
				visitPatientId: "pat-1",
				visitPatientName: "Пациент",
				initialToothNumber: 16,
				cbctMenuRef: { current: null },
				onOpenRadiologyReferral: noop,
				onOpenDicomViewer: noop,
				onOpenCtSelector: noop,
			}),
		);
		assert.equal(day1Html.includes("3 800"), false);
		assert.equal(day1Html.includes("3\u00a0800"), false);
		assert.equal(/Picasso|Ez3D/i.test(day1Html), false);
		assert.equal(day1Html.includes("КЛКТ в смету"), true);
		assert.equal(day1Html.includes("₽"), false, "Day-1 without pricelist item must not invent price");

		// Seed real pricelist entry for A06.07.013 -> 4 200 ₽
		const sampleItem: Partial<PricelistStudioItem> = {
			id: "srv-cbct-live",
			code: "A06.07.013",
			serviceCode: "A06.07.013",
			code804n: "A06.07.013",
			title: "КЛКТ двух челюстей",
			priceKopecks: 420000,
			costKopecks: 0,
			durationMin: 15,
			isActive: true,
		};
		globalThis.window.localStorage.setItem(
			resolvePricelistStorageKey(),
			JSON.stringify([sampleItem]),
		);

		const liveHtml = renderToStaticMarkup(
			React.createElement(DiagnosticsCbctSection, {
				isVisible: true,
				visitPatientId: "pat-1",
				visitPatientName: "Пациент",
				initialToothNumber: 16,
				cbctMenuRef: { current: null },
				onOpenRadiologyReferral: noop,
				onOpenDicomViewer: noop,
				onOpenCtSelector: noop,
			}),
		);
		const expectedPrice = formatKopecksToRub(420000);
		assert.equal(liveHtml.includes(`КЛКТ в смету (${expectedPrice})`), true);
		assert.equal(liveHtml.includes("3 800"), false);
	});

	it("4. EmkObjectiveStatusSection and ChairsideProtocolsSection emit zero commercial brands when presets are rendered and clicked", async () => {
		const recorded: Array<[string, unknown]> = [];
		const emkRunner = createComponentRunner(() =>
			React.createElement(EmkObjectiveStatusSection, {
				visitNoteForm: {},
				updateVisitNoteField: (k, v) => recorded.push([k, v]),
				activeTooth: 16,
			}),
		);
		try {
			emkRunner.render(undefined);
			const koffBtn = emkRunner.findByTestId("btn-objective-chip-kofferdam");
			assert.ok(koffBtn, "Expected btn-objective-chip-kofferdam");
			await emkRunner.click(koffBtn);
			const koffText = String(recorded.find(([k]) => k === "objectiveStatus")?.[1] ?? "");
			assert.equal(koffText.includes("коффердамом"), true);
			assert.equal(/OptiDam|Sanctuary/i.test(koffText), false);
		} finally {
			emkRunner.unmount();
		}

		const chairRecorded: Array<[string, unknown]> = [];
		const chairRunner = createComponentRunner(() =>
			React.createElement(ChairsideProtocolsSection, {
				currentStep: "treatment",
				visitNoteForm: {},
				updateVisitNoteField: (k, v) => chairRecorded.push([k, v]),
				activePatient: null,
				activeAppointment: null,
				loadedTreatmentPlan: null,
				isStageTaken: false,
				onTakeStage: () => {},
				activeQuadrant: 1,
				onQuadrantChange: () => {},
				toothStateByCode: {},
				setToothState: () => {},
				billingItems: [],
				totalBillingAmountRub: 0,
				onAddBillingItem: () => {},
				onRemoveBillingItem: () => {},
				isCheckoutSheetOpen: false,
				onCloseCheckoutSheet: () => {},
				onConfirmCheckout: () => {},
			}),
		);
		try {
			chairRunner.render(undefined);
			const protoRow = chairRunner.findAll(
				(el) =>
					el.type === "div" &&
					typeof el.props.onClick === "function" &&
					extractReactTreeText(el.props.children as React.ReactNode).includes(
						"Стандартный протокол световой реставрации",
					),
			)[0];
			assert.ok(protoRow, "Expected standard light restoration protocol row");
			await chairRunner.click(protoRow);
			const protoText = String(chairRecorded.find(([k]) => k === "treatmentPlan")?.[1] ?? "");
			assert.equal(protoText.includes("коффердамом"), true);
			assert.equal(protoText.includes("оттенка A3"), true);
			assert.equal(/OptiDam|Prime&Bond|Harmonize|Enhance/i.test(protoText), false);
		} finally {
			chairRunner.unmount();
		}
	});

	it("5. SomaticQuickNormBar + AnamnesisBottomBar render strictly 1 Primary CTA button together (Mandate 8am)", () => {
		const combinedHtml = renderToStaticMarkup(
			React.createElement(
				"div",
				null,
				React.createElement(SomaticQuickNormBar, {
					totalCriticalAlerts: false,
					selectedRisks: [],
					selectedAllergies: {},
					selectedAllergyCount: 0,
					onApplyPhysiologicalNorm: () => {},
					onApplyToDiary: () => {},
				}),
				React.createElement(AnamnesisBottomBar, {
					onApplyPhysiologicalNorm: () => {},
					onApplyToDiary: () => {},
				}),
			),
		);
		const primaryButtons = combinedHtml.match(/<button[^>]*bg-\[var\(--primary\)\][^>]*>/g) ?? [];
		assert.equal(
			primaryButtons.length,
			1,
			`Expected exactly 1 Primary CTA across SomaticQuickNormBar + AnamnesisBottomBar, found ${primaryButtons.length}`,
		);
		assert.equal(primaryButtons[0]?.includes('data-testid="btn-save-anamnesis-to-patient"'), true);
		const expectedTemplatesCount = new Intl.NumberFormat("ru-RU").format(
			CANONICAL_OUTPATIENT_TEMPLATES_INDEX.length,
		);
		assert.equal(combinedHtml.includes(`Шаблоны (${expectedTemplatesCount})`), true);
	});

	it("6. ClinicalPresetsModeTabs emits zero SOAP jargon and periodontogram hygiene recommendations omit Air-Flow brand", () => {
		const tabsHtml = renderToStaticMarkup(
			React.createElement(ClinicalPresetsModeTabs, {
				presetViewMode: "all",
				onSelectMode: () => {},
			}),
		);
		assert.equal(/SOAP/i.test(tabsHtml), false);
		assert.equal(tabsHtml.includes("Экспресс-сценарии"), true);
		assert.equal(tabsHtml.includes("Экспресс-шаблоны"), true);

		for (const psrCode of [1, 2]) {
			const recs = getHygieneRecommendations(psrCode);
			const planText = getHygienePlanText(psrCode);
			assert.equal(
				/air-?flow/i.test(planText),
				false,
				`PSR ${psrCode} plan text leaked Air-Flow: ${planText}`,
			);
			assert.equal(
				planText.toLowerCase().includes("воздушно-абразивная полировка") ||
					planText.toLowerCase().includes("воздушно-абразивной полировкой"),
				true,
				`PSR ${psrCode} must use Russian polishing term: ${planText}`,
			);
			assert.ok(recs.length >= 2);
		}
	});
});
