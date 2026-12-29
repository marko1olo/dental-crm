import {
	type CatalogServiceLookupItem,
	matchCatalogService,
} from "../treatmentPlanPricingEngine";
import type { ClinicalBundleId } from "../treatmentPlanBundlesPresets";
import type { TreatmentPlanItem } from "../types";
import { calculateBundlePrice } from "./bundlePriceCalculator";
import { getClinicalBundleById } from "./bundleRegistry";

export interface CreateBundlePlanItemsOptions {
	readonly toothNumber?: number | undefined;
	readonly selectedItemIds?: readonly string[] | undefined;
	readonly customPriceMap?: Record<string, number> | undefined;
	readonly catalogPricelist?: readonly CatalogServiceLookupItem[] | undefined;
	readonly isDemoMode?: boolean | undefined;
}

export function createBundlePlanItems(
	bundleId: ClinicalBundleId,
	toothNumberOrOptions?: number | CreateBundlePlanItemsOptions,
): TreatmentPlanItem[] {
	const bundle = getClinicalBundleById(bundleId);
	if (!bundle) {
		throw new Error(`[treatmentPlanBundlesEngine] Неизвестный пакет: ${bundleId}`);
	}

	let toothNumber: number | undefined;
	let selectedItemIds: readonly string[] | undefined;
	let customPriceMap: Record<string, number> | undefined;
	let catalogPricelist: readonly CatalogServiceLookupItem[] | undefined;
	let isDemoMode: boolean | undefined;

	if (typeof toothNumberOrOptions === "number") {
		toothNumber = toothNumberOrOptions;
	} else if (toothNumberOrOptions && typeof toothNumberOrOptions === "object") {
		toothNumber = toothNumberOrOptions.toothNumber;
		selectedItemIds = toothNumberOrOptions.selectedItemIds;
		customPriceMap = toothNumberOrOptions.customPriceMap;
		catalogPricelist = toothNumberOrOptions.catalogPricelist;
		isDemoMode = toothNumberOrOptions.isDemoMode;
	}

	const effectiveTooth = bundle.requiresTooth
		? toothNumber && toothNumber > 0
			? toothNumber
			: bundle.defaultTooth
		: undefined;

	const breakdown = calculateBundlePrice(bundleId, {
		...(selectedItemIds !== undefined ? { selectedItemIds } : {}),
		...(catalogPricelist !== undefined ? { catalogPricelist } : {}),
		...(isDemoMode !== undefined ? { isDemoMode } : {}),
	});
	const now = Date.now();

	return breakdown.selectedItems.map((item, idx) => {
		let finalPriceRub: number;
		let priceId: string;
		let fromCatalog = false;
		let isDraft = false;
		let requiresManualPricing = false;

		const customPrice = customPriceMap?.[item.id];
		if (typeof customPrice === "number" && Number.isFinite(customPrice)) {
			finalPriceRub = Math.max(0, customPrice);
			priceId = `custom-${bundle.id}-${item.id}`;
			fromCatalog = false;
		} else {
			const itemServiceCode = (item.serviceCode || item.code804n || "").trim();
			const keywords = [item.name, ...(itemServiceCode ? [itemServiceCode] : [])];
			const matched = matchCatalogService(
				catalogPricelist,
				item.category,
				keywords,
				item.defaultPriceRub,
				itemServiceCode || undefined,
				{
					...(isDemoMode !== undefined ? { isDemoMode } : {}),
					...(itemServiceCode ? { serviceCode: itemServiceCode } : {}),
				},
			);
			finalPriceRub = matched.priceRub;
			priceId = matched.priceId || `bundle-${bundle.id}-${item.id}`;
			fromCatalog = matched.fromCatalog;
			isDraft = matched.isDraft;
			requiresManualPricing = matched.requiresManualPricing;
		}

		const toothPrefix = effectiveTooth ? `[Зуб ${effectiveTooth}] ` : "";
		const uniqueId = `item-bundle-${bundle.id}-${effectiveTooth ?? "mouth"}-${now}-${idx + 1}`;

		return {
			id: uniqueId,
			priceId,
			toothNumber: effectiveTooth,
			serviceCode: item.serviceCode || item.code804n || "",
			code804n: item.code804n || item.serviceCode || "",
			name: `${toothPrefix}${item.name}`,
			category: item.category,
			priceRub: finalPriceRub,
			unitPriceRub: finalPriceRub,
			discountRub: 0,
			quantity: 1,
			phase: bundle.stageNumber,
			stageKind: bundle.stageKind,
			isAuto: false,
			materials: item.materials,
			clinicalRationale: item.clinicalRationale,
			fromCatalog,
			isDraft,
			requiresManualPricing,
		};
	});
}
