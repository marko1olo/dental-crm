import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { getToothColors } from "../components/odontogram/chart/ToothColors";
import {
	getCrownToothColors,
	getFilledToothColors,
	scopeToothGradientUrl,
} from "../components/odontogram/chart/colors/toothMaterialColors";
import { getPathologyToothColors } from "../components/odontogram/chart/colors/toothPathologyColors";
import {
	formatEstimateToastLabel,
	formatToothStateAppliedToast,
	OdontogramActiveViewSlot,
} from "../components/odontogram/OdontogramActiveViewSlot";
import { OdontogramQuickBar } from "../components/odontogram/OdontogramQuickBar";
import { createCtFallbackUrlLease } from "../components/radiology/ctSelectorModal/useCtSelector";
import { createConservativeCbctRenderProfile } from "../components/radiology/mpr/cbctVolume3D/useVolume3DContext";
import {
	CANONICAL_IMPLANT_SYSTEMS,
	NORMALIZED_IMPLANT_SYSTEMS,
	getImplantDemoReferencePrice,
} from "../components/implants/implantCatalogData";
import { generateWarrantyPassportRecord } from "../components/implants/implantQuickPresets";
import { setRuntimeDemoMode } from "../lib/demoMode";
import { buildQuickTemplates } from "../components/chat/whatsAppChatTemplates";
import {
	FunnelChannelsTableExpanded,
	formatChannelRomiLabel,
} from "../components/leads/FunnelChannelsTableExpanded";
import { evaluateChannelEfficiency } from "../components/leads/funnelEngineModules/channelFunnelMetricBuilder";
import type { ChannelFunnelMetric } from "../components/leads/leadsFunnelTypes";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext";
import { createI18nStore } from "../i18n/i18nStore";

describe("Batch539 — Audit38-RO Contour 3 UI (6G)", () => {
	it("1. ToothColors & color helpers strictly isolate SVG url(#...) with idPrefix and reject empty prefix", () => {
		assert.throws(() => scopeToothGradientUrl("", "dente-enamel-healthy"), /idPrefix/);
		assert.throws(() => scopeToothGradientUrl("   ", "dente-root-dentin"), /idPrefix/);
		assert.throws(() => getToothColors("Healthy", undefined, ""), /idPrefix/);
		assert.throws(() => getToothColors("Caries", undefined, "  "), /idPrefix/);
		assert.throws(() => getFilledToothColors("composite", ""), /idPrefix/);
		assert.throws(() => getCrownToothColors("zirconia", ""), /idPrefix/);
		assert.throws(() => getPathologyToothColors("Pulpitis", ""), /idPrefix/);

		const a = getToothColors("Healthy", undefined, "arch-a");
		const b = getToothColors("Healthy", undefined, "arch-b");
		assert.equal(a.fill, "url(#arch-a-dente-enamel-healthy)");
		assert.equal(a.rootFill, "url(#arch-a-dente-root-dentin)");
		assert.equal(b.fill, "url(#arch-b-dente-enamel-healthy)");
		assert.notEqual(a.fill, b.fill);

		const filled = getFilledToothColors("ceramic_emax", "tab-1");
		assert.equal(filled.fill, "url(#tab-1-ceramic-emax-gradient)");
		assert.equal(filled.rootFill, "url(#tab-1-dente-root-dentin)");

		const crown = getCrownToothColors("pfm_crown", "tab-2");
		assert.equal(crown.collarFill, "url(#tab-2-pfm-metal-collar)");

		const pulp = getPathologyToothColors("Pulpitis", "modal-3");
		assert.equal(pulp?.fill, "url(#modal-3-dente-pulpitis-grad)");
	});

	it("2. Odontogram toast copy uses Russian labels, plural dative (1 зубу / 2 зубам / 5 зубам / 11 зубам / 21 зубу), and zero raw enum", () => {
		const estSingle = formatEstimateToastLabel([36], "Caries");
		assert.equal(estSingle, "Зуб 36 (кариес)");
		assert.equal(estSingle.includes("Caries"), false);

		const estMulti = formatEstimateToastLabel([16, 26], "Pulpitis");
		assert.equal(estMulti, "Зубы 16, 26 (пульпит)");
		assert.equal(estMulti.includes("Pulpitis"), false);

		assert.equal(formatToothStateAppliedToast("Caries", 1), "Статус «кариес» применён к 1 зубу");
		assert.equal(formatToothStateAppliedToast("Pulpitis", 2), "Статус «пульпит» применён к 2 зубам");
		assert.equal(formatToothStateAppliedToast("Periodontitis", 5), "Статус «периодонтит» применён к 5 зубам");
		assert.equal(formatToothStateAppliedToast("Crown", 11), "Статус «коронка» применён к 11 зубам");
		assert.equal(formatToothStateAppliedToast("Filled", 21), "Статус «пломба» применён к 21 зубу");
		assert.equal(formatToothStateAppliedToast("Implant", 22), "Статус «имплантат» применён к 22 зубам");
	});

	it("3. OdontogramQuickBar renders clinic currency via DenteMoney instead of raw toLocaleString('ru-RU') ₽", () => {
		const kztStore = createI18nStore({
			staffUiLocale: "ru-RU",
			currencyCode: "KZT",
		});
		const html = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: kztStore, syncDocumentDir: false },
				React.createElement(OdontogramQuickBar, {
					activeMode: "anatomical_svg",
					handleModeSwitch: () => {},
					handleQuickTriggerState: () => {},
					activeStampTool: null,
					setActiveStampTool: () => {},
					isPediatricEffective: false,
					handleMarkIntactDentition: () => {},
					handleMarkWisdomTeethMissing: () => {},
					liveGrossTotalRub: 12500,
					isLiveInvoiceOpen: false,
					setIsLiveInvoiceOpen: () => {},
					setIsPlanWizardOpen: () => {},
					toggleVoiceEngine: () => {},
					isVoiceListening: false,
					handleBatchSelectGroup: () => {},
					setActiveJawModalTarget: () => {},
					ADULT_Q1: [11, 12],
					ADULT_Q2: [21, 22],
					ADULT_Q3: [31, 32],
					ADULT_Q4: [41, 42],
					ADULT_FRONT: [11, 21],
					PEDIATRIC_Q5: [51],
					PEDIATRIC_Q6: [61],
					PEDIATRIC_Q7: [71],
					PEDIATRIC_Q8: [81],
					PEDIATRIC_FRONT: [51],
					isMoreMenuOpen: false,
					setIsMoreMenuOpen: () => {},
					isFastExtractMode: false,
					setIsFastExtractMode: () => {},
					isOrthoCephOpen: false,
					setIsOrthoCephOpen: () => {},
					setContextDrawerTooth: () => {},
					showWisdomTeeth: true,
					setShowWisdomTeeth: () => {},
					showPulpAndCanals: false,
					setShowPulpAndCanals: () => {},
				}),
			),
		);
		assert.ok(html.includes("dente-money"));
		assert.equal(html.includes("₽"), false, "KZT clinic must not render hardcoded ₽");
		assert.ok(html.includes("₸") || html.includes("KZT"));
		assert.equal(html.includes("✕"), false);
	});

	it("4. OdontogramActiveViewSlot mounts cleanly without literal ✕ glyph", () => {
		const html = renderToStaticMarkup(
			React.createElement(OdontogramActiveViewSlot, {
				activeMode: "anatomical_svg",
				sharedViewProps: { teethData: [{ toothNumber: 11, state: "Healthy" }] },
				showPulpAndCanals: false,
				activeStampTool: null,
				setActiveStampTool: () => {},
				handleQuickTriggerState: () => {},
				selectedTeeth: [],
				isLiveInvoiceOpen: false,
				setIsLiveInvoiceOpen: () => {},
				teethData: [{ toothNumber: 11, state: "Healthy" }],
			}),
		);
		assert.equal(html.includes("✕"), false);
	});

	it("5. createCtFallbackUrlLease releases Blob URLs exactly once and handles empty list", () => {
		assert.equal(createCtFallbackUrlLease([], () => {}), undefined);

		const revoked: string[] = [];
		const lease = createCtFallbackUrlLease(["blob:slice-1", "blob:slice-2"], (url) => {
			revoked.push(url);
		});
		assert.ok(lease);
		assert.equal(revoked.length, 0);
		lease();
		assert.deepEqual(revoked, ["blob:slice-1", "blob:slice-2"]);
		lease();
		assert.equal(revoked.length, 2, "Second release call must be idempotent");
	});

	it("6. createConservativeCbctRenderProfile starts on conservative non-discrete low profile before GPU probe", () => {
		const profile = createConservativeCbctRenderProfile();
		assert.equal(profile.tier, "low");
		assert.equal(profile.stressLevel, "nominal");
		assert.notEqual(profile.tier, "ultra");
		assert.notEqual(profile.tier, "balanced");
		assert.ok(profile.max3DTextureDimension <= 256);
	});

	it("7. implantCatalogData keeps prod prices null and gates demo reference prices behind isDemoShowcaseMode()", () => {
		setRuntimeDemoMode(false);
		try {
			for (const sys of Object.values(CANONICAL_IMPLANT_SYSTEMS)) {
				assert.equal(sys.implantCostKopecks, null, `${sys.id} implantCostKopecks must be null in prod`);
				assert.equal(sys.patientPriceKopecks, null, `${sys.id} patientPriceKopecks must be null in prod`);
				assert.equal(getImplantDemoReferencePrice(sys.id), null, `${sys.id} demo price must be gated in prod`);
			}
			for (const sys of Object.values(NORMALIZED_IMPLANT_SYSTEMS)) {
				assert.equal(sys.defaultKitPriceKopecks, null, `${sys.id} defaultKitPriceKopecks must be null in prod`);
			}
			const prodPassport = generateWarrantyPassportRecord({ toothFdi: 36, systemId: "osstem" });
			assert.equal(prodPassport.implantCostKopecks, 0n);
			assert.equal(prodPassport.patientPriceKopecks, 0n);
		} finally {
			setRuntimeDemoMode(null);
		}

		setRuntimeDemoMode(true);
		try {
			const demoRef = getImplantDemoReferencePrice("osstem");
			assert.ok(demoRef);
			assert.equal(demoRef.implantCostKopecks, 1250000n);
			assert.equal(demoRef.patientPriceKopecks, 3500000n);
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("8. buildQuickTemplates removes fabricated 'бонус 1 000 ₽', hardcoded yandex.ru/maps, and respects currency/debtKopecks", () => {
		const templates = buildQuickTemplates({
			clinicName: "Северный Берег",
			clinicAddress: "ул. Мира, 5",
			currencyCode: "USD",
			effectiveName: "Анна",
			upcomingAppointment: null,
			financialSummary: { formattedDebt: "$0", debtKopecks: 0n },
			activeTreatmentPlan: { title: "Комплекс", totalRub: 1500 },
		});

		const bday = templates.find((t) => t.id === "birthday_congrats")?.buildText() ?? "";
		assert.equal(bday.includes("1 000"), false, "Must not promise fabricated 1 000 bonus");
		assert.equal(bday.includes("₽"), false, "Must not leak ₽");
		assert.equal(bday.includes("бонус"), false, "Without clinic loyalty setting, must not mention bonus");

		const addr = templates.find((t) => t.id === "address_parking")?.buildText() ?? "";
		assert.equal(addr.includes("yandex.ru/maps"), false, "Must not force Yandex Maps");
		assert.ok(addr.includes("ул. Мира, 5"));

		const plan = templates.find((t) => t.id === "treatment_plan")?.buildText() ?? "";
		assert.equal(plan.includes("₽"), false, "USD clinic plan text must not contain ₽");
		assert.ok(plan.includes("$"));

		const sbpZero = templates.find((t) => t.id === "sbp_payment")?.buildText() ?? "";
		assert.equal(sbpZero.includes("Счёт на оплату"), false, "Zero debtKopecks must not claim debt");

		const withLoyaltyAndMaps = buildQuickTemplates({
			clinicName: "Северный Берег",
			clinicAddress: "ул. Мира, 5",
			currencyCode: "RUB",
			effectiveName: "Анна",
			upcomingAppointment: null,
			financialSummary: { formattedDebt: "3 500 ₽", debtKopecks: 350000n },
			birthdayBonusKopecks: 50000n,
			birthdayBonusValidDays: 14,
			mapsUrlBase: "https://maps.example.org/?q=",
		});
		const bdayWithBonus = withLoyaltyAndMaps.find((t) => t.id === "birthday_congrats")?.buildText() ?? "";
		assert.ok(bdayWithBonus.includes("500") && bdayWithBonus.includes("14 дн."));
		const addrWithMaps = withLoyaltyAndMaps.find((t) => t.id === "address_parking")?.buildText() ?? "";
		assert.ok(addrWithMaps.includes("https://maps.example.org/?q="));
		const sbpDebt = withLoyaltyAndMaps.find((t) => t.id === "sbp_payment")?.buildText() ?? "";
		assert.ok(sbpDebt.includes("Счёт на оплату"));
	});

	it("9. FunnelChannelsTableExpanded drops hardcoded (₽) headers and distinguishes null vs 0 spend", () => {
		assert.equal(formatChannelRomiLabel(null, 0), "Расход не указан");
		assert.equal(formatChannelRomiLabel(Number.NaN, 0), "Расход не указан");
		assert.equal(formatChannelRomiLabel(0, 0), "Без затрат");
		assert.equal(formatChannelRomiLabel(40000, 250), "250%");

		assert.ok(evaluateChannelEfficiency(null, 3, 0).recommendation.includes("Расход не указан"));
		assert.ok(evaluateChannelEfficiency(0, 3, 0).recommendation.includes("органический"));

		const rows: ChannelFunnelMetric[] = [
			{
				channelKey: "site_seo",
				channelLabel: "Сайт / SEO",
				color: "#0f766e",
				spendRub: null,
				leadsCount: 5,
				bookedCount: 3,
				showUpCount: 2,
				agreedCount: 1,
				paidCount: 1,
				conversionRatePercent: 20,
				showUpRatePercent: 66.7,
				revenueRub: 12000,
				avgBillRub: 12000,
				cplRub: 0,
				cacRub: 0,
				romiPercent: 0,
				efficiencyRating: "organic",
				recommendation: "Расход не указан.",
			},
			{
				channelKey: "recommendations",
				channelLabel: "Рекомендации",
				color: "#0d9488",
				spendRub: 0,
				leadsCount: 4,
				bookedCount: 4,
				showUpCount: 4,
				agreedCount: 3,
				paidCount: 3,
				conversionRatePercent: 75,
				showUpRatePercent: 100,
				revenueRub: 45000,
				avgBillRub: 15000,
				cplRub: 0,
				cacRub: 0,
				romiPercent: 0,
				efficiencyRating: "organic",
				recommendation: "Бесплатный/органический трафик.",
			},
		];

		const html = renderToStaticMarkup(
			React.createElement(FunnelChannelsTableExpanded, { channels: rows }),
		);
		assert.equal(html.includes("(₽)"), false, "Headers must not hardcode (₽)");
		assert.ok(html.includes("Расход не указан"));
		assert.ok(html.includes("Без затрат"));
		assert.equal(html.includes(">Органика<"), false);
	});
});
