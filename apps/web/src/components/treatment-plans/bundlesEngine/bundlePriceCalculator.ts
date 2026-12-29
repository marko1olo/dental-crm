import {
	type Kopecks,
	kopecksToRubles,
	parseKopecks,
	sumKopecks,
} from "@dental/shared";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import type {
	ClinicalBundleId,
	ClinicalBundleItemTemplate,
} from "../treatmentPlanBundlesPresets";
import {
	type CatalogServiceLookupItem,
	matchCatalogService,
} from "../treatmentPlanPricingEngine";
import { getClinicalBundleById } from "./bundleRegistry";

export interface CalculateBundlePriceOptions {
	readonly selectedItemIds?: readonly string[] | undefined;
	readonly catalogPricelist?: readonly CatalogServiceLookupItem[] | undefined;
	readonly isDemoMode?: boolean | undefined;
}

export interface BundlePriceBreakdown {
	readonly totalRub: number;
	readonly totalKopecks: Kopecks;
	readonly catalogTotalRub: number | null;
	readonly selectedItems: readonly ClinicalBundleItemTemplate[];
	readonly excludedItems: readonly ClinicalBundleItemTemplate[];
	readonly savingsRub: number;
	readonly savingsKopecks: Kopecks;
	readonly isFullySelected: boolean;
	readonly matchedCount: number;
	readonly missingCount: number;
	readonly unpricedItemIds: readonly string[];
	readonly requiresManualPricing: boolean;
	readonly hasCompleteCatalogPrice: boolean;
}

function resolveBundleItemKopecks(
	item: ClinicalBundleItemTemplate,
	catalogPricelist: readonly CatalogServiceLookupItem[] | undefined,
	isDemo: boolean,
): { readonly kopecks: Kopecks; readonly fromCatalog: boolean; readonly unpriced: boolean } {
	const hasCatalog = Boolean(catalogPricelist && catalogPricelist.length > 0);
	if (hasCatalog) {
		const itemServiceCode = (item.serviceCode || item.code804n || "").trim();
		const keywords = [item.name, ...(itemServiceCode ? [itemServiceCode] : [])];
		const matched = matchCatalogService(
			catalogPricelist,
			item.category,
			keywords,
			item.defaultPriceRub,
			itemServiceCode || undefined,
			{
				isDemoMode: isDemo,
				...(itemServiceCode ? { serviceCode: itemServiceCode } : {}),
			},
		);
		if (matched.fromCatalog) {
			return {
				kopecks: parseKopecks(matched.priceRub),
				fromCatalog: true,
				unpriced: false,
			};
		}
		if (isDemo) {
			return {
				kopecks: parseKopecks(matched.priceRub),
				fromCatalog: false,
				unpriced: false,
			};
		}
		return { kopecks: 0 as Kopecks, fromCatalog: false, unpriced: true };
	}

	if (isDemo) {
		return {
			kopecks: item.defaultPriceKopecks ?? parseKopecks(item.defaultPriceRub),
			fromCatalog: false,
			unpriced: false,
		};
	}

	return { kopecks: 0 as Kopecks, fromCatalog: false, unpriced: true };
}

export function calculateBundlePrice(
	bundleId: ClinicalBundleId,
	selectedItemIdsOrOptions?: readonly string[] | CalculateBundlePriceOptions,
): BundlePriceBreakdown {
	const bundle = getClinicalBundleById(bundleId);
	if (!bundle) {
		throw new Error(`[treatmentPlanBundlesEngine] Пакет не найден: ${bundleId}`);
	}

	const isOptionsObject =
		selectedItemIdsOrOptions !== undefined &&
		!Array.isArray(selectedItemIdsOrOptions) &&
		typeof selectedItemIdsOrOptions === "object";
	const options: CalculateBundlePriceOptions = isOptionsObject
		? selectedItemIdsOrOptions
		: { selectedItemIds: selectedItemIdsOrOptions };
	const selectedItemIds = options.selectedItemIds;
	const catalogPricelist = options.catalogPricelist;
	const isDemo = isDemoShowcaseMode(options.isDemoMode);
	const hasCatalog = Boolean(catalogPricelist && catalogPricelist.length > 0);

	const selectedSet =
		selectedItemIds && selectedItemIds.length > 0 ? new Set(selectedItemIds) : null;

	const selectedItems: ClinicalBundleItemTemplate[] = [];
	const excludedItems: ClinicalBundleItemTemplate[] = [];
	const selectedKopecksList: Kopecks[] = [];
	const fullKopecksList: Kopecks[] = [];
	const unpricedItemIds: string[] = [];
	let matchedCount = 0;

	for (const item of bundle.items) {
		const resolved = resolveBundleItemKopecks(item, catalogPricelist, isDemo);
		fullKopecksList.push(resolved.kopecks);
		if (selectedSet === null || selectedSet.has(item.id)) {
			selectedItems.push(item);
			selectedKopecksList.push(resolved.kopecks);
			if (resolved.fromCatalog) matchedCount += 1;
			if (resolved.unpriced) unpricedItemIds.push(item.id);
		} else {
			excludedItems.push(item);
		}
	}

	const totalKopecks = sumKopecks(selectedKopecksList);
	const totalRub = kopecksToRubles(totalKopecks);

	const fullTotalKopecks =
		isDemo && !hasCatalog ? (bundle.totalPriceKopecks as Kopecks) : sumKopecks(fullKopecksList);
	const fullTotalRub =
		isDemo && !hasCatalog ? bundle.totalPriceRub : kopecksToRubles(fullTotalKopecks);

	const savingsRub = Math.max(0, fullTotalRub - totalRub);
	const savingsKopecks = Math.max(0, fullTotalKopecks - totalKopecks) as Kopecks;
	const missingCount = unpricedItemIds.length;
	const requiresManualPricing = missingCount > 0;
	const hasCompleteCatalogPrice =
		selectedItems.length > 0 && missingCount === 0 && matchedCount === selectedItems.length;

	return {
		totalRub,
		totalKopecks,
		catalogTotalRub: hasCompleteCatalogPrice || isDemo ? totalRub : null,
		selectedItems,
		excludedItems,
		savingsRub,
		savingsKopecks,
		isFullySelected: excludedItems.length === 0,
		matchedCount,
		missingCount,
		unpricedItemIds,
		requiresManualPricing,
		hasCompleteCatalogPrice,
	};
}
