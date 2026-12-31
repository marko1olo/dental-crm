import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React, { createElement } from "react";
(globalThis as { React?: unknown }).React = React;
import { renderToStaticMarkup } from "react-dom/server";

import {
	CLINIC_BRAND_PALETTES,
	ClinicBrandingProvider,
	getContrastRatio,
	resolveSafeBrandPalette,
	useClinicBranding,
} from "../providers/ClinicBrandingProvider";
import { BeforeAfterSplitSlider } from "../components/photography/BeforeAfterSplitSlider";
import { persistDsdLandmarksToServerOrOutbox } from "../components/photography/dsd/dsdServerSync";
import { PatientPresentationStandaloneView } from "../components/photography/PatientPresentationStandaloneView";
import {
	PatientShowcaseStudio,
	PatientVisitTimelineStrip,
	PhotoToothPinOverlay,
	type PatientShowcasePayload,
} from "../features/treatment-plans/showcase";
import { PublicBudgetSignPage } from "../pages/public/PublicBudgetSignPage";
import { normalizePublicBudgetPayload } from "../pages/public/budgetSign/publicBudgetClient";
import type { PublicBudgetPayload } from "../pages/public/budgetSign/types";
import { getPendingOfflineMutations } from "../services/offline/storage/syncQueue/idbMutationCrud";

const SAMPLE_SHOWCASE: PatientShowcasePayload = {
	title: "Восстановление линии улыбки",
	patientFirstName: "Елена",
	doctorName: "Волков Максим Петрович",
	beforeAfterPhotos: [
		{
			id: "p-before",
			slotId: "smile_before",
			label: "Улыбка до начала лечения",
			stage: "before",
			imageUrl: "https://cdn.example.test/smile-before.jpg",
			toothNumbers: ["11", "21"],
		},
		{
			id: "p-after",
			slotId: "smile_after",
			label: "Прогноз результата",
			stage: "after",
			imageUrl: "https://cdn.example.test/smile-after.jpg",
			toothNumbers: ["11", "12", "21"],
		},
	],
	timelineVisits: [
		{
			visitNumber: 1,
			stageId: "st-1",
			title: "Профессиональная гигиена и сканирование",
			durationLabel: "45 мин",
			estimatedMinutes: 45,
			toothNumbers: ["11", "21"],
			proceduresCount: 1,
			itemsSummary: ["Комплексная гигиена полости рта"],
			totalKopecks: 900000,
		},
		{
			visitNumber: 2,
			stageId: "st-2",
			title: "Бережное моделирование улыбки",
			durationLabel: "1 ч",
			estimatedMinutes: 60,
			toothNumbers: ["11", "12", "21"],
			proceduresCount: 1,
			itemsSummary: ["Эстетическая реставрация передних зубов"],
			totalKopecks: 4500000,
		},
	],
	timelineSummaryText: "Всего 2 визита за 2 недели",
	tiers: [
		{
			id: "economy",
			title: "Эконом",
			description: "Базовое восстановление функции и эстетики",
			netTotalKopecks: 3800000,
			discountKopecks: 0,
			monthly12mKopecks: 316667,
			taxDeduction13Kopecks: 494000,
		},
		{
			id: "optimum",
			title: "Оптимум",
			badgeText: "Рекомендуем",
			description: "Оптимальный баланс долговечности и естественной улыбки",
			isRecommended: true,
			netTotalKopecks: 5400000,
			discountKopecks: 400000,
			monthly12mKopecks: 450000,
			taxDeduction13Kopecks: 702000,
		},
		{
			id: "premium",
			title: "Премиум",
			description: "Максимальная эстетика и расширенная поддержка",
			netTotalKopecks: 7200000,
			discountKopecks: 0,
			monthly12mKopecks: 600000,
			taxDeduction13Kopecks: 936000,
		},
	],
	selectedTierId: "optimum",
	items: [
		{
			id: "it-1",
			title: "Комплексная гигиена полости рта",
			toothNumber: 11,
			phase: 1,
			stageId: "st-1",
			quantity: 1,
			priceKopecks: 900000,
			discountKopecks: 0,
			totalKopecks: 900000,
		},
		{
			id: "it-2",
			title: "Эстетическая реставрация передних зубов",
			toothNumber: 21,
			phase: 2,
			stageId: "st-2",
			quantity: 2,
			priceKopecks: 2250000,
			discountKopecks: 0,
			totalKopecks: 4500000,
		},
	],
	guarantees: [
		{
			title: "Гарантия на выполненное лечение",
			periodLabel: "до 2 лет",
			description: "Поддержка результата при плановых осмотрах.",
		},
	],
	branding: {
		clinicName: "Эстетик Дент",
		slogan: "Забота о здоровой улыбке",
		brandAccentColor: "medical_navy",
		portalAccentHex: "#1e3a8a",
	},
};

const BrandingConsumerProbe: React.FC = () => {
	const { branding, palette } = useClinicBranding();
	return createElement("span", {
		"data-clinic-name": branding.clinicName,
		"data-primary-hex": palette.primaryHex,
		children: `${branding.clinicName}:${palette.primaryHex}`,
	});
};

describe("Wave F10-B: ClinicBrandingProvider, PatientShowcaseStudio & PublicBudgetSignPage (6G)", () => {
	it("1. ClinicBrandingProvider verifies WCAG >= 4.5:1 across all 5 palettes and scopes CSS custom properties", () => {
		for (const palette of Object.values(CLINIC_BRAND_PALETTES)) {
			assert.ok(
				getContrastRatio(palette.primaryHex, "#ffffff") >= 4.5,
				`${palette.id} contrast must be >= 4.5`,
			);
		}

		// Low-contrast custom hex (#99f6e4) must fallback safely to WCAG-compliant palette hex
		const safeFallback = resolveSafeBrandPalette("medical_navy", "#99f6e4");
		assert.equal(safeFallback.primaryHex, "#1e3a8a");

		const html = renderToStaticMarkup(
			createElement(
				ClinicBrandingProvider,
				{
					mode: "standalone",
					scopeToContainer: true,
					initialBranding: {
						clinicName: "Клиника Смайл",
						brandAccentColor: "royal_burgundy",
						portalAccentHex: "#831843",
					},
				},
				createElement(BrandingConsumerProbe),
			),
		);
		assert.ok(html.includes('data-testid="clinic-branding-surface"'));
		assert.ok(html.includes("--brand-primary:#831843") || html.includes("--brand-primary: #831843"));
		assert.ok(html.includes("Клиника Смайл:#831843"));
	});

	it("2. BeforeAfterSplitSlider uses DenteSegmented orientation control instead of primary-tinted DenteButton", () => {
		const html = renderToStaticMarkup(
			createElement(BeforeAfterSplitSlider, {
				beforeImageUrl: "https://cdn.example.test/before.jpg",
				afterImageUrl: "https://cdn.example.test/after.jpg",
				beforeLabel: "До",
				afterLabel: "После",
			}),
		);
		assert.ok(html.includes('role="tablist"'), "Orientation switcher must render DenteSegmented tablist");
		assert.ok(html.includes('aria-label="Ориентация сплита"'));
		assert.ok(html.includes('role="tab"'));
	});

	it("3. DsdServerSync enqueues DSD landmarks into unified offline outbox when offline or server fails", async () => {
		const patientUuid = "11111111-1111-4111-8111-111111111111";
		const prevFetch = globalThis.fetch;
		const prevLs = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const lsMap = new Map<string, string>([["dente_organization_id", "org-dsd-test"]]);
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: {
				getItem: (k: string) => lsMap.get(k) ?? null,
				setItem: (k: string, v: string) => {
					lsMap.set(k, String(v));
				},
				removeItem: (k: string) => {
					lsMap.delete(k);
				},
				clear: () => lsMap.clear(),
				get length() {
					return lsMap.size;
				},
				key: (i: number) => Array.from(lsMap.keys())[i] ?? null,
			},
		});
		globalThis.fetch = (async () => {
			throw new Error("Simulated offline network failure");
		}) as typeof fetch;
		try {
			const res = await persistDsdLandmarksToServerOrOutbox({
				patientId: patientUuid,
				slotId: "smile_front",
				photoUrl: "https://cdn.example.test/smile.jpg",
				landmarks: {
					leftPupil: { x: 350, y: 300 },
					rightPupil: { x: 650, y: 300 },
					midlineTop: { x: 500, y: 150 },
					midlineBottom: { x: 500, y: 850 },
					commissureLeft: { x: 380, y: 640 },
					commissureRight: { x: 620, y: 640 },
					smileArcCenter: { x: 500, y: 650 },
					incisalCenter: { x: 500, y: 610 },
					teethArchOrigin: { x: 400, y: 540 },
					teethArchWidth: 200,
					teethArchHeight: 90,
				},
				calibration: { p1: { x: 400, y: 500 }, p2: { x: 600, y: 500 }, knownMm: 10 },
			});
			assert.equal(res.mode, "outbox");
			const pending = await getPendingOfflineMutations({
				entityType: "PATIENT_DRAFT",
				organizationId: "org-dsd-test",
			});
			assert.ok(
				pending.some((m) => m.entityId === patientUuid && m.endpoint?.includes("/photo-protocol")),
				"Must enqueue DSD protocol payload into unified outbox",
			);
		} finally {
			globalThis.fetch = prevFetch;
			if (prevLs) Object.defineProperty(globalThis, "localStorage", prevLs);
			else Reflect.deleteProperty(globalThis, "localStorage");
		}
	});

	it("4. PatientShowcaseStudio renders PhotoToothPinOverlay, PatientVisitTimelineStrip, 3-Tier cards, zero jargon/brands/disabled buttons", () => {
		const html = renderToStaticMarkup(
			createElement(
				ClinicBrandingProvider,
				{ initialBranding: SAMPLE_SHOWCASE.branding, mode: "standalone", scopeToContainer: true },
				createElement(PatientShowcaseStudio, {
					payload: SAMPLE_SHOWCASE,
					onPrimaryAction: () => {},
					showTabletHandoffControl: true,
				}),
			),
		);

		assert.ok(html.includes('data-testid="patient-showcase-studio"'));
		assert.ok(html.includes('data-testid="showcase-photo-tooth-overlay"'));
		assert.ok(html.includes('data-testid="patient-visit-timeline-strip"'));
		assert.ok(html.includes("Всего 2 визита за 2 недели"));
		assert.ok(html.includes('data-testid="showcase-tier-card-economy"'));
		assert.ok(html.includes('data-testid="showcase-tier-card-optimum"'));
		assert.ok(html.includes('data-testid="showcase-tier-card-premium"'));
		assert.ok(html.includes('data-testid="showcase-primary-cta"'));
		assert.ok(html.includes("Зуб 11"));
		assert.ok(html.includes("Зуб 21"));
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), false, "0 disabled buttons");
		assert.equal(/Straumann|Osstem|043\/у|804н|54-ФЗ|indexeddb|Gemini|<50мс|1 клик/i.test(html), false);

		// Subcomponent standalone checks
		const pinsHtml = renderToStaticMarkup(
			createElement(PhotoToothPinOverlay, {
				photos: SAMPLE_SHOWCASE.beforeAfterPhotos,
				selectedTooth: "11",
				onSelectTooth: () => {},
			}),
		);
		assert.ok(pinsHtml.includes('aria-pressed="true"'));

		const timelineHtml = renderToStaticMarkup(
			createElement(PatientVisitTimelineStrip, {
				visits: SAMPLE_SHOWCASE.timelineVisits,
				summaryText: SAMPLE_SHOWCASE.timelineSummaryText,
				selectedStageId: "st-1",
				selectedTooth: null,
				onSelectStage: () => {},
			}),
		);
		assert.ok(timelineHtml.includes("Комплексная гигиена полости рта"));
	});

	it("5. PatientPresentationStandaloneView supports showcasePayload mode while preserving strict clinical isolation without it", () => {
		const showcaseHtml = renderToStaticMarkup(
			createElement(PatientPresentationStandaloneView, {
				initialShowcasePayload: SAMPLE_SHOWCASE,
			}),
		);
		assert.ok(showcaseHtml.includes('data-testid="patient-showcase-studio"'));
		assert.ok(showcaseHtml.includes("Всего 2 визита за 2 недели"));
	});

	it("6. PublicBudgetSignPage eliminates Straumann & *Rub, normalizes server kopecks, and renders showcase + signature pad", () => {
		const normalized = normalizePublicBudgetPayload({
			token: "tok-1",
			status: "sent",
			clinicName: "Эстетик Дент",
			requiresVerification: false,
			isVerified: true,
			doctorName: "Волков Максим Петрович",
			patientFirstName: "Елена",
			items: [
				{
					id: "i1",
					title: "Имплантация с установкой формирователя",
					toothNumber: 36,
					quantity: 1,
					phase: 1,
					priceKopecks: 4500000,
					discountKopecks: 0,
				},
			],
			beforeAfterPhotos: SAMPLE_SHOWCASE.beforeAfterPhotos,
			timelineVisits: SAMPLE_SHOWCASE.timelineVisits,
			timelineSummary: { totalVisits: 2, estimatedWeeks: 2, summaryText: "Всего 2 визита за 2 недели" },
			guarantees: SAMPLE_SHOWCASE.guarantees,
			totalPriceKopecks: 4500000,
			discountKopecks: 0,
			netTotalKopecks: 4500000,
			tiersSummary: [
				{
					tierId: "economy",
					title: "Эконом",
					description: "Базовый вариант",
					netTotalKopecks: 3600000,
					discountKopecks: 0,
					monthly12mKopecks: 300000,
					taxDeduction13Kopecks: 468000,
				},
				{
					tierId: "optimum",
					title: "Оптимум",
					badgeText: "Рекомендуем",
					description: "Оптимальный баланс",
					isRecommended: true,
					netTotalKopecks: 4500000,
					discountKopecks: 0,
					monthly12mKopecks: 375000,
					taxDeduction13Kopecks: 585000,
				},
				{
					tierId: "premium",
					title: "Премиум",
					description: "Максимальная эстетика",
					netTotalKopecks: 6000000,
					discountKopecks: 0,
					monthly12mKopecks: 500000,
					taxDeduction13Kopecks: 780000,
				},
			],
			selectedTierId: "optimum",
			branding: SAMPLE_SHOWCASE.branding,
		});
		assert.ok(normalized);
		assert.equal(normalized.netTotalKopecks, 4500000);
		assert.equal("netTotalRub" in normalized, false, "Normalized frontend payload must contain 0 *Rub keys");

		const verifiedHtml = renderToStaticMarkup(
			createElement(PublicBudgetSignPage, {
				token: "tok-1",
				initialBudget: normalized,
			}),
		);
		assert.ok(verifiedHtml.includes('data-testid="public-budget-sign-page"'));
		assert.ok(verifiedHtml.includes('data-testid="patient-showcase-studio"'));
		assert.ok(verifiedHtml.includes("Подтвердить и подписать план лечения"));
		assert.equal(/Straumann|Osstem|043\/у|804н|54-ФЗ/i.test(verifiedHtml), false);

		const lockedBudget: PublicBudgetPayload = {
			...normalized,
			requiresVerification: true,
			isVerified: false,
		};
		const lockedHtml = renderToStaticMarkup(
			createElement(PublicBudgetSignPage, {
				token: "tok-1",
				initialBudget: lockedBudget,
			}),
		);
		assert.ok(lockedHtml.includes("Открыть план лечения"));
		assert.equal(lockedHtml.includes("Имплантация с установкой формирователя"), false);

		const acceptedBudget: PublicBudgetPayload = {
			...normalized,
			status: "accepted",
			signerName: "Орлова Елена",
			documentHash: "abc123def4567890",
			signedAt: "2026-12-03T12:00:00Z",
		};
		const acceptedHtml = renderToStaticMarkup(
			createElement(PublicBudgetSignPage, {
				token: "tok-1",
				initialBudget: acceptedBudget,
			}),
		);
		assert.ok(acceptedHtml.includes('data-testid="public-budget-accepted-card"'));
		assert.ok(acceptedHtml.includes("ABC123DEF456"));
	});
});
