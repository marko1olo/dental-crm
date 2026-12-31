/**
 * batch361BundlesClientSchemaAndOdontoFallbacks6G.test.tsx
 *
 * 6G behavioral & PostCSS/SSR verification for Batch361:
 * 1. `treatmentPlansApi` (`applyClinicalBundleResponseSchema` & `applyClinicalBundleApi`)
 *    accepts safe numeric DTOs, `MAX_SAFE_INTEGER`, single-item overflow (`null` +
 *    `priceKopecksExact` + `isSafeExactRub: false`), multi-item SUM overflow (items numeric,
 *    total `null` + `totalKopecksExact`), and fails closed (`502`) on corrupted DTOs
 *    (`null` without `*Exact`, non-integer `*Exact`, contradictory `isSafeExactRub: true`,
 *    `Infinity`/`NaN`).
 * 2. `resolveAppliedClinicalBundleItems` & `formatBundleKopecksDisplay` preserve exact
 *    integer totals (no silent `?? 0`, no float rounding), reject overflowed bundles with
 *    exact formatted rubles or `"—"`.
 * 3. Live SSR of `LiveInvoiceCategoryBreakdown`, `LiveInvoiceDiscountToolbar`,
 *    `LiveInvoiceHeader`, `LiveInvoiceItemRow`, `LiveInvoiceItemsList`,
 *    `LiveInvoiceSummaryFooter`, `OdontogramQuickBar`, `OdontogramToolbarMoreMenu`,
 *    `Tooth46SingleView`, `ToothRadialFooterActions`, and `ToothRadialMobileSheet` emits
 *    bare semantic tokens (`0` `#f8fafc`/`#cbd5e1`/`#64748b`/`#e2e8f0`/`#b45309`/`#ffffff`
 *    fallbacks, `0` `--border` fallbacks, `shrink-0 text-current` on icons).
 * 4. `getToothColors` & `getPathologyToothColors` emit bare `var(--tooth-root-stroke)` while
 *    preserving distinct pathology strokes/badges and SVG `#id` prefix scoping.
 * 5. `odontogramToothBase.css` drops `rgba(13, 148, 136, 0.14)` fallback on `--teal-soft`,
 *    and every referenced token resolves with WCAG 2.1 AA (`>= 4.5:1`) across all 11 themes.
 *
 * NOTE: zero `readFileSync` inside `it(...)` (all stylesheet reads happen at module top).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LiveInvoiceCategoryBreakdown } from "../components/odontogram/LiveInvoiceCategoryBreakdown.js";
import { LiveInvoiceDiscountToolbar } from "../components/odontogram/LiveInvoiceDiscountToolbar.js";
import { LiveInvoiceHeader } from "../components/odontogram/LiveInvoiceHeader.js";
import { LiveInvoiceItemRow } from "../components/odontogram/LiveInvoiceItemRow.js";
import { LiveInvoiceItemsList } from "../components/odontogram/LiveInvoiceItemsList.js";
import { LiveInvoiceSummaryFooter } from "../components/odontogram/LiveInvoiceSummaryFooter.js";
import { OdontogramQuickBar } from "../components/odontogram/OdontogramQuickBar.js";
import { OdontogramToolbarMoreMenu } from "../components/odontogram/OdontogramToolbarMoreMenu.js";
import { getToothColors } from "../components/odontogram/chart/ToothColors.js";
import { getPathologyToothColors } from "../components/odontogram/chart/colors/toothPathologyColors.js";
import { Tooth46SingleView } from "../components/odontogram/gate0/Tooth46SingleView.js";
import { ToothRadialMobileSheet } from "../components/odontogram/ToothRadialMobileSheet.js";
import { ToothRadialFooterActions } from "../components/odontogram/radialMenu/ToothRadialFooterActions.js";
import {
	formatBundleKopecksDisplay,
	resolveAppliedClinicalBundleItems,
} from "../components/treatment-plans/studioModules/useStudioPlanLifecycle.js";
import type { ClinicalBundleDefinition } from "../components/treatment-plans/bundlesEngine.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	applyClinicalBundleApi,
	applyClinicalBundleResponseSchema,
} from "../services/treatmentPlansApi.js";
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
const TOOTH_BASE_CSS_RAW = readFileSync(
	path.join(WEB_SRC, "components/odontogram/odontogramStyles/odontogramToothBase.css"),
	"utf8",
);
const PARSED_ODONTO_TOKENS = parseTokensCss(`${TOKENS_RAW}\n${ODONTO_THEME_RAW}`);
const TOOTH_BASE_AST = postcss.parse(TOOTH_BASE_CSS_RAW, { from: "odontogramToothBase.css" });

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

const DEAD_HEX_OR_RGBA_FALLBACK_RE = /var\(\s*--[\w-]+\s*,\s*(?:#|rgba?\()/i;
const DEAD_BORDER_FALLBACK_RE = /--border\s*,/;
const noop = () => {};
const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

const SAMPLE_BUNDLE: ClinicalBundleDefinition = {
	id: "hygiene_turnkey",
	title: "Профгигиена",
	shortTitle: "Гигиена",
	category: "hygiene",
	description: "Комплексная гигиена",
	estimatedVisits: 1,
	stageNumber: 1,
	stageKind: "stage_1_therapy",
	requiresTooth: false,
	items: [
		{
			id: "b-1",
			serviceCode: "A16.07.020",
			code804n: "A16.07.020",
			name: "Скейлинг",
			category: "hygiene",
			defaultPriceRub: 3000,
			defaultPriceKopecks: 300000,
			materials: "УЗ-насадка",
			clinicalRationale: "Снятие наддесневых отложений",
		},
	],
};

function makeBundlePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		success: true,
		bundleId: "hygiene_turnkey",
		bundleTitle: "Профгигиена",
		toothNumber: null,
		totalKopecks: 550075,
		totalRub: 5500.75,
		totalKopecksExact: "550075",
		isSafeExactRub: true,
		itemsCount: 1,
		items: [
			{
				id: "item-1",
				bundleId: "hygiene_turnkey",
				priceId: "svc-1",
				serviceCode: "A16.07.020",
				code804n: "A16.07.020",
				name: "Скейлинг",
				priceKopecks: 550075,
				unitPriceKopecks: 550075,
				priceKopecksExact: "550075",
				priceRub: 5500.75,
				unitPriceRub: 5500.75,
				isSafeExactRub: true,
				quantity: 1,
			},
		],
		...overrides,
	};
}

describe("Batch361: treatmentPlansApi overflow parity & odontogram var() fallback cleanup (6G)", () => {
	it("1. applyClinicalBundleResponseSchema & applyClinicalBundleApi accept normal, MAX_SAFE_INTEGER, and overflow DTOs while rejecting broken payloads", async () => {
		// Normal safe payload
		const safe = applyClinicalBundleResponseSchema.safeParse(makeBundlePayload());
		assert.equal(safe.success, true);
		if (safe.success) {
			assert.equal(safe.data.totalKopecks, 550075);
			assert.equal(safe.data.isSafeExactRub, true);
			assert.equal(safe.data.items[0]?.priceKopecksExact, "550075");
		}

		// Exact Number.MAX_SAFE_INTEGER boundary
		const maxSafeStr = String(Number.MAX_SAFE_INTEGER);
		const maxParsed = applyClinicalBundleResponseSchema.safeParse(
			makeBundlePayload({
				totalKopecks: Number.MAX_SAFE_INTEGER,
				totalRub: 90_071_992_547_409.91,
				totalKopecksExact: maxSafeStr,
				isSafeExactRub: true,
				items: [
					{
						id: "item-max",
						serviceCode: "A16.07.020",
						name: "Позиция на границе",
						priceKopecks: Number.MAX_SAFE_INTEGER,
						unitPriceKopecks: Number.MAX_SAFE_INTEGER,
						priceKopecksExact: maxSafeStr,
						priceRub: 90_071_992_547_409.91,
						unitPriceRub: 90_071_992_547_409.91,
						isSafeExactRub: true,
					},
				],
			}),
		);
		assert.equal(maxParsed.success, true);

		// Single-item BigInt overflow via HTTP applyClinicalBundleApi (matches Batch354 server output)
		globalThis.fetch = async () =>
			new Response(
				JSON.stringify(
					makeBundlePayload({
						totalKopecks: null,
						totalRub: null,
						totalKopecksExact: "9007199254740993",
						isSafeExactRub: false,
						items: [
							{
								id: "item-ovf",
								bundleId: "hygiene_turnkey",
								serviceCode: "A16.07.020",
								name: "Скейлинг",
								priceKopecks: null,
								unitPriceKopecks: null,
								priceKopecksExact: "9007199254740993",
								priceRub: null,
								unitPriceRub: null,
								isSafeExactRub: false,
							},
						],
					}),
				),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		const overflowRes = await applyClinicalBundleApi({ bundleId: "hygiene_turnkey" });
		assert.equal(overflowRes.isSafeExactRub, false);
		assert.equal(overflowRes.totalKopecks, null);
		assert.equal(overflowRes.totalRub, null);
		assert.equal(overflowRes.totalKopecksExact, "9007199254740993");
		assert.equal(overflowRes.items[0]?.priceKopecks, null);
		assert.equal(overflowRes.items[0]?.unitPriceKopecks, null);
		assert.equal(overflowRes.items[0]?.priceKopecksExact, "9007199254740993");
		assert.equal(overflowRes.items[0]?.isSafeExactRub, false);

		// Multi-item SUM overflow (individual items safe, sum overflows)
		const sumOvf = applyClinicalBundleResponseSchema.safeParse(
			makeBundlePayload({
				totalKopecks: null,
				totalRub: null,
				totalKopecksExact: "10000000000000000",
				isSafeExactRub: false,
				itemsCount: 2,
				items: [
					{
						id: "item-1",
						serviceCode: "A16.07.020",
						name: "Позиция 1",
						priceKopecks: 5_000_000_000_000_000,
						unitPriceKopecks: 5_000_000_000_000_000,
						priceKopecksExact: "5000000000000000",
						priceRub: 50_000_000_000_000,
						unitPriceRub: 50_000_000_000_000,
						isSafeExactRub: true,
					},
					{
						id: "item-2",
						serviceCode: "A16.07.051",
						name: "Позиция 2",
						priceKopecks: 5_000_000_000_000_000,
						unitPriceKopecks: 5_000_000_000_000_000,
						priceKopecksExact: "5000000000000000",
						priceRub: 50_000_000_000_000,
						unitPriceRub: 50_000_000_000_000,
						isSafeExactRub: true,
					},
				],
			}),
		);
		assert.equal(sumOvf.success, true);

		// Corrupted DTOs must fail closed (HTTP 502)
		const invalidCases: readonly Record<string, unknown>[] = [
			makeBundlePayload({ totalKopecks: null, totalRub: null, totalKopecksExact: undefined, isSafeExactRub: false }),
			makeBundlePayload({ totalKopecks: null, totalRub: null, totalKopecksExact: "900.5", isSafeExactRub: false }),
			makeBundlePayload({ totalKopecks: null, totalRub: null, totalKopecksExact: "9007199254740993", isSafeExactRub: true }),
			makeBundlePayload({ totalKopecks: Number.POSITIVE_INFINITY }),
			makeBundlePayload({
				items: [
					{
						id: "bad-item",
						serviceCode: "A16.07.020",
						name: "Битая",
						priceKopecks: null,
						priceKopecksExact: undefined,
						isSafeExactRub: false,
					},
				],
			}),
			makeBundlePayload({
				isSafeExactRub: true,
				items: [
					{
						id: "mixed-bad",
						serviceCode: "A16.07.020",
						name: "Конфликт",
						priceKopecks: null,
						priceKopecksExact: "9007199254740993",
						isSafeExactRub: false,
					},
				],
			}),
			makeBundlePayload({
				items: [
					{
						id: "unit-null",
						serviceCode: "A16.07.020",
						name: "Null unit",
						priceKopecks: 100,
						unitPriceKopecks: null,
						priceKopecksExact: undefined,
					},
				],
			}),
			makeBundlePayload({
				items: [
					{
						id: "safe-true-null-rub",
						serviceCode: "A16.07.020",
						name: "Null rub",
						priceKopecks: 100,
						priceRub: null,
						isSafeExactRub: true,
					},
				],
			}),
		];
		for (let idx = 0; idx < invalidCases.length; idx += 1) {
			const parsed = applyClinicalBundleResponseSchema.safeParse(invalidCases[idx]);
			assert.equal(parsed.success, false, `Invalid bundle payload #${idx} must be rejected`);
		}

		globalThis.fetch = async () =>
			new Response(JSON.stringify(invalidCases[0]), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		await assert.rejects(
			() => applyClinicalBundleApi({ bundleId: "hygiene_turnkey" }),
			(err: unknown) =>
				err instanceof Error &&
				"status" in err &&
				(err as { status?: number }).status === 502,
		);
	});

	it("2. resolveAppliedClinicalBundleItems & formatBundleKopecksDisplay avoid silent 0 and preserve exact overflow display", () => {
		assert.equal(formatBundleKopecksDisplay(null, undefined), "—");
		assert.equal(formatBundleKopecksDisplay(null, "not-an-int"), "—");
		assert.equal(formatBundleKopecksDisplay(550075), "5\u00a0500,75\u00a0₽");
		assert.equal(formatBundleKopecksDisplay(null, "9007199254740993"), "90\u00a0071\u00a0992\u00a0547\u00a0409,93\u00a0₽");

		const safeParsed = applyClinicalBundleResponseSchema.parse(makeBundlePayload());
		const okRes = resolveAppliedClinicalBundleItems(safeParsed, SAMPLE_BUNDLE, 26);
		assert.equal(okRes.ok, true);
		if (okRes.ok) {
			assert.equal(okRes.totalKopecks, 550075);
			assert.equal(okRes.items[0]?.priceRub, 5500.75);
			assert.equal(okRes.items[0]?.amountKopecks, 550075);
			assert.equal(okRes.items[0]?.toothNumber, 26);
		}

		const overflowParsed = applyClinicalBundleResponseSchema.parse(
			makeBundlePayload({
				totalKopecks: null,
				totalRub: null,
				totalKopecksExact: "9007199254740993",
				isSafeExactRub: false,
				items: [
					{
						id: "ovf-1",
						serviceCode: "A16.07.020",
						name: "Скейлинг",
						priceKopecks: null,
						unitPriceKopecks: null,
						priceKopecksExact: "9007199254740993",
						priceRub: null,
						unitPriceRub: null,
						isSafeExactRub: false,
					},
				],
			}),
		);
		const rej = resolveAppliedClinicalBundleItems(overflowParsed, SAMPLE_BUNDLE);
		assert.equal(rej.ok, false);
		if (!rej.ok) {
			assert.equal(rej.exactTotalDisplay, "90\u00a0071\u00a0992\u00a0547\u00a0409,93\u00a0₽");
			assert.ok(rej.errorMessage.includes("90\u00a0071\u00a0992\u00a0547\u00a0409,93\u00a0₽"));
			assert.equal(rej.errorMessage.includes("0\u00a0₽"), false);
		}

		// Multi-item sum overflow where individual items stay safe
		const sumOvfParsed = applyClinicalBundleResponseSchema.parse(
			makeBundlePayload({
				totalKopecks: 500, // even if server total were stale, exact BigInt sum guard must block
				totalRub: 5,
				totalKopecksExact: "10000000000000000",
				isSafeExactRub: false,
				itemsCount: 2,
				items: [
					{
						id: "s-1",
						serviceCode: "A16.07.020",
						name: "Позиция 1",
						priceKopecks: 5_000_000_000_000_000,
						priceKopecksExact: "5000000000000000",
						isSafeExactRub: true,
					},
					{
						id: "s-2",
						serviceCode: "A16.07.051",
						name: "Позиция 2",
						priceKopecks: 5_000_000_000_000_000,
						priceKopecksExact: "5000000000000000",
						isSafeExactRub: true,
					},
				],
			}),
		);
		const sumRej = resolveAppliedClinicalBundleItems(sumOvfParsed, SAMPLE_BUNDLE);
		assert.equal(sumRej.ok, false);
		if (!sumRej.ok) {
			assert.equal(sumRej.exactTotalDisplay, "100\u00a0000\u00a0000\u00a0000\u00a0000,00\u00a0₽");
		}

		// Isolate sumOverflowsSafeRange guard: omit isSafeExactRub & totalKopecksExact while totalKopecks looks safe
		const sumOvfOnlyGuardParsed = applyClinicalBundleResponseSchema.parse(
			makeBundlePayload({
				totalKopecks: 500,
				totalRub: 5,
				totalKopecksExact: undefined,
				isSafeExactRub: undefined,
				itemsCount: 2,
				items: [
					{
						id: "sg-1",
						serviceCode: "A16.07.020",
						name: "Позиция 1",
						priceKopecks: 5_000_000_000_000_000,
						priceKopecksExact: "5000000000000000",
						isSafeExactRub: true,
					},
					{
						id: "sg-2",
						serviceCode: "A16.07.051",
						name: "Позиция 2",
						priceKopecks: 5_000_000_000_000_000,
						priceKopecksExact: "5000000000000000",
						isSafeExactRub: true,
					},
				],
			}),
		);
		const sumOnlyGuardRej = resolveAppliedClinicalBundleItems(sumOvfOnlyGuardParsed, SAMPLE_BUNDLE);
		assert.equal(sumOnlyGuardRej.ok, false);
		if (!sumOnlyGuardRej.ok) {
			assert.equal(sumOnlyGuardRej.exactTotalDisplay, "100\u00a0000\u00a0000\u00a0000\u00a0000,00\u00a0₽");
			assert.equal(/(?:^|[\s(])0(?:[.,]00)?\s*₽/.test(sumOnlyGuardRej.errorMessage), false);
		}
	});

	it("3. LiveInvoice*, OdontogramQuickBar, OdontogramToolbarMoreMenu, Tooth46SingleView & ToothRadial* emit bare tokens with zero stale fallbacks", () => {
		const rendered: ReadonlyArray<readonly [string, string]> = [
			[
				"LiveInvoiceCategoryBreakdown",
				renderToStaticMarkup(
					React.createElement(LiveInvoiceCategoryBreakdown, {
						categoryBreakdown: { Терапия: { count: 1, subtotal: 4500 } },
					}),
				),
			],
			[
				"LiveInvoiceDiscountToolbar",
				renderToStaticMarkup(
					React.createElement(LiveInvoiceDiscountToolbar, {
						discountPercent: 10,
						isDiscountCustom: false,
						onSetQuickDiscount: noop,
					}),
				),
			],
			[
				"LiveInvoiceHeader",
				renderToStaticMarkup(
					React.createElement(LiveInvoiceHeader, { itemsCount: 2, onClose: noop }),
				),
			],
			[
				"LiveInvoiceItemRow",
				renderToStaticMarkup(
					React.createElement(LiveInvoiceItemRow, {
						item: {
							toothNumber: 16,
							code: "A16.07.002.010",
							category: "Терапия",
							title: "Восстановление зуба пломбой",
							price: 4500,
							amountKopecks: 450000,
							quantity: 2,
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
				"LiveInvoiceItemsList(paginated)",
				renderToStaticMarkup(
					React.createElement(LiveInvoiceItemsList, {
						baseItems: [
							{ toothNumber: 16, code: "C1", category: "Терапия", title: "Пломба 1", price: 1000, amountKopecks: 100000, quantity: 1 },
							{ toothNumber: 17, code: "C2", category: "Терапия", title: "Пломба 2", price: 1000, amountKopecks: 100000, quantity: 1 },
						],
						visibleBaseItems: [
							{ toothNumber: 16, code: "C1", category: "Терапия", title: "Пломба 1", price: 1000, amountKopecks: 100000, quantity: 1 },
						],
						visibleItemsLimit: 1,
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
						grossTotalPrice: 4500,
						totalDiscountKopecks: 45000,
						netTotalPrice: 4050,
						discountPercent: 10,
						onCreateInvoice: noop,
						onOpenFiscalModal: noop,
						onExportToPlan: noop,
						onPrint: noop,
					}),
				),
			],
			[
				"OdontogramQuickBar",
				renderToStaticMarkup(
					React.createElement(OdontogramQuickBar, {
						activeMode: "anatomical_svg",
						handleModeSwitch: noop,
						handleQuickTriggerState: noop,
						activeStampTool: null,
						setActiveStampTool: noop,
						isMoreMenuOpen: false,
						setIsMoreMenuOpen: noop,
						isFastExtractMode: false,
						setIsFastExtractMode: noop,
						showWisdomTeeth: true,
						setShowWisdomTeeth: noop,
						showPulpAndCanals: false,
						setShowPulpAndCanals: noop,
						isPediatricEffective: false,
						isLiveInvoiceOpen: false,
						setIsLiveInvoiceOpen: noop,
						liveGrossTotalRub: 4500,
						setActiveJawModalTarget: noop,
						onQuickStateChange: noop,
						handleMarkIntactDentition: noop,
						handleMarkWisdomTeethMissing: noop,
						handleMarkFrontalHygiene: noop,
						handleBatchSelectGroup: noop,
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
				),
			],
			[
				"OdontogramToolbarMoreMenu",
				renderToStaticMarkup(
					React.createElement(OdontogramToolbarMoreMenu, {
						isMoreMenuOpen: true,
						setIsMoreMenuOpen: noop,
						activeStampTool: null,
						setActiveStampTool: noop,
						isFastExtractMode: false,
						setIsFastExtractMode: noop,
						isMultiSelectMode: false,
						onToggleMultiSelect: noop,
						isPerioOpen: false,
						onTogglePerio: noop,
						isOrthoCephOpen: false,
						setIsOrthoCephOpen: noop,
						isSmartOpgOpen: false,
						setIsSmartOpgOpen: noop,
						handleMarkIntactDentition: noop,
						handleMarkWisdomTeethMissing: noop,
						setIsPlanWizardOpen: noop,
						toggleVoiceEngine: noop,
						isVoiceListening: false,
						setContextDrawerTooth: noop,
						onOpenPediatricModal: noop,
						onLoadRadiologyAiReport: noop,
						onSyncAllToDiary: noop,
						showWisdomTeeth: true,
						setShowWisdomTeeth: noop,
						activeMode: "anatomical_svg",
						showPulpAndCanals: false,
						setShowPulpAndCanals: noop,
						isPediatricEffective: false,
					}),
				),
			],
			[
				"Tooth46SingleView",
				renderToStaticMarkup(
					React.createElement(Tooth46SingleView, {
						isDark: false,
						zoom: 2,
						layers: { roots: true, enamel: true, pulp: true, canals: true, caries: false },
						activePreset: null,
						onSelectPreset: noop,
						onToggleLayer: noop,
						onChangeCrownMaterial: noop,
						onToggleCondition: noop,
					}),
				),
			],
			[
				"ToothRadialFooterActions(error+implant+actions)",
				renderToStaticMarkup(
					React.createElement(ToothRadialFooterActions, {
						toothNumber: 36,
						currentState: "Implant",
						scanLoadError: "Нет связи",
						onRetryLoadScan: noop,
						onOpenTherapy: noop,
						onAddToInvoice: noop,
						onClose: noop,
					}),
				),
			],
			[
				"ToothRadialFooterActions(normal+endo)",
				renderToStaticMarkup(
					React.createElement(ToothRadialFooterActions, {
						toothNumber: 16,
						currentState: "Pulpitis",
						onOpenEndo: noop,
						onClose: noop,
					}),
				),
			],
			[
				"ToothRadialMobileSheet",
				renderToStaticMarkup(
					React.createElement(ToothRadialMobileSheet, {
						menuRef: React.createRef<HTMLDivElement>(),
						dragOffsetY: 0,
						isDraggingSheet: false,
						handleSheetTouchStart: noop,
						handleSheetTouchMove: noop,
						handleSheetTouchEnd: noop,
						toothNumber: 16,
						currentState: "Healthy",
						layerMode: "stack",
						onLayerModeChange: noop,
						items: [],
						selectedSurfaces: [],
						setSelectedSurfaces: noop,
						handleSelectStateWithHaptic: noop,
						onSelectState: noop,
						onOpenRvg: noop,
						onClose: noop,
					}),
				),
			],
		];

		for (const [label, html] of rendered) {
			assert.equal(DEAD_HEX_OR_RGBA_FALLBACK_RE.test(html), false, `[${label}] leaked var(--x, #/rgba) fallback`);
			assert.equal(DEAD_BORDER_FALLBACK_RE.test(html), false, `[${label}] leaked --border fallback`);
		}

		// Positive check: ToothRadialFooterActions renders shrink-0 text-current on status & implant icons
		const radialErrHtml = rendered.find(([l]) => l === "ToothRadialFooterActions(error+implant+actions)")?.[1] ?? "";
		assert.ok(radialErrHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(radialErrHtml.includes("shrink-0 text-current"));
	});

	it("4. getToothColors & getPathologyToothColors emit bare var(--tooth-root-stroke) and preserve distinct pathology hues + idPrefix", () => {
		const fallbackDefault = getToothColors("UnknownState" as never, undefined, "archA");
		assert.equal(fallbackDefault.stroke, "var(--tooth-root-stroke)");
		assert.ok(fallbackDefault.fill.includes("url(#archA-"));

		const healthy = getPathologyToothColors("Healthy", "archB");
		const missing = getPathologyToothColors("Missing", "archB");
		const caries = getPathologyToothColors("Caries", "archB");
		const pulpitis = getPathologyToothColors("Pulpitis", "archB");
		const perio = getPathologyToothColors("Periodontitis", "archB");
		const crown = getPathologyToothColors("Planned_Crown", "archB");

		assert.equal(healthy?.stroke, "var(--tooth-root-stroke)");
		assert.equal(missing?.stroke, "var(--tooth-root-stroke)");
		assert.equal(caries?.stroke, "#d97706");
		assert.equal(pulpitis?.stroke, "#ef4444");
		assert.equal(perio?.stroke, "#ea580c");
		assert.equal(crown?.stroke, "#3b82f6");
		assert.equal(new Set([caries?.stroke, pulpitis?.stroke, perio?.stroke, crown?.stroke]).size, 4);
		assert.ok(caries?.fill.includes("url(#archB-"));
	});

	it("5. odontogramToothBase.css uses bare var(--teal-soft) and all referenced tokens meet WCAG AA across 11 themes", () => {
		const selectedBgDecls: string[] = [];
		TOOTH_BASE_AST.walkRules(".tooth-svg-wrapper.selected", (rule) => {
			rule.walkDecls("background-color", (decl) => {
				selectedBgDecls.push(decl.value.trim());
				assert.equal(DEAD_HEX_OR_RGBA_FALLBACK_RE.test(decl.value), false, `Unexpected fallback: ${decl.value}`);
			});
		});
		assert.deepEqual(selectedBgDecls, ["var(--teal-soft)"]);

		const requiredTokens = [
			"--paper-soft",
			"--paper-strong",
			"--line",
			"--line-strong",
			"--muted",
			"--ink-muted",
			"--warn-fg",
			"--teal-soft",
			"--tooth-root-stroke",
		] as const;

		for (const theme of ALL_11_THEMES) {
			for (const tok of requiredTokens) {
				assert.ok(resolveToken(PARSED_ODONTO_TOKENS, tok, theme), `${theme}: missing ${tok}`);
			}
			const paper = parseColor(resolveToken(PARSED_ODONTO_TOKENS, "--paper", theme)!.value);
			const paperSoft = parseColor(resolveToken(PARSED_ODONTO_TOKENS, "--paper-soft", theme)!.value);
			const muted = parseColor(resolveToken(PARSED_ODONTO_TOKENS, "--muted", theme)!.value);
			const warnBgRaw = parseColor(resolveToken(PARSED_ODONTO_TOKENS, "--warn-bg", theme)!.value);
			const warnBg = warnBgRaw[3] < 1 ? alphaOver(warnBgRaw, paper) : warnBgRaw;
			const warnFg = parseColor(resolveToken(PARSED_ODONTO_TOKENS, "--warn-fg", theme)!.value);
			assert.ok(contrastRatio(muted, paperSoft) >= 4.5, `${theme}: --muted/--paper-soft < 4.5:1`);
			assert.ok(contrastRatio(warnFg, warnBg) >= 4.5, `${theme}: --warn-fg/--warn-bg < 4.5:1`);
		}
	});
});
