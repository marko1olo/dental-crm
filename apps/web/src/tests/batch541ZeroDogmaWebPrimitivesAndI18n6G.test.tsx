import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import type { Kopecks } from "@dental/shared";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	OnlineBookingChannelsTable,
} from "../components/analytics/OnlineBookingChannelsTable";
import {
	DEFAULT_ONLINE_CHANNELS,
	getDefaultOnlineChannels,
} from "../components/analytics/onlineBookingModules/onlineBookingDefaults";
import { computeOnlineSummary } from "../components/analytics/onlineBookingModules/onlineBookingCalculators";
import { DEFAULT_ANALYTICS_CLINIC_TIMEZONE } from "../components/analytics/periodMapping";
import { generateTaxCertificateKnd1151156Html } from "../components/documents/taxCertificateEngine";
import { MarketingNewPromoForm } from "../components/marketing/MarketingNewPromoForm";
import { TelegramEmrTab } from "../components/portal/telegramMiniApp/TelegramEmrTab";
import { TelegramMiniAppView } from "../components/portal/telegramMiniApp/TelegramMiniAppView";
import { applyInputMask, DenteMaskedInput } from "../components/ui/DenteMaskedInput";
import { DenteSlider } from "../components/ui/DenteSlider";
import { formatAreaAverageValue } from "../components/ui/charts/DenteAreaChartImpl";
import { DenteRechartsTooltipAdapter } from "../components/ui/charts/DenteChartTooltip";
import { DenteFunnelChart } from "../components/ui/charts/DenteFunnelChart";
import { DenteSankeyFlow } from "../components/ui/charts/DenteSankeyFlow";
import { DenteSparkline } from "../components/ui/charts/DenteSparkline";
import { buildChartSummaryStats } from "../components/ui/charts/chartCardDataView";
import { formatChartNumber, formatChartPercent } from "../components/ui/charts/chartFormatting";
import { WorkspaceFeaturesSelector } from "../components/workspace/featuresSelector/WorkspaceFeaturesSelectorView";
import { getClinicProfileLabelByMode } from "../lib/clinicProfileCatalog";
import { formatBranchTimezoneLabel } from "../features/settings-onboarding/sections/clinic/BranchesCrudCard";
import { useWorkspaceProfileStore } from "../hooks/useWorkspaceProfile";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext";
import { activeStaffUiLocaleState } from "../i18n/activeLocaleState";
import { createI18nStore } from "../i18n/i18nStore";
import { arAeSettings } from "../i18n/dictionaries/ar-AE/settings";
import { deDeSettings } from "../i18n/dictionaries/de-DE/settings";
import { enUsSettings } from "../i18n/dictionaries/en-US/settings";
import { esEsSettings } from "../i18n/dictionaries/es-ES/settings";
import { kkKzSettings } from "../i18n/dictionaries/kk-KZ/settings";
import { ruRuSettings } from "../i18n/dictionaries/ru-RU/settings";
import { uzLatnUzSettings } from "../i18n/dictionaries/uz-Latn-UZ/settings";

const noop = () => {};

function withLocale(
	options: {
		staffUiLocale: "ru-RU" | "en-US" | "de-DE" | "es-ES" | "kk-KZ" | "uz-Latn-UZ" | "ar-AE";
		countryCode: "RU" | "US" | "DE" | "ES" | "KZ" | "UZ" | "AE";
		currencyCode: "RUB" | "USD" | "EUR" | "KZT" | "UZS" | "AED";
	},
	node: React.ReactElement,
): string {
	const store = createI18nStore(options);
	return renderToStaticMarkup(createElement(ClinicLocaleProvider, { store, syncDocumentDir: false }, node));
}

describe("Batch541 — Zero-Dogma Web Primitives, Charts, Referral Honesty, TZ SSOT & i18n Parity (6G)", () => {
	const origLocale = activeStaffUiLocaleState.current;
	const origCurrency = activeStaffUiLocaleState.currencyCode;
	const origCountry = activeStaffUiLocaleState.countryCode;
	const origPreset = useWorkspaceProfileStore.getState().workspacePreset;

	afterEach(() => {
		activeStaffUiLocaleState.current = origLocale;
		activeStaffUiLocaleState.currencyCode = origCurrency;
		activeStaffUiLocaleState.countryCode = origCountry;
		useWorkspaceProfileStore.setState({ workspacePreset: origPreset });
	});

	it("1. DenteMaskedInput respects clinic countryCode without forcing +7 mask/placeholder for non-RU clinics", () => {
		const ruHtml = withLocale(
			{ staffUiLocale: "ru-RU", countryCode: "RU", currencyCode: "RUB" },
			createElement(DenteMaskedInput, {
				mask: "phone",
				value: "",
				onValueChange: noop,
			}),
		);
		assert.ok(ruHtml.includes('placeholder="+7 (___) ___-__-__"'));

		const deHtml = withLocale(
			{ staffUiLocale: "de-DE", countryCode: "DE", currencyCode: "EUR" },
			createElement(DenteMaskedInput, {
				mask: "phone",
				value: "+49 151 23456789",
				onValueChange: noop,
			}),
		);
		assert.equal(deHtml.includes("+7"), false, "DE phone input must never force +7");
		assert.ok(deHtml.includes('value="+4915123456789"'));

		const aeEmptyHtml = withLocale(
			{ staffUiLocale: "ar-AE", countryCode: "AE", currencyCode: "AED" },
			createElement(DenteMaskedInput, {
				mask: "phone",
				value: "",
				onValueChange: noop,
			}),
		);
		assert.equal(aeEmptyHtml.includes("+7"), false, "AE empty phone placeholder must never leak +7");
		assert.ok(aeEmptyHtml.includes("+971"));

		activeStaffUiLocaleState.countryCode = "DE";
		assert.equal(applyInputMask("phone", "+49 151 23456789"), "+4915123456789");
		activeStaffUiLocaleState.countryCode = "RU";
		assert.equal(applyInputMask("phone", "89161234567"), "+7 (916) 123-45-67");
	});

	it("2. DenteSlider formats values and min/max according to staff UI locale", () => {
		const enHtml = withLocale(
			{ staffUiLocale: "en-US", countryCode: "US", currencyCode: "USD" },
			createElement(DenteSlider, {
				label: "Window width",
				value: 1500,
				min: 1000,
				max: 4000,
				unit: "HU",
				showMinMax: true,
				onChange: noop,
			}),
		);
		assert.ok(enHtml.includes("1,500 HU"));
		assert.ok(enHtml.includes("1,000 HU"));
		assert.ok(enHtml.includes("4,000 HU"));

		const ruHtml = withLocale(
			{ staffUiLocale: "ru-RU", countryCode: "RU", currencyCode: "RUB" },
			createElement(DenteSlider, {
				label: "Ширина окна",
				value: 1500,
				min: 1000,
				max: 4000,
				unit: "HU",
				showMinMax: true,
				onChange: noop,
			}),
		);
		assert.ok(ruHtml.includes("1\u00a0500 HU"));
	});

	it("3. Chart formatters, Tooltip, Funnel, Sankey, Sparkline, and summary stats drop hardcoded ru-RU and шт.", () => {
		assert.equal(formatChartNumber(12345, { locale: "en-US" }), "12,345");
		assert.equal(formatChartNumber(12345, { locale: "ru-RU" }), "12\u00a0345");
		assert.equal(formatChartNumber(Number.NaN, { locale: "en-US" }), "—");
		assert.equal(formatChartPercent(12.5, "en-US"), "12.5%");
		assert.equal(formatChartPercent(12.5, "ru-RU"), "12,5%");
		assert.equal(formatAreaAverageValue(12500, "number", "en-US"), "12,500");
		assert.equal(formatAreaAverageValue(12500, "number", "ru-RU"), "12\u00a0500");

		const tooltipEn = renderToStaticMarkup(
			createElement(DenteRechartsTooltipAdapter, {
				active: true,
				label: "Day 1",
				valueMode: "percent",
				locale: "en-US",
				payload: [{ dataKey: "rate", name: "Rate", value: 12.5, color: "var(--chart-series-1)" }],
			}),
		);
		assert.ok(tooltipEn.includes("12.5%"));

		const funnelEn = withLocale(
			{ staffUiLocale: "en-US", countryCode: "US", currencyCode: "USD" },
			createElement(DenteFunnelChart, {
				stages: [
					{ key: "s1", label: "Leads", count: 1200 },
					{ key: "s2", label: "Booked", count: 400 },
				],
			}),
		);
		assert.ok(funnelEn.includes("1,200"));
		assert.equal(funnelEn.includes("шт."), false, "Non-RU funnel must not leak шт.");

		const funnelCustomUnit = withLocale(
			{ staffUiLocale: "en-US", countryCode: "US", currencyCode: "USD" },
			createElement(DenteFunnelChart, {
				unitLabel: "visits",
				stages: [{ key: "s1", label: "Booked", count: 1200 }],
			}),
		);
		assert.ok(funnelCustomUnit.includes("1,200 visits"));

		const funnelRu = withLocale(
			{ staffUiLocale: "ru-RU", countryCode: "RU", currencyCode: "RUB" },
			createElement(DenteFunnelChart, {
				stages: [
					{ key: "s1", label: "Планы", count: 1200 },
					{ key: "s2", label: "Оплачено", count: 400 },
				],
			}),
		);
		assert.ok(funnelRu.includes("1\u00a0200 шт."));

		const sankeyEn = withLocale(
			{ staffUiLocale: "en-US", countryCode: "US", currencyCode: "USD" },
			createElement(DenteSankeyFlow, {
				unit: "count",
				defaultViewMode: "table",
				nodes: [
					{ id: "a", label: "Source A", column: 0 },
					{ id: "b", label: "Target B", column: 1 },
				],
				links: [{ id: "l1", source: "a", target: "b", value: 1200 }],
			}),
		);
		assert.ok(sankeyEn.includes("1,200"));
		assert.equal(sankeyEn.includes("шт."), false, "Non-RU Sankey must not leak шт.");

		const sparkEn = withLocale(
			{ staffUiLocale: "en-US", countryCode: "US", currencyCode: "USD" },
			createElement(DenteSparkline, {
				values: [1000, 1250],
				valueMode: "number",
				interactive: true,
			}),
		);
		assert.ok(sparkEn.includes("svg"));

		const statsEn = buildChartSummaryStats({
			values: [1000, 2000, 3000],
			valueMode: "number",
			locale: "en-US",
		});
		assert.equal(statsEn.find((s) => s.key === "min")?.valueFormatted, "1,000");
		assert.equal(statsEn.find((s) => s.key === "total")?.valueFormatted, "6,000");
	});

	it("4. WorkspaceFeaturesSelector prints Russian archetype label instead of raw English slug", () => {
		// Zustand SSR reads getInitialState() (default workspacePreset="family_clinic"),
		// so verify SSR output AND full mapping across all preset/mode values.
		const familyHtml = renderToStaticMarkup(createElement(WorkspaceFeaturesSelector));
		assert.ok(familyHtml.includes("Небольшая клиника"));
		assert.equal(familyHtml.includes("family clinic"), false);
		assert.equal(getClinicProfileLabelByMode("family_clinic"), "Небольшая клиника");
		assert.equal(getClinicProfileLabelByMode("enterprise"), "Клиника или сеть");
		assert.equal(getClinicProfileLabelByMode("network_clinic"), "Клиника или сеть");
		assert.equal(getClinicProfileLabelByMode("solo_therapist"), "Личная практика");
		assert.equal(getClinicProfileLabelByMode("solo_doctor"), "Личная практика");
		assert.equal(getClinicProfileLabelByMode("one_chair"), "Личная практика");
	});

	it("5. TelegramEmrTab and TelegramMiniAppView remove hardcoded 1 000 ₽ / 500 bonuses and gate Yandex/2GIS reviews", () => {
		const liveHtml = withLocale(
			{ staffUiLocale: "ru-RU", countryCode: "RU", currencyCode: "RUB" },
			createElement(TelegramEmrTab, {
				npsScore: null,
				npsSubmitted: false,
				onRateNps: noop,
			}),
		);
		assert.equal(liveHtml.includes("1 000 ₽"), false);
		assert.equal(liveHtml.includes("500 бонусов"), false);
		assert.equal(liveHtml.includes("бонусов DENTE"), false);

		const eurReviewHtml = withLocale(
			{ staffUiLocale: "de-DE", countryCode: "DE", currencyCode: "EUR" },
			createElement(TelegramEmrTab, {
				npsScore: 5,
				npsSubmitted: true,
				onRateNps: noop,
				referralGiftAmount: 25,
				referralRewardBonus: 15,
				currencyCode: "EUR",
				locale: "de-DE",
				onShareReferral: noop,
			}),
		);
		assert.equal(eurReviewHtml.includes("Яндекс"), false);
		assert.equal(eurReviewHtml.includes("2GIS"), false);
		assert.equal(eurReviewHtml.includes("₽"), false);
		assert.ok(eurReviewHtml.includes("25"));
		assert.ok(eurReviewHtml.includes("15"));

		const viewHtml = renderToStaticMarkup(
			createElement(TelegramMiniAppView, {
				organizationId: "org-b541",
				patientId: "pat-b541",
				initialTab: "emr",
				telegramBotUsername: "demo_clinic_bot",
			}),
		);
		assert.equal(viewHtml.includes("1 000 ₽"), false);
		assert.equal(viewHtml.includes("500 бонусов"), false);
	});

	it("6. OnlineBookingChannelsTable, onlineBookingDefaults, and MarketingNewPromoForm avoid RU-only leaks", () => {
		assert.equal(getDefaultOnlineChannels("RU").length, DEFAULT_ONLINE_CHANNELS.length);
		const deChannels = getDefaultOnlineChannels("DE");
		assert.equal(deChannels.some((c) => c.key === "yandex_maps"), false);
		assert.equal(deChannels.some((c) => c.key === "gis_2"), false);
		assert.equal(deChannels.some((c) => c.key === "prodoctorov"), false);

		const emptyDeTable = withLocale(
			{ staffUiLocale: "en-US", countryCode: "DE", currencyCode: "EUR" },
			createElement(OnlineBookingChannelsTable, {
				channels: [],
				selectedChannelKey: "all",
				onSelectChannelKey: noop,
				savedHours: 0,
				onlineSummary: computeOnlineSummary([], "all"),
			}),
		);
		assert.equal(emptyDeTable.includes("Яндекс Картах"), false);
		assert.equal(emptyDeTable.includes("2ГИС"), false);

		const promoHtml = renderToStaticMarkup(
			createElement(MarketingNewPromoForm, { onSave: noop, onClose: noop }),
		);
		assert.equal(promoHtml.includes("HYGIENE3500"), false);
		assert.ok(promoHtml.includes('placeholder="PROMO15"'));

		const firstChannel = DEFAULT_ONLINE_CHANNELS[0];
		assert.ok(firstChannel);
		const viewsChannel = {
			...firstChannel,
			viewsCount: 1500,
			bookingsCount: 10,
			attendedCount: 8,
			noShowCount: 2,
			paidPatientsCount: 5,
			revenueKopecks: 100_000 as Kopecks,
			spentKopecks: 50_000 as Kopecks,
		};
		const populatedEnTable = withLocale(
			{ staffUiLocale: "en-US", countryCode: "US", currencyCode: "USD" },
			createElement(OnlineBookingChannelsTable, {
				channels: [viewsChannel],
				selectedChannelKey: "all",
				onSelectChannelKey: noop,
				savedHours: 1,
				onlineSummary: computeOnlineSummary([viewsChannel], "all"),
			}),
		);
		assert.ok(populatedEnTable.includes("1,500"));
	});

	it("7. Timezone SSOT matches DEFAULT_CLINIC_TIMEZONE across analytics, branches, and tax QR dates", () => {
		assert.equal(DEFAULT_ANALYTICS_CLINIC_TIMEZONE, DEFAULT_CLINIC_TIMEZONE);
		assert.equal(formatBranchTimezoneLabel(undefined), formatBranchTimezoneLabel(DEFAULT_CLINIC_TIMEZONE));
		assert.equal(formatBranchTimezoneLabel("Asia/Vladivostok"), "Владивосток (UTC+10)");

		const baseDoc = {
			certificateNumber: "B541-1",
			issueDateIso: "2026-12-31T22:00:00.000Z",
			taxYear: 2026,
			clinic: {
				legalName: "Clinic",
				inn: "7701234567",
				ogrn: "1027700000000",
				address: "Addr",
				licenseNumber: "LIC-1",
			},
			taxpayer: { fullName: "Test Payer", relationship: "patient" as const },
			patient: { fullName: "Test Patient" },
			aggregation: {
				taxYear: 2026,
				code01Kopecks: 100000,
				code01Rub: 1000,
				code02Kopecks: 0,
				code02Rub: 0,
				totalNetKopecks: 100000,
				totalNetRub: 1000,
				totalGrossKopecks: 100000,
				refundedKopecks: 0,
				eligibleCode01Kopecks: 100000,
				eligibleCode01Rub: 1000,
				estimatedRefund13Kopecks: 13000,
				estimatedRefund13Rub: 130,
				receiptsCount: 1,
				payments: [],
			},
		};
		const htmlVlad = generateTaxCertificateKnd1151156Html({
			...baseDoc,
			clinicTimezone: "Asia/Vladivostok",
		});
		const htmlNy = generateTaxCertificateKnd1151156Html({
			...baseDoc,
			clinicTimezone: "America/New_York",
		});
		assert.ok(htmlVlad.includes("Справка КНД 1151156 № B541-1"));
		assert.ok(htmlNy.includes("Справка КНД 1151156 № B541-1"));
		assert.notEqual(htmlVlad, htmlNy, "QR code date payload must respect clinicTimezone at UTC midnight");
	});

	it("8. All 7 i18n settings dictionaries resolve settings.clinicDefaultLocaleTitle via createI18nStore", () => {
		const entries: ReadonlyArray<
			readonly [
				"ru-RU" | "en-US" | "de-DE" | "es-ES" | "kk-KZ" | "uz-Latn-UZ" | "ar-AE",
				string,
				Record<string, string>,
			]
		> = [
			["ru-RU", "Основной язык интерфейса", ruRuSettings],
			["en-US", "Default clinic language", enUsSettings],
			["de-DE", "Standardsprache der Praxis", deDeSettings],
			["es-ES", "Idioma predeterminado de la clínica", esEsSettings],
			["kk-KZ", "Клиниканың әдепкі тілі", kkKzSettings],
			["uz-Latn-UZ", "Klinikaning asosiy tili", uzLatnUzSettings],
			["ar-AE", "اللغة الافتراضية للعيادة", arAeSettings],
		];
		for (const [locale, expected, settingsDict] of entries) {
			const store = createI18nStore({
				staffUiLocale: locale,
				initialDictionaries: {
					[locale]: { settings: settingsDict },
				},
			});
			const resolved = store.t("settings.clinicDefaultLocaleTitle");
			assert.equal(resolved, expected, `Unexpected clinicDefaultLocaleTitle for ${locale}`);
			assert.notEqual(resolved, "settings.clinicDefaultLocaleTitle");
		}
	});
});
