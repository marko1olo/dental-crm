import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CARIES_DIAGNOSIS_BUNDLE,
	createCustomizedBundle,
	exportCustomizedBundleToCashier54Fz,
} from "@dental/shared";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { useVisitStore } from "../../../store/visitStore";
import {
	dispatchOdontogramSoapAndBundle,
	getClinicalBundleForToothState,
} from "../../odontogram/odontogramModuleConstants";
import { ChairsideBillingItemRow } from "../ChairsideBillingItemRow";
import { ChairsideDiagnosisPackageCard } from "../ChairsideDiagnosisPackageCard";
import { ChairsideExpressGrid } from "../ChairsideExpressGrid";
import { ChairsidePackageHeader } from "../ChairsidePackageHeader";
import {
	applyDiagnosisBundleToVisit,
	exportDiagnosisBundleToCashier,
} from "../StandaloneClinicalBundlesHost";
import { hasExplicitBillingPrice, parseBillingServicesList, parseSingleBillingItem } from "../billing/billingEventItemParser";
import { inferProcedureServiceFromStamp } from "../clinicalProcedureCatalogService";
import { resolveClinicalServiceBundlesAgainstCatalog } from "../clinicalServiceBundles";
import { QuickServiceBundlesSection } from "../completedServices/QuickServiceBundlesSection";
import { buildExpressServicePayload } from "../completedServices/completedServicesPayloadEngine";
import { resolveExpressServicesAgainstCatalog } from "../completedServicesAggregator";
import { EmkServicesSection } from "../emk/EmkServicesSection";

function countPrimaryCtaButtons(html: string): number {
	const matches = html.match(/<button\b[^>]*bg-\[var\(--primary\)\][^>]*>/g);
	return matches ? matches.length : 0;
}

describe("Batch75: Visit Day-1 Hardcodes, Cashier requiresManualPricing & pCTA", () => {
	beforeEach(() => {
		useVisitStore.getState().resetDraft();
	});

	it("1. clinicalProcedureCatalogService returns null + requiresManualPricing in Day-1 prod and resolves catalog/demo", () => {
		const day1 = inferProcedureServiceFromStamp("caries", 16, [], { isDemoMode: false });
		assert.ok(day1);
		assert.equal(day1.code, "A16.07.002");
		assert.equal(day1.priceRub, null);
		assert.equal(day1.requiresManualPricing, true);

		const matchedKopecks = inferProcedureServiceFromStamp(
			"implant",
			36,
			[
				{
					id: "cat-imp",
					order804nCode: "A16.07.054",
					title: "Имплантация",
					priceKopecks: 4200000n,
					active: true,
				},
			],
			{ isDemoMode: false },
		);
		assert.ok(matchedKopecks);
		assert.equal(matchedKopecks.priceRub, 42000);
		assert.equal(matchedKopecks.requiresManualPricing, false);

		const demo = inferProcedureServiceFromStamp("caries", 16, [], { isDemoMode: true });
		assert.ok(demo);
		assert.equal(demo.priceRub, 4500);
		assert.equal(demo.requiresManualPricing, false);

		// Negative: inactive row & zero price must not resolve in prod
		const badRows = inferProcedureServiceFromStamp(
			"pulpitis",
			24,
			[
				{ id: "bad-1", code: "A16.07.030", basePriceRub: 0, active: true },
				{ id: "bad-2", code: "A16.07.030", basePriceRub: 9900, active: false },
			],
			{ isDemoMode: false },
		);
		assert.ok(badRows);
		assert.equal(badRows.priceRub, null);
		assert.equal(badRows.requiresManualPricing, true);
	});

	it("2. EmkServicesSection hides hardcoded quick prices on Day-1 prod, uses --teal-text AA token, and shows demo/live prices", () => {
		const prodHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: { dashboard: { serviceCatalog: [] } } as never },
				React.createElement(EmkServicesSection, {
					visitNoteForm: { treatmentPlan: "" },
					isDemoMode: false,
				}),
			),
		);
		assert.equal(prodHtml.includes("dark:text-[var(--teal)]"), false, "Must not use dark:text-[var(--teal)]");
		assert.equal(prodHtml.includes("dark:group-hover:text-[var(--teal)]"), false, "Must not use dark:group-hover:text-[var(--teal)]");
		assert.ok(prodHtml.includes("text-[var(--teal-text)]"), "Must use --teal-text for 11-theme WCAG AA");
		assert.ok(prodHtml.includes("group-hover:text-[var(--teal-text)]"));
		assert.ok(prodHtml.includes("в протокол и счёт"), "Expected restored yo in 'счёт'");
		assert.equal(prodHtml.replace(/\u00a0/g, " ").includes("1 500 ₽"), false);
		assert.equal(prodHtml.replace(/\u00a0/g, " ").includes("4 500 ₽"), false);
		assert.equal(prodHtml.replace(/\u00a0/g, " ").includes("5 500 ₽"), false);
		assert.ok(prodHtml.includes('aria-label="Цена не задана"'));

		const demoHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: { dashboard: { serviceCatalog: [] } } as never },
				React.createElement(EmkServicesSection, {
					visitNoteForm: { treatmentPlan: "" },
					isDemoMode: true,
				}),
			),
		);
		assert.ok(demoHtml.replace(/\u00a0/g, " ").includes("1 500 ₽"));
		assert.ok(demoHtml.replace(/\u00a0/g, " ").includes("7 500 ₽"));

		const liveHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{
					value: {
						dashboard: {
							serviceCatalog: [
								{
									id: "live-cons",
									order804nCode: "B01.065.001",
									title: "Приём врача",
									priceKopecks: 230000n,
									active: true,
								},
							],
						},
					} as never,
				},
				React.createElement(EmkServicesSection, {
					visitNoteForm: { treatmentPlan: "" },
					isDemoMode: false,
				}),
			),
		);
		assert.ok(liveHtml.replace(/\u00a0/g, " ").includes("2 300 ₽"));
		assert.equal(liveHtml.replace(/\u00a0/g, " ").includes("5 500 ₽"), false, "Unmatched chips stay unpriced on Day-1");
	});

	it("3. resolveExpressServicesAgainstCatalog, ChairsideExpressGrid & buildExpressServicePayload stay honest on Day-1 prod", () => {
		const prodExpress = resolveExpressServicesAgainstCatalog([], { isDemoMode: false });
		assert.equal(prodExpress.length, 9);
		assert.ok(prodExpress.every((s) => s.priceRub === null && s.requiresManualPricing === true));

		const partialExpress = resolveExpressServicesAgainstCatalog(
			[
				{ code: "A06.07.003", priceKopecks: 75000n, active: true },
				{ code: "B01.065.001", basePriceRub: 0, active: true },
			],
			{ isDemoMode: false },
		);
		const xray = partialExpress.find((s) => s.code804n === "A06.07.003");
		const consult = partialExpress.find((s) => s.code804n === "B01.065.001");
		assert.equal(xray?.priceRub, 750);
		assert.equal(xray?.requiresManualPricing, false);
		assert.equal(consult?.priceRub, null);
		assert.equal(consult?.requiresManualPricing, true);

		const demoExpress = resolveExpressServicesAgainstCatalog([], { isDemoMode: true });
		assert.equal(demoExpress.find((s) => s.code804n === "A06.07.003")?.priceRub, 450);

		assert.ok(consult);
		const unpricedPayload = buildExpressServicePayload(consult, "16");
		const unpricedSvc = unpricedPayload.services[0];
		assert.ok(unpricedSvc);
		assert.equal(unpricedSvc.requiresManualPricing, true);
		assert.equal("priceRub" in unpricedSvc, false);
		assert.equal(hasExplicitBillingPrice(unpricedSvc), false);

		assert.ok(xray);
		const pricedPayload = buildExpressServicePayload(xray, "16");
		assert.equal(pricedPayload.services[0]?.priceRub, 750);
		assert.equal(hasExplicitBillingPrice(pricedPayload.services[0]!), true);

		const gridProdHtml = renderToStaticMarkup(
			React.createElement(ChairsideExpressGrid, {
				selectedTooth: "16",
				catalog: [],
				isDemoMode: false,
				onAddExpressService: () => {},
			}),
		);
		assert.equal(gridProdHtml.includes("450 ₽"), false);
		assert.equal(gridProdHtml.includes("1 200 ₽"), false);
		assert.equal(gridProdHtml.includes("text-[var(--primary)]"), false);
		assert.ok(gridProdHtml.includes('aria-label="Цена не задана"'));

		const gridDemoHtml = renderToStaticMarkup(
			React.createElement(ChairsideExpressGrid, {
				selectedTooth: "16",
				catalog: [],
				isDemoMode: true,
				onAddExpressService: () => {},
			}),
		);
		assert.ok(gridDemoHtml.includes("450 ₽"));
	});

	it("4. getClinicalBundleForToothState and dispatchOdontogramSoapAndBundle use resolveClinicalServiceBundlesAgainstCatalog SSOT", () => {
		const prodBundle = getClinicalBundleForToothState("Caries", 16, {
			catalog: [],
			isDemoMode: false,
		});
		assert.ok(prodBundle);
		assert.equal(prodBundle.id, "caries");
		assert.equal(prodBundle.totalPriceRub, 0);
		assert.equal(prodBundle.totalPriceKopecks, 0);
		assert.equal(prodBundle.requiresManualPricing, true);
		assert.ok(prodBundle.services.every((s) => s.requiresManualPricing === true && s.priceKopecks === 0));

		const liveBundle = getClinicalBundleForToothState("Caries", 16, {
			catalog: [{ code: "B01.003.004.005", basePriceRub: 1350, active: true }],
			isDemoMode: false,
		});
		assert.ok(liveBundle);
		assert.equal(liveBundle.totalPriceRub, 1350);
		assert.equal(liveBundle.services[0]?.requiresManualPricing, false);
		assert.equal(liveBundle.services[1]?.requiresManualPricing, true);

		const demoBundle = getClinicalBundleForToothState("Caries", 16, {
			catalog: [],
			isDemoMode: true,
		});
		assert.equal(demoBundle?.totalPriceRub, 7500);

		const billingEvents: Array<{ services: Array<Record<string, unknown>> }> = [];
		const unsub = onClinicEvent("billing:add-services-to-invoice", (p) => {
			billingEvents.push(p as { services: Array<Record<string, unknown>> });
		});
		try {
			dispatchOdontogramSoapAndBundle({
				targets: [36],
				state: "Caries",
				findings: [{ toothNumber: 36, state: "Caries" }],
				patientId: "pat-day1",
				isTreatmentPerformedToday: true,
				catalog: [],
				isDemoMode: false,
			});
			assert.equal(billingEvents.length, 1);
			const emittedServices = billingEvents[0]?.services ?? [];
			assert.ok(emittedServices.length > 0);
			assert.ok(emittedServices.every((s) => s["requiresManualPricing"] === true && !("priceRub" in s) && !("priceKopecks" in s)));
		} finally {
			unsub();
		}
	});

	it("5. exportCustomizedBundleToCashier54Fz & StandaloneClinicalBundlesHost propagate requiresManualPricing end-to-end", () => {
		const customizedProd = createCustomizedBundle(CARIES_DIAGNOSIS_BUNDLE, {
			toothCode: "24",
			catalog: [],
			isDemoMode: false,
		});
		const cashierExport = exportCustomizedBundleToCashier54Fz(customizedProd, {
			patientId: "pat-cash-1",
			visitId: "vis-cash-1",
			toothNumber: 24,
		});
		assert.equal(cashierExport.totalKopecks, 0);
		assert.ok(cashierExport.receiptItems.length > 0);
		assert.ok(cashierExport.receiptItems.every((it) => it.requiresManualPricing === true));

		const studioEvents: unknown[] = [];
		const billingEvents: Array<{ services: Array<Record<string, unknown>> }> = [];
		const unsubStudio = onClinicEvent("studio:open", (p) => studioEvents.push(p));
		const unsubBilling = onClinicEvent("billing:add-services-to-invoice", (p) => {
			billingEvents.push(p as { services: Array<Record<string, unknown>> });
		});
		try {
			const res = exportDiagnosisBundleToCashier(cashierExport, "pat-cash-1");
			assert.equal(res.addedServicesCount, cashierExport.receiptItems.length);
			assert.equal(studioEvents.length, 1);
			assert.equal(billingEvents.length, 1);
			const emittedServices = billingEvents[0]?.services ?? [];
			assert.ok(emittedServices.every((s) => s["requiresManualPricing"] === true && !("priceRub" in s) && !("priceKopecks" in s)));

			const stored = useVisitStore.getState().completedServices;
			assert.equal(stored.length, cashierExport.receiptItems.length);
			assert.ok(stored.every((s) => s.requiresManualPricing === true && s.priceRub === undefined && s.priceKopecks === undefined));

			const parsedList = parseBillingServicesList(emittedServices);
			assert.ok(parsedList.every((p) => p.requiresManualPricing === true && p.unitPriceRub === 0));
			const parsedSingle = parseSingleBillingItem({ title: "Услуга без цены", requiresManualPricing: true });
			assert.equal(parsedSingle.requiresManualPricing, true);

			const rowHtml = renderToStaticMarkup(
				React.createElement(ChairsideBillingItemRow, {
					item: parsedList[0]!,
					index: 0,
					isWarranty100: false,
					onToggleWarranty: () => {},
					onQuantityChange: () => {},
					onStepPrice: () => {},
					onPriceChange: () => {},
					onRemoveService: () => {},
				}),
			);
			assert.ok(rowHtml.includes("Цена не задана"));
		} finally {
			unsubStudio();
			unsubBilling();
		}

		// applyDiagnosisBundleToVisit also preserves requiresManualPricing without fake 0 RUB
		useVisitStore.getState().resetDraft();
		applyDiagnosisBundleToVisit([], {
			bundleId: "caries",
			bundleTitle: "Лечение кариеса",
			diagnosisIcd10: "K02.1",
			source: "chairside_diagnosis_package",
			services: [
				{
					id: "srv-unpriced",
					code: "A16.07.002",
					code804n: "A16.07.002",
					title: "Изоляция коффердамом",
					price: 0,
					priceRub: 0,
					unitPriceRub: 0,
					priceKopecks: 0,
					quantity: 1,
					requiresManualPricing: true,
				},
			],
		});
		const appliedStored = useVisitStore.getState().completedServices;
		assert.equal(appliedStored.length, 1);
		assert.equal(appliedStored[0]?.requiresManualPricing, true);
		assert.equal(appliedStored[0]?.priceKopecks, undefined);

		// Demo export keeps requiresManualPricing undefined/absent
		const customizedDemo = createCustomizedBundle(CARIES_DIAGNOSIS_BUNDLE, {
			toothCode: "24",
			catalog: [],
			isDemoMode: true,
		});
		const demoExport = exportCustomizedBundleToCashier54Fz(customizedDemo, { toothNumber: 24 });
		assert.ok(demoExport.totalKopecks > 0);
		assert.ok(demoExport.receiptItems.every((it) => it.requiresManualPricing === undefined));
	});

	it("6. ChairsideDiagnosisPackageCard keeps pCTA === 1 and QuickServiceBundlesSection uses --primary-text + dynamic count", () => {
		const headerHtml = renderToStaticMarkup(
			React.createElement(ChairsidePackageHeader, {
				activeBundle: CARIES_DIAGNOSIS_BUNDLE,
				selectedTooth: "16",
				onSelectBundle: () => {},
			}),
		);
		assert.equal(countPrimaryCtaButtons(headerHtml), 0, "Bundle selector chips must never use variant='primary'");
		assert.ok(headerHtml.includes('role="group"'));
		assert.ok(headerHtml.includes('aria-pressed="true"'));
		assert.ok(headerHtml.includes('aria-pressed="false"'));
		assert.equal(headerHtml.includes("dark:bg-teal-500"), false);

		const cardHtml = renderToStaticMarkup(
			React.createElement(ChairsideDiagnosisPackageCard, {
				selectedTooth: "16",
				catalog: [],
				isDemoMode: false,
			}),
		);
		assert.equal(countPrimaryCtaButtons(cardHtml), 1, "ChairsideDiagnosisPackageCard must have strictly 1 Primary CTA");
		assert.ok(cardHtml.includes('data-testid="apply-diagnosis-bundle-btn"'));

		const resolvedBundles = resolveClinicalServiceBundlesAgainstCatalog([], { isDemoMode: false });
		const quickHtml = renderToStaticMarkup(
			React.createElement(QuickServiceBundlesSection, {
				resolvedBundles,
				bundlesExpanded: false,
				onToggleBundlesExpanded: () => {},
				onAddBundle: () => {},
				selectedTooth: "16",
			}),
		);
		assert.equal(quickHtml.includes("text-[var(--primary)]"), false, "Must replace text-[var(--primary)] with --primary-text");
		assert.ok(quickHtml.includes("text-[var(--primary-text)]"));
		assert.ok(quickHtml.includes(`Показать все (${resolvedBundles.length})`));
		assert.equal(quickHtml.includes("Показать все 4 пакета"), false);
	});
});
