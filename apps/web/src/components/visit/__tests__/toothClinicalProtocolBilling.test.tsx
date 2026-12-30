/**
 * toothClinicalProtocolBilling.test.tsx
 *
 * DENTE Dental CRM — Canonical Clinical Treatment Packages & Visit Billing Integration
 * (CANONICAL_DIAGNOSIS_BUNDLES -> useVisitStore.ts -> Chairside Billing SSOT)
 *
 * CONSTITUTIONAL MANDATES TESTED:
 * - Supreme Law: THE HAMMER MASTER PROMPT & .agents/AGENTS.md
 * - Mandate 8e: Doctor & Staff Autonomy (1-click batch protocol addition without bureaucratic friction).
 * - Mandate 8k: CRM != Reality Simulator (Dynamic clinical packages directly into visit billing).
 * - Mandate 8d: Zero Cartoon Emojis (Strictly vector icons & professional typography).
 * - Mandate 8x/8ap: Clean Language (Zero bird-language / raw regulatory codes in clinical UI labels).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	CANONICAL_DIAGNOSIS_BUNDLES,
	CARIES_DIAGNOSIS_BUNDLE,
	PULPITIS_DIAGNOSIS_BUNDLE,
	EXTRACTION_DIAGNOSIS_BUNDLE,
	HYGIENE_DIAGNOSIS_BUNDLE,
	getDiagnosisBundleByToothState,
	getDiagnosisBundleByIcd10,
	createCustomizedBundle,
	exportCustomizedBundleToCashier54Fz,
	kopecksToRubles,
	ORDER_804N_CODE_RE,
} from "@dental/shared";
import { useVisitStore } from "../../../store/visitStore";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";
import { hasExplicitBillingPrice } from "../billing/billingEventItemParser";
import { ChairsideDiagnosisPackageCard } from "../ChairsideDiagnosisPackageCard";
import { resolveClinicalServiceBundlesAgainstCatalog } from "../clinicalServiceBundles";
import { buildBundlePayload } from "../completedServices/completedServicesPayloadEngine";
import { QuickServiceBundlesSection } from "../completedServices/QuickServiceBundlesSection";
import { useDiagnosisPackage } from "../useDiagnosisPackage";
import { EmkServicesSection } from "../emk/EmkServicesSection";

// Cartoon emoji detector per Mandate 8d
const CARTOON_EMOJI_REGEX =
	/[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

function hasCartoonEmojis(text: string): boolean {
	return CARTOON_EMOJI_REGEX.test(text);
}

// Bird-language detector: strict ban on dev-jargon and raw regulatory jargon in patient-facing UI
const BIRD_LANGUAGE_REGEX =
	/(?:мандат|мандеит|ффд\s*1\.2|ккт\s*54|54-фз|804н\s*в\s*счет|1-клик\s*допуск|без\s*\d+\s*чекбокс)/i;

describe("Canonical Clinical Treatment Packages & Tooth Billing Integration", () => {
	it("CANONICAL_DIAGNOSIS_BUNDLES registry contains primary clinical pathologies", () => {
		assert.ok(CANONICAL_DIAGNOSIS_BUNDLES.length >= 5, "At least 5 canonical diagnosis bundles must exist");
		assert.ok(CARIES_DIAGNOSIS_BUNDLE, "Caries bundle must exist");
		assert.ok(PULPITIS_DIAGNOSIS_BUNDLE, "Pulpitis bundle must exist");
		assert.ok(EXTRACTION_DIAGNOSIS_BUNDLE, "Extraction bundle must exist");
		assert.ok(HYGIENE_DIAGNOSIS_BUNDLE, "Hygiene bundle must exist");
	});

	it("resolves diagnosis bundle dynamically by tooth state and ICD-10", () => {
		const cariesByState = getDiagnosisBundleByToothState("Caries");
		assert.ok(cariesByState, "Caries bundle by state exists");
		assert.equal(cariesByState?.id, CARIES_DIAGNOSIS_BUNDLE.id);

		const pulpitisByState = getDiagnosisBundleByToothState("Pulpitis");
		assert.ok(pulpitisByState, "Pulpitis bundle by state exists");
		assert.equal(pulpitisByState?.id, PULPITIS_DIAGNOSIS_BUNDLE.id);

		const cariesByIcd = getDiagnosisBundleByIcd10("K02.1");
		assert.ok(cariesByIcd, "Caries by ICD K02.1 exists");
		assert.equal(cariesByIcd?.diagnosisIcd10, "K02.1");

		const pulpitisByIcd = getDiagnosisBundleByIcd10("K04.0");
		assert.ok(pulpitisByIcd, "Pulpitis by ICD K04.0 exists");
		assert.equal(pulpitisByIcd?.diagnosisIcd10, "K04.0");
	});

	it("creates customized bundle with tooth binding and exact kopecks calculation in demo mode", () => {
		const customized = createCustomizedBundle(CARIES_DIAGNOSIS_BUNDLE, {
			toothCode: "16",
			isDemoMode: true,
		});

		assert.equal(customized.bundleId, CARIES_DIAGNOSIS_BUNDLE.id);
		assert.ok(customized.items.length > 0, "Bundle must contain services");
		assert.ok(customized.totalKopecks > 0, "Total kopecks must be positive");
		assert.equal(customized.totalRub, kopecksToRubles(customized.totalKopecks), "Rubles match kopecks conversion");

		for (const item of customized.items) {
			assert.equal(item.toothCode, "16", "All bundle items bound to tooth 16");
			assert.ok(item.priceKopecks > 0, "Price in kopecks must be positive");
			assert.ok(ORDER_804N_CODE_RE.test(item.code804n), `Nomenclature code must follow official format: ${item.code804n}`);
		}
	});

	it("exports customized bundle to cashier payload with valid 54-FZ data structures in demo mode", () => {
		const customized = createCustomizedBundle(PULPITIS_DIAGNOSIS_BUNDLE, {
			toothCode: "46",
			isDemoMode: true,
		});

		const cashierExport = exportCustomizedBundleToCashier54Fz(customized, {
			patientId: "pat-test-1",
			visitId: "vis-test-1",
			toothNumber: 46,
		});

		assert.equal(cashierExport.patientId, "pat-test-1");
		assert.equal(cashierExport.visitId, "vis-test-1");
		assert.equal(cashierExport.toothNumber, 46);
		assert.equal(cashierExport.totalKopecks, customized.totalKopecks);
		assert.equal(cashierExport.receiptItems.length, customized.checkedCount);

		for (const item of cashierExport.receiptItems) {
			assert.equal(item.toothNumber, 46);
			assert.equal(item.toothCode, "46");
			assert.ok(item.sumKopecks > 0);
			assert.ok(item.priceKopecks > 0);
		}
	});

	it("All canonical packages have zero cartoon emojis and zero regulatory bird-language in titles", () => {
		for (const bundle of CANONICAL_DIAGNOSIS_BUNDLES) {
			assert.ok(!hasCartoonEmojis(bundle.bundleTitle), `Bundle ${bundle.id} title has emojis`);
			assert.ok(!hasCartoonEmojis(bundle.diagnosisTitle), `Bundle ${bundle.id} diagnosisTitle has emojis`);
			assert.ok(!BIRD_LANGUAGE_REGEX.test(bundle.bundleTitle), `Bundle ${bundle.id} title has bird-language`);
			for (const svc of bundle.services) {
				assert.ok(!hasCartoonEmojis(svc.title), `Service ${svc.id} title has emojis`);
				assert.ok(!BIRD_LANGUAGE_REGEX.test(svc.title), `Service ${svc.id} title has bird-language`);
			}
		}
	});

	it("batch dispatches protocol services to useVisitStore with tooth binding and kopecks integrity", () => {
		useVisitStore.setState({ completedServices: [] });

		const initialServices = useVisitStore.getState().completedServices;
		assert.equal(initialServices.length, 0);

		const toothCode = "46";
		const toothNum = 46;
		const customized = createCustomizedBundle(PULPITIS_DIAGNOSIS_BUNDLE, {
			toothCode,
			isDemoMode: true,
		});

		for (const item of customized.items) {
			useVisitStore.getState().addCompletedService({
				serviceId: `${item.serviceId}-${toothCode}`,
				code804n: item.code804n,
				name: item.title,
				priceRub: item.priceRub,
				priceKopecks: item.priceKopecks,
				quantity: 1,
				category: item.category,
				toothNumber: toothNum,
				toothCode: toothCode,
			});
		}

		useVisitStore.getState().applyServicesToToothState({
			toothNumber: toothNum,
			toothCode: toothCode,
			services: customized.items.map((it) => ({
				code804n: it.code804n,
				title: it.title,
				price: it.priceRub,
				toothNumber: toothNum,
				toothCode: toothCode,
			})),
		});

		const updatedServices = useVisitStore.getState().completedServices;
		assert.equal(updatedServices.length, customized.items.length, "Store contains all bundle services");

		for (const svc of updatedServices) {
			assert.equal(svc.toothCode, "46");
			assert.equal(svc.toothNumber, 46);
			assert.ok(svc.priceRub > 0);
			assert.ok(svc.priceKopecks > 0);
			assert.equal(svc.priceKopecks, Math.round(svc.priceRub * 100));
		}

		const totalSumKopecks = updatedServices.reduce((sum, s) => sum + s.priceKopecks, 0);
		assert.equal(totalSumKopecks, customized.totalKopecks, "Total sum matches customized bundle kopecks");
	});

	it("Day-1 prod: createCustomizedBundle and resolveClinicalServiceBundlesAgainstCatalog never fabricate showcase prices", () => {
		const day1Customized = createCustomizedBundle(CARIES_DIAGNOSIS_BUNDLE, {
			toothCode: "16",
		});
		assert.equal(day1Customized.totalKopecks, 0);
		assert.equal(day1Customized.totalRub, 0);
		assert.equal(day1Customized.checkedCount, CARIES_DIAGNOSIS_BUNDLE.services.length);
		for (const item of day1Customized.items) {
			assert.equal(item.fromCatalog, false);
			assert.equal(item.isDraft, true);
			assert.equal(item.requiresManualPricing, true);
			assert.equal(item.priceKopecks, 0);
			assert.equal(item.priceRub, 0);
		}

		const day1Bundles = resolveClinicalServiceBundlesAgainstCatalog([]);
		assert.ok(day1Bundles.length > 0);
		const day1Caries = day1Bundles.find((b) => b.id === "caries");
		assert.ok(day1Caries);
		assert.equal(day1Caries.totalPriceRub, 0);
		assert.equal(day1Caries.totalPriceKopecks, 0);
		assert.equal(day1Caries.requiresManualPricing, true);
		assert.equal(day1Caries.missingPriceCount, day1Caries.services.length);
		assert.ok(day1Caries.services.every((s) => s.requiresManualPricing === true && s.fromCatalog === false && s.priceKopecks === 0));

		const demoBundles = resolveClinicalServiceBundlesAgainstCatalog([], { isDemoMode: true });
		const demoCaries = demoBundles.find((b) => b.id === "caries");
		assert.ok(demoCaries);
		assert.equal(demoCaries.totalPriceRub, 7500);
		assert.equal(demoCaries.totalPriceKopecks, 750000);
		assert.notEqual(demoCaries.requiresManualPricing, true);

		const partialBundles = resolveClinicalServiceBundlesAgainstCatalog([
			{
				id: "cat-hyg-order",
				code: "CLINIC-HYG",
				order804nCode: " a16.07.020 ",
				title: "УЗ-снятие отложений",
				basePriceRub: 2900,
				active: true,
			},
			{
				id: "cat-air-zero",
				code: "A16.07.051",
				title: "Чистка без цены",
				basePriceRub: 0,
				priceKopecks: 0n,
				active: true,
			},
		]);
		const partialHygiene = partialBundles.find((b) => b.id === "hygiene");
		assert.ok(partialHygiene);
		assert.equal(partialHygiene.totalPriceRub, 2900);
		assert.equal(partialHygiene.totalPriceKopecks, 290000);
		assert.equal(partialHygiene.requiresManualPricing, true);
		assert.equal(partialHygiene.missingPriceCount, 3);
		assert.equal(partialHygiene.services[0]?.fromCatalog, true);
		assert.equal(partialHygiene.services[0]?.requiresManualPricing, false);
		assert.equal(partialHygiene.services[1]?.fromCatalog, false);
		assert.equal(partialHygiene.services[1]?.requiresManualPricing, true);

		const bundlePayload = buildBundlePayload(partialHygiene, "24");
		const firstSvc = bundlePayload.services[0];
		const secondSvc = bundlePayload.services[1];
		assert.ok(firstSvc);
		assert.ok(secondSvc);
		assert.equal(firstSvc.priceRub, 2900);
		assert.equal(hasExplicitBillingPrice(firstSvc), true);
		assert.equal(secondSvc.priceRub, undefined);
		assert.equal(hasExplicitBillingPrice(secondSvc), false);
		assert.equal(
			hasExplicitBillingPrice({ priceKopecks: 0, priceRub: 0, requiresManualPricing: true }),
			false,
			"Explicit requiresManualPricing flag must suppress deceptive 0 RUB billing toast",
		);
	});

	it("ChairsideDiagnosisPackageCard renders honest Day-1 dashes without disabling Primary CTA", () => {
		const day1Html = renderToStaticMarkup(
			React.createElement(ChairsideDiagnosisPackageCard, {
				selectedTooth: "16",
				catalog: [],
				isDemoMode: false,
			}),
		);
		assert.ok(day1Html.includes('data-testid="diagnosis-bundle-manual-price-hint"'));
		assert.ok(day1Html.includes("Цена не задана — укажите вручную в счёте"));
		assert.ok(day1Html.includes("Цена не задана"));
		assert.match(
			day1Html,
			/data-testid="diagnosis-bundle-total"[^>]*>—<\/strong>/,
			"Summary total element must render '—' instead of deceptive 0 RUB on Day-1",
		);
		assert.equal(day1Html.includes("7\u00a0500"), false, "Must never leak showcase 7 500 RUB in prod");
		assert.equal(day1Html.includes("7 500"), false, "Must never leak showcase 7 500 RUB in prod");
		assert.equal(day1Html.includes("(0\u00a0₽)"), false, "CTA must not show deceptive (0 RUB)");
		assert.equal(day1Html.includes("(0 ₽)"), false, "CTA must not show deceptive (0 RUB)");
		assert.equal(day1Html.includes("text-[var(--primary)]"), false, "Must not use --primary as text color");
		assert.equal(/<button[^>]*\sdisabled(?==|[\s>])/i.test(day1Html), false, "Mandate 8e: buttons must stay enabled");

		const partialHtml = renderToStaticMarkup(
			React.createElement(ChairsideDiagnosisPackageCard, {
				selectedTooth: "16",
				catalog: [
					{
						id: "cat-anes",
						code: "B01.003.004.005",
						title: "Анестезия клиники",
						basePriceRub: 1100,
						active: true,
					},
				],
				isDemoMode: false,
			}),
		);
		assert.ok(partialHtml.includes("1\u00a0100") || partialHtml.includes("1 100"));
		assert.ok(partialHtml.includes("Без цены: 3 из 4 — укажите вручную"));
		assert.ok(partialHtml.includes('data-testid="package-service-unpriced-A16.07.002"'));
		assert.equal(/<button[^>]*\sdisabled(?==|[\s>])/i.test(partialHtml), false);

		const demoHtml = renderToStaticMarkup(
			React.createElement(ChairsideDiagnosisPackageCard, {
				selectedTooth: "16",
				catalog: [],
				isDemoMode: true,
			}),
		);
		assert.equal(demoHtml.includes('data-testid="diagnosis-bundle-manual-price-hint"'), false, "Zero noise when all prices are resolved");
		assert.ok(demoHtml.includes("7\u00a0500") || demoHtml.includes("7 500"));

		const quickDay1Html = renderToStaticMarkup(
			React.createElement(QuickServiceBundlesSection, {
				resolvedBundles: resolveClinicalServiceBundlesAgainstCatalog([], { isDemoMode: false }),
				bundlesExpanded: false,
				onToggleBundlesExpanded: () => {},
				onAddBundle: () => {},
				selectedTooth: "16",
			}),
		);
		assert.equal(quickDay1Html.includes("7\u00a0500"), false);
		assert.equal(quickDay1Html.includes("7 500"), false);
		assert.ok(quickDay1Html.includes(">—<"));

		const emkDay1Html = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: {} },
				React.createElement(EmkServicesSection, {
					visitNoteForm: { treatmentPlan: "" },
				}),
			),
		);
		assert.equal(emkDay1Html.includes("7\u00a0500"), false, "EmkServicesSection bundles must not leak 7 500 RUB on Day-1");
		assert.equal(emkDay1Html.includes("7 500"), false);
		assert.ok(emkDay1Html.includes('data-testid="clinical-bundle-btn-caries"'));
		assert.ok(emkDay1Html.includes(">—<"));
	});

	it("useDiagnosisPackage separates static clinical-bundles cache from live serviceCatalog on Day-1", () => {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false, staleTime: Infinity } },
		});
		// Seed React Query cache with static clinical-bundles payload carrying fake template prices
		qc.setQueryData(["catalogs", "clinical-bundles"], {
			ok: true,
			catalogKind: "clinical-bundles",
			count: 1,
			etag: '"dente-clinical-bundles-test"',
			items: [
				{
					id: "tpl-caries",
					code: "A16.07.002",
					code804n: "A16.07.002",
					title: "Статический шаблон (не живой прайс)",
					basePriceRub: 99999,
					priceKopecks: 9999900,
					active: true,
				},
			],
		});

		let day1HookResult: ReturnType<typeof useDiagnosisPackage> | null = null;
		const Probe = () => {
			day1HookResult = useDiagnosisPackage("16", null, null, [], undefined, undefined, false);
			return null;
		};
		renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(
					AppLogicProvider,
					{ value: { dashboard: { serviceCatalog: [] } } },
					React.createElement(Probe),
				),
			),
		);
		assert.ok(day1HookResult, "useDiagnosisPackage must execute");
		assert.equal(day1HookResult.customized.totalKopecks, 0, "Static template cache must never leak prices into Day-1 catalog");
		assert.ok(
			day1HookResult.customized.items.every((it) => it.requiresManualPricing === true && it.fromCatalog === false),
			"Every Day-1 item must stay requiresManualPricing: true",
		);

		let liveHookResult: ReturnType<typeof useDiagnosisPackage> | null = null;
		const LiveProbe = () => {
			liveHookResult = useDiagnosisPackage("16", null, null, [], undefined, undefined, false);
			return null;
		};
		renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(
					AppLogicProvider,
					{
						value: {
							dashboard: {
								serviceCatalog: [
									{
										id: "live-b01",
										code: "B01.003.004.005",
										title: "Анестезия клиники",
										basePriceRub: 1200,
										active: true,
									},
								],
							},
						},
					},
					React.createElement(LiveProbe),
				),
			),
		);
		assert.ok(liveHookResult);
		assert.equal(liveHookResult.customized.totalRub, 1200, "Live dashboard.serviceCatalog must still price matching service");
		const matchedAnes = liveHookResult.customized.items.find((it) => it.code804n === "B01.003.004.005");
		assert.equal(matchedAnes?.fromCatalog, true);
		assert.equal(matchedAnes?.requiresManualPricing, false);
		qc.clear();
	});
});
