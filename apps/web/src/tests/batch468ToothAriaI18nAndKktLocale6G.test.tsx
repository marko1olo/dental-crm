import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { formatToothForDisplay } from "@dental/shared/dental";
import { AnatomicalTooth } from "../components/odontogram/gate0/AnatomicalTooth.js";
import { Tooth46Container } from "../components/odontogram/gate0/teeth/tooth46/Tooth46Container.js";
import { PediatricToothContainer } from "../components/odontogram/gate0/teeth/pediatric/PediatricToothContainer.js";
import { HardwareKktSection } from "../components/settings/hardware/HardwareKktSection.js";
import {
	ClinicLocaleProvider,
	createI18nStore,
	loadLocaleDictionary,
} from "../i18n/index.js";

const ALL_32_ADULT_TEETH = [
	18, 17, 16, 15, 14, 13, 12, 11,
	21, 22, 23, 24, 25, 26, 27, 28,
	48, 47, 46, 45, 44, 43, 42, 41,
	31, 32, 33, 34, 35, 36, 37, 38,
] as const;

const PEDIATRIC_SAMPLE_TEETH = [51, 53, 54, 71, 73, 74] as const;

describe("Batch468 — Tooth container aria-label i18n & HardwareKktSection live currency/locale", () => {
	it("1. renders localized aria-label across en-US (universal), ar-AE (LRI/PDI), and ru-RU (lazy fallback) for all 32 adult + pediatric teeth", async () => {
		const [enDict, arDict, ruDict] = await Promise.all([
			loadLocaleDictionary("en-US"),
			loadLocaleDictionary("ar-AE"),
			loadLocaleDictionary("ru-RU"),
		]);

		const enStore = createI18nStore({
			staffUiLocale: "en-US",
			toothNotation: "universal",
			initialDictionaries: { "en-US": enDict },
		});
		const arStore = createI18nStore({
			staffUiLocale: "ar-AE",
			toothNotation: "fdi",
			initialDictionaries: { "ar-AE": arDict },
		});
		const ruStore = createI18nStore({
			staffUiLocale: "ru-RU",
			toothNotation: "fdi",
			initialDictionaries: { "ru-RU": ruDict },
		});
		const coldRuStore = createI18nStore({
			staffUiLocale: "ru-RU",
			toothNotation: "fdi",
		});

		for (const toothNumber of ALL_32_ADULT_TEETH) {
			const univLabel = formatToothForDisplay(toothNumber, "universal");
			const enHtml = renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: enStore, syncDocumentDir: false },
					React.createElement(AnatomicalTooth, { toothNumber }),
				),
			);
			assert.ok(
				enHtml.includes(`aria-label="Anatomical tooth ${univLabel}"`),
				`Tooth ${toothNumber} must render en-US aria-label with ${univLabel}`,
			);
			assert.equal(enHtml.includes("Анатомический"), false);

			const arHtml = renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: arStore, syncDocumentDir: false },
					React.createElement(AnatomicalTooth, { toothNumber }),
				),
			);
			assert.ok(
				arHtml.includes(`aria-label="سن تشريحي \u2066${toothNumber}\u2069"`),
				`Tooth ${toothNumber} must render ar-AE bidi-isolated aria-label`,
			);

			const ruHtml = renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: ruStore, syncDocumentDir: false },
					React.createElement(AnatomicalTooth, { toothNumber }),
				),
			);
			assert.ok(
				ruHtml.includes(`aria-label="Анатомический зуб ${toothNumber}"`),
				`Tooth ${toothNumber} must render ru-RU aria-label`,
			);
		}

		// Direct Tooth46Container cold-store fallback (clinical dictionary not yet loaded)
		const cold46Html = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: coldRuStore, syncDocumentDir: false },
				React.createElement(Tooth46Container, { toothNumber: 46 }),
			),
		);
		assert.ok(cold46Html.includes('aria-label="Анатомический зуб 46"'));
		assert.equal(cold46Html.includes("clinical.toothAnatomicalAriaLabel"), false);

		// Pediatric teeth preserve "primary/молочный" semantics across locales + cold fallback
		for (const toothNumber of PEDIATRIC_SAMPLE_TEETH) {
			const enPed = renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: enStore, syncDocumentDir: false },
					React.createElement(AnatomicalTooth, { toothNumber }),
				),
			);
			const pedUniv = formatToothForDisplay(toothNumber, "universal");
			assert.ok(
				enPed.includes(`aria-label="Primary anatomical tooth ${pedUniv}"`),
				`Pediatric tooth ${toothNumber} must render en-US primary aria-label with ${pedUniv}`,
			);

			const arPed = renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: arStore, syncDocumentDir: false },
					React.createElement(AnatomicalTooth, { toothNumber }),
				),
			);
			assert.ok(
				arPed.includes(`aria-label="سن لبني تشريحي \u2066${toothNumber}\u2069"`),
				`Pediatric tooth ${toothNumber} must render ar-AE bidi-isolated primary aria-label`,
			);
		}

		const coldPedHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: coldRuStore, syncDocumentDir: false },
				React.createElement(PediatricToothContainer, { toothNumber: 54 }),
			),
		);
		assert.ok(coldPedHtml.includes('aria-label="Молочный анатомический зуб 54"'));
		assert.equal(coldPedHtml.includes("clinical.toothPediatricAnatomicalAriaLabel"), false);
	});

	it("2. HardwareKktSection forwards live currencyCode and staffUiLocale from ClinicLocaleProvider to KktReceiptFeedbackCard", () => {
		const sampleReceipt = {
			docNum: "42",
			fpd: "987654",
			qrString: "",
			totalRub: 12.345,
			timestamp: "14:20",
		};

		const kwdStore = createI18nStore({
			staffUiLocale: "en-US",
			currencyCode: "KWD",
		});
		const kwdHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: kwdStore, syncDocumentDir: false },
				React.createElement(HardwareKktSection, { initialLastReceipt: sampleReceipt }),
			),
		);
		assert.ok(kwdHtml.includes('data-testid="kkt-last-receipt-card"'));
		assert.ok(kwdHtml.includes("12.345"), `Expected 3-decimal KWD total, got: ${kwdHtml}`);
		assert.equal(kwdHtml.includes("₽"), false, "KWD receipt feedback card must never leak ₽");

		const jpyStore = createI18nStore({
			staffUiLocale: "en-US",
			currencyCode: "JPY",
		});
		const jpyHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: jpyStore, syncDocumentDir: false },
				React.createElement(HardwareKktSection, {
					initialLastReceipt: { ...sampleReceipt, totalRub: 1500 },
				}),
			),
		);
		assert.ok(jpyHtml.includes("1,500"));
		assert.equal(jpyHtml.includes("1,500.00"), false, "JPY must omit fractional digits");
		assert.equal(jpyHtml.includes("₽"), false, "JPY receipt feedback card must never leak ₽");

		const deStore = createI18nStore({
			staffUiLocale: "de-DE",
			currencyCode: "EUR",
		});
		const deHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: deStore, syncDocumentDir: false },
				React.createElement(HardwareKktSection, {
					initialLastReceipt: { ...sampleReceipt, totalRub: 10.5 },
				}),
			),
		);
		assert.ok(deHtml.includes("10,50"), `Expected German decimal formatting 10,50 in EUR card, got: ${deHtml}`);
		assert.ok(deHtml.includes("€"));
		assert.equal(deHtml.includes("₽"), false);

		const ruStore = createI18nStore({
			staffUiLocale: "ru-RU",
			currencyCode: "RUB",
		});
		const ruHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: ruStore, syncDocumentDir: false },
				React.createElement(HardwareKktSection, {
					initialLastReceipt: { ...sampleReceipt, totalRub: 10 },
				}),
			),
		);
		assert.ok(ruHtml.includes("10,00\u00a0₽"));
	});
});
