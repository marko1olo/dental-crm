/**
 * DENTE Dental CRM — Statutory Service Catalog & Nomenclature
 *
 * Service Gross Profit, Margin & Markup Calculator
 */

import type {
	PriceTierKind,
	ServicePricelistItem,
} from "../servicePricelistPresets";
import {
	kopecksAdd,
	kopecksSub,
	kopecksToRubles,
	calculateKopecksSharePercent,
	rublesToKopecks,
} from "@dental/shared";
import { calculateTierPrice } from "./tierPricing";
import type { ProfitabilityLevel, ServiceProfitability } from "./types";

export function calculateServiceProfitability(
	item: ServicePricelistItem,
	tier: PriceTierKind = "standard",
): ServiceProfitability {
	const rawSellingPriceRub = calculateTierPrice(
		item.basePriceRub,
		tier,
		item.tierPrices?.[tier],
	);
	const sellingPriceKopecks = rublesToKopecks(
		Number.isFinite(rawSellingPriceRub) ? Math.max(0, rawSellingPriceRub) : 0,
	);
	const rawMaterialCostRub = item.materialCostRub ?? 0;
	const materialCostKopecks = rublesToKopecks(
		Number.isFinite(rawMaterialCostRub) ? Math.max(0, rawMaterialCostRub) : 0,
	);
	const rawLabCostRub = item.labCostRub ?? 0;
	const labCostKopecks = rublesToKopecks(
		Number.isFinite(rawLabCostRub) ? Math.max(0, rawLabCostRub) : 0,
	);
	const totalCostKopecks = kopecksAdd(materialCostKopecks, labCostKopecks);
	const grossProfitKopecks = kopecksSub(sellingPriceKopecks, totalCostKopecks);

	const sellingPriceRub = kopecksToRubles(sellingPriceKopecks);
	const materialCostRub = kopecksToRubles(materialCostKopecks);
	const labCostRub = kopecksToRubles(labCostKopecks);
	const totalCostRub = kopecksToRubles(totalCostKopecks);
	const grossProfitRub = kopecksToRubles(grossProfitKopecks);

	const marginPercent = calculateKopecksSharePercent(
		grossProfitKopecks,
		sellingPriceKopecks,
		1,
	);
	const markupPercent = calculateKopecksSharePercent(
		grossProfitKopecks,
		totalCostKopecks,
		1,
	);

	let level: ProfitabilityLevel = "loss";
	if (grossProfitKopecks <= 0) {
		level = "loss";
	} else if (marginPercent >= 70) {
		level = "high";
	} else if (marginPercent >= 40) {
		level = "medium";
	} else {
		level = "low";
	}

	return {
		sellingPriceRub,
		materialCostRub,
		labCostRub,
		totalCostRub,
		grossProfitRub,
		grossProfitKopecks,
		marginPercent,
		markupPercent,
		level,
	};
}
