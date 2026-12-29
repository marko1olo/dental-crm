import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	createBundleInvoiceExport,
	createBundleInvoiceItems,
	createChairsideBundleInvoiceItems,
	getClinicalBundleById,
} from "../bundlesEngine";
import type { CatalogServiceLookupItem } from "../treatmentPlanPricingEngine";
import { applyClinicalBundleApi } from "../../../services/treatmentPlansApi";
import { KNOWN_MANIPULATIONS_804N } from "../../../services/voice/dentalGrammar/constants/manipulations804n";
import { extractProcedures804n } from "../../../services/voice/dentalGrammarParser";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("Batch52: bundleInvoiceExporter Day-1 parity, applyClinicalBundleApi flags, voice names debrand", () => {
	it("1. createBundleInvoiceItems & alias follow Batch40 Day-1 / partial / full / demo / customPriceMap contract", () => {
		const cariesBundle = getClinicalBundleById("caries_turnkey");
		assert.ok(cariesBundle);
		assert.equal(createChairsideBundleInvoiceItems, createBundleInvoiceItems);

		// Day-1 empty pricelist (both omitted and explicit []) -> 0 fake prices, explicit manual-pricing flags
		for (const opts of [
			{ toothNumber: 26 },
			{ toothNumber: 26, catalogPricelist: [] as CatalogServiceLookupItem[], isDemoMode: false },
		]) {
			const items = createBundleInvoiceItems("caries_turnkey", opts);
			assert.equal(items.length, 4);
			for (const it of items) {
				assert.equal(it.priceRub, 0);
				assert.equal(it.fromCatalog, false);
				assert.equal(it.isDraft, true);
				assert.equal(it.requiresManualPricing, true);
				assert.equal(it.category, "therapy");
				assert.ok(it.id.startsWith("inv-item-caries_turnkey-26-"));
			}
		}

		// Partial catalog + customPriceMap edge cases (explicit 0 warranty, negative clamp, NaN rejected)
		const first = cariesBundle.items[0]!;
		const second = cariesBundle.items[1]!;
		const third = cariesBundle.items[2]!;
		const fourth = cariesBundle.items[3]!;
		const partialCatalog: readonly CatalogServiceLookupItem[] = [
			{
				id: "cat-1",
				title: first.name,
				category: first.category,
				basePriceRub: 1350,
				serviceCode: first.serviceCode,
				order804nCode: first.code804n,
				active: true,
			},
		];
		const mixed = createBundleInvoiceItems("caries_turnkey", {
			toothNumber: 26,
			catalogPricelist: partialCatalog,
			isDemoMode: false,
			customPriceMap: {
				[second.id]: 0,
				[third.id]: -500,
				[fourth.id]: Number.NaN,
			},
		});
		assert.equal(mixed[0]?.priceRub, 1350);
		assert.equal(mixed[0]?.fromCatalog, true);
		assert.equal(mixed[0]?.isDraft, false);
		assert.equal(mixed[0]?.requiresManualPricing, false);

		assert.equal(mixed[1]?.priceRub, 0);
		assert.equal(mixed[1]?.fromCatalog, false);
		assert.equal(mixed[1]?.isDraft, false);
		assert.equal(mixed[1]?.requiresManualPricing, false);

		assert.equal(mixed[2]?.priceRub, 0);
		assert.equal(mixed[2]?.requiresManualPricing, false);

		// NaN custom price must NOT poison priceRub; falls back to honest Day-1 unresolved state
		assert.equal(Number.isNaN(mixed[3]?.priceRub), false);
		assert.equal(mixed[3]?.priceRub, 0);
		assert.equal(mixed[3]?.isDraft, true);
		assert.equal(mixed[3]?.requiresManualPricing, true);

		// Full catalog (hygiene_turnkey -> toothNumber omitted, category hygiene)
		const full = createBundleInvoiceItems("hygiene_turnkey", {
			catalogPricelist: getClinicalBundleById("hygiene_turnkey")!.items.map((it, idx) => ({
				id: `hyg-${idx}`,
				title: it.name,
				category: it.category,
				basePriceRub: 1500,
				serviceCode: it.serviceCode,
				active: true,
			})),
			isDemoMode: false,
		});
		assert.equal(full.length, 4);
		for (const it of full) {
			assert.equal(it.category, "hygiene");
			assert.equal(it.toothNumber, undefined);
			assert.equal(it.priceRub, 1500);
			assert.equal(it.fromCatalog, true);
			assert.equal(it.requiresManualPricing, false);
		}

		// Demo mode still populates showcase prices with isDraft: false
		const demo = createBundleInvoiceItems("caries_turnkey", { toothNumber: 16, isDemoMode: true });
		for (const it of demo) {
			assert.ok(it.priceRub > 0);
			assert.equal(it.fromCatalog, false);
			assert.equal(it.isDraft, false);
			assert.equal(it.requiresManualPricing, false);
		}

		// createBundleInvoiceExport Day-1 keeps 0 total + manual flags (never 7500 ₽)
		const day1Export = createBundleInvoiceExport("caries_turnkey", { toothNumber: 16, isDemoMode: false });
		assert.equal(day1Export.grossTotalRub, 0);
		assert.equal(day1Export.netTotalRub, 0);
		assert.equal(day1Export.netTotalKopecks, 0);
		for (const it of day1Export.items) {
			assert.equal(it.requiresManualPricing, true);
			assert.equal(it.isDraft, true);
			assert.equal(it.fromCatalog, false);
		}

		// Unknown bundle throws
		assert.throws(() => createBundleInvoiceItems("missing_bundle"), /Пакет не найден/);
	});

	it("2. applyClinicalBundleApi preserves Day-1 priceId, fromCatalog, isDraft, requiresManualPricing, unresolvedServices, messageRu", async () => {
		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({
					success: true,
					bundleId: "hygiene_turnkey",
					bundleTitle: "Профгигиена",
					toothNumber: null,
					totalKopecks: 0,
					totalRub: 0,
					itemsCount: 1,
					requiresManualPricing: true,
					unresolvedServices: [{ serviceCode: "A16.07.020", code804n: "A16.07.020", name: "Скейлинг" }],
					messageRu: "Позиции пакета добавлены без цен — укажите их в прейскуранте или прямо в плане лечения.",
					items: [
						{
							id: "item-1",
							bundleId: "hygiene_turnkey",
							priceId: "A16.07.020",
							serviceCode: "A16.07.020",
							code804n: "A16.07.020",
							name: "Скейлинг",
							priceKopecks: 0,
							unitPriceKopecks: 0,
							fromCatalog: false,
							isDraft: true,
							requiresManualPricing: true,
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);

		const res = await applyClinicalBundleApi({ bundleId: "hygiene_turnkey" });
		assert.equal(res.requiresManualPricing, true);
		assert.equal(res.unresolvedServices?.length, 1);
		assert.ok(res.messageRu?.includes("без цен"));
		assert.equal(res.items[0]?.priceId, "A16.07.020");
		assert.equal(res.items[0]?.fromCatalog, false);
		assert.equal(res.items[0]?.isDraft, true);
		assert.equal(res.items[0]?.requiresManualPricing, true);
	});

	it("3. manipulations804n removes Оптрагейт and Air-Flow from visible names while keeping STT voice patterns intact", () => {
		const bannedRe = /Оптрагейт|Optra\s*Gate|Air-Flow|Air\s+Flow/i;
		const cofferdam = KNOWN_MANIPULATIONS_804N.find((r) => r.code804n === "CLINIC.COFFERDAM");
		const hygiene = KNOWN_MANIPULATIONS_804N.find((r) => r.code804n === "A16.07.020");
		assert.ok(cofferdam);
		assert.ok(hygiene);

		for (const rule of KNOWN_MANIPULATIONS_804N) {
			assert.equal(bannedRe.test(rule.name), false, `Visible name leaked brand: ${rule.name}`);
		}
		assert.ok(cofferdam.name.includes("ретрактор"));
		assert.ok(hygiene.name.includes("воздушно-абразивная обработка зубов"));

		// Class A STT matching patterns must still match spoken brand inputs
		assert.ok(cofferdam.patterns.includes("оптрагейт"));
		assert.ok(cofferdam.patterns.includes("optra gate"));
		assert.ok(hygiene.patterns.includes("air flow"));

		for (const spoken of ["наложение оптрагейт", "поставили optra gate"]) {
			const hit = extractProcedures804n(spoken, 16).find((p) => p.code804n === "CLINIC.COFFERDAM");
			assert.ok(hit, `STT pattern broke for '${spoken}'`);
			assert.equal(bannedRe.test(hit.name), false);
		}

		const airFlowHit = extractProcedures804n("сделали чистку air flow", 11).find(
			(p) => p.code804n === "A16.07.020",
		);
		assert.ok(airFlowHit, "STT pattern broke for 'air flow'");
		assert.equal(bannedRe.test(airFlowHit.name), false);
	});
});
