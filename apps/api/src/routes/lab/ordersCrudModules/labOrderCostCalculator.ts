import { rublesToKopecks, kopecksToRubles, percentageOfKopecks, toExactKopecks, type Kopecks } from "@dental/shared";
import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { TenantDb } from "../../../db/rls.js";
import { labItems, serviceCatalogItems } from "../../../db/schema.js";
import { calculateBusinessDaysDueDate, CANONICAL_DENTAL_LAB_PRESETS } from "../types.js";
import type {
	LabCostSource,
	LabOrderCostBreakdown,
	LabOrderTurnaroundResult,
	LabOrderFittingSchedule,
} from "./labOrderCostCalculatorTypes.js";

export type {
	LabCostSource,
	LabOrderCostBreakdown,
	LabOrderTurnaroundResult,
	LabOrderFittingSchedule,
};

/**
 * Standard business turnaround days map by construction/material type (safe canonical fallback).
 */
const MATERIAL_TURNAROUND_DAYS_MAP: Record<string, { standardDays: number; urgentDays: number; baseCostRub: number; baseCostKopecks: number }> = {
	crown_zirconia: { standardDays: 5, urgentDays: 3, baseCostRub: 7500, baseCostKopecks: 750000 },
	crown_emax: { standardDays: 5, urgentDays: 3, baseCostRub: 8500, baseCostKopecks: 850000 },
	metal_ceramic: { standardDays: 6, urgentDays: 4, baseCostRub: 3800, baseCostKopecks: 380000 },
	clasp_denture: { standardDays: 8, urgentDays: 5, baseCostRub: 13000, baseCostKopecks: 1300000 },
	aligners: { standardDays: 4, urgentDays: 2, baseCostRub: 5500, baseCostKopecks: 550000 },
	implant_abutment: { standardDays: 4, urgentDays: 2, baseCostRub: 6000, baseCostKopecks: 600000 },
	pmma_cad: { standardDays: 2, urgentDays: 1, baseCostRub: 2500, baseCostKopecks: 250000 },
};

/**
 * Запрос актуальной стоимости ЗТЛ из базы данных (каталог услуг и последний заказ в lab_items).
 * При отсутствии данных в БД явно помечает результат costSource: "fallback_reference" | "unknown" и isEstimated: true,
 * не выдавая справочные оценки за фактическую цену договора с лабораторией.
 */
export async function fetchLabPriceFromDb(
	tx: TenantDb,
	orgId: string,
	materialOrConstruction: string,
	laboratoryId?: string | null,
	logger?: FastifyBaseLogger,
): Promise<{
	costRub: number;
	priceRub: number;
	costSource: Exclude<LabCostSource, "explicit_cost">;
	isEstimated: boolean;
}> {
	const normalizedKey = materialOrConstruction.toLowerCase().replace(/[-\s]/g, "_");
	const escapedPattern = materialOrConstruction.replace(/[\\%_]/g, "\\$&");
	const likePattern = `%${escapedPattern}%`;

	// 1. Поиск в каталоге услуг клиники (serviceCatalogItems) с детерминированным приоритетом точного совпадения
	try {
		const foundServices = await tx
			.select({
				id: serviceCatalogItems.id,
				title: serviceCatalogItems.title,
				basePriceKopecks: serviceCatalogItems.basePriceKopecks,
				materialsCostKopecks: serviceCatalogItems.materialsCostKopecks,
				labCostKopecks: serviceCatalogItems.labCostKopecks,
			})
			.from(serviceCatalogItems)
			.where(
				and(
					eq(serviceCatalogItems.organizationId, orgId),
					eq(serviceCatalogItems.isActive, true),
					or(
						eq(serviceCatalogItems.category, "prosthetics"),
						ilike(serviceCatalogItems.title, likePattern),
					),
				),
			)
			.orderBy(
				sql`case when lower(${serviceCatalogItems.title}) = lower(${materialOrConstruction}) then 0 when ${serviceCatalogItems.title} ilike ${likePattern} then 1 else 2 end`,
				sql`case when ${serviceCatalogItems.labCostKopecks} > 0 then 0 else 1 end`,
				asc(serviceCatalogItems.code),
				asc(serviceCatalogItems.id),
			)
			.limit(5);

		for (const matched of foundServices) {
			const basePriceKopecks = Number(matched.basePriceKopecks ?? 0);
			const labCostKopecks = Number(matched.labCostKopecks ?? 0);
			const materialsCostKopecks = Number(matched.materialsCostKopecks ?? 0);

			const basePrice = kopecksToRubles(basePriceKopecks);
			const labCost = kopecksToRubles(labCostKopecks);
			const materialsCost = kopecksToRubles(materialsCostKopecks);
			const resolvedCost =
				labCost > 0
					? labCost
					: materialsCost > 0
						? materialsCost
						: 0;

			if (resolvedCost > 0 && basePrice > 0) {
				return {
					costRub: resolvedCost,
					priceRub: basePrice,
					costSource: "service_catalog",
					isEstimated: false,
				};
			}
		}
	} catch (err: unknown) {
		logger?.warn(
			{ err, orgId, materialOrConstruction, laboratoryId },
			"[labOrderCostCalculator] Failed to query serviceCatalogItems, falling back to lab_items",
		);
	}

	// 2. Поиск самого свежего исторического заказа в lab_items по типу материала (целочисленные копейки, Мандат 8bm)
	try {
		const [historicalItem] = await tx
			.select({
				priceKopecks: labItems.priceKopecks,
				material: labItems.material,
			})
			.from(labItems)
			.where(
				and(
					eq(labItems.organizationId, orgId),
					or(
						eq(labItems.material, normalizedKey),
						ilike(labItems.material, likePattern),
					),
				),
			)
			.orderBy(desc(labItems.createdAt), desc(labItems.id))
			.limit(1);

		if (historicalItem) {
			const itemKopecks = Number(historicalItem.priceKopecks ?? 0);
			if (itemKopecks > 0) {
				const resolvedRub = kopecksToRubles(itemKopecks);
				return {
					costRub: resolvedRub,
					priceRub: resolvedRub,
					costSource: "historical_lab_item",
					isEstimated: true,
				};
			}
		}
	} catch (err: unknown) {
		logger?.warn(
			{ err, orgId, materialOrConstruction, laboratoryId },
			"[labOrderCostCalculator] Failed to query lab_items, falling back to presets",
		);
	}

	// 3. Справочная оценка по пресетам (явно помечается fallback_reference / isEstimated: true)
	const matchedPreset = CANONICAL_DENTAL_LAB_PRESETS.find(
		(p) =>
			p.constructionType === normalizedKey ||
			p.id.includes(normalizedKey) ||
			materialOrConstruction.toLowerCase().includes(p.shortTitle.toLowerCase()),
	);

	const defaultCostPerUnit = matchedPreset
		? matchedPreset.suggestedCostRub
		: (MATERIAL_TURNAROUND_DAYS_MAP[normalizedKey]?.baseCostRub ?? 0);

	const defaultPricePerUnit = matchedPreset
		? matchedPreset.suggestedPriceRub
		: defaultCostPerUnit;

	if (defaultCostPerUnit > 0 || defaultPricePerUnit > 0) {
		return {
			costRub: defaultCostPerUnit,
			priceRub: defaultPricePerUnit,
			costSource: "fallback_reference",
			isEstimated: true,
		};
	}

	return {
		costRub: 0,
		priceRub: 0,
		costSource: "unknown",
		isEstimated: true,
	};
}

/**
 * Calculates turnaround deadline in business days with optional urgent surcharge speed.
 */
export function calculateLabOrderTurnaround(
	constructionType: string,
	isUrgent = false,
	startDate: Date = new Date(),
): LabOrderTurnaroundResult {
	const normalizedKey = constructionType.toLowerCase().replace(/[-\s]/g, "_");
	const config = MATERIAL_TURNAROUND_DAYS_MAP[normalizedKey] ?? {
		standardDays: 5,
		urgentDays: 3,
		baseCostRub: 0,
	};

	const turnaroundDays = isUrgent ? config.urgentDays : config.standardDays;
	const dueDate = calculateBusinessDaysDueDate(startDate, turnaroundDays);

	return {
		turnaroundBusinessDays: turnaroundDays,
		dueDate,
		isUrgent,
	};
}

/**
 * Calculates laboratory cost, clinic markup, and gross margin for an order in exact integer kopecks (Mandate 8bm).
 * Differentiates bridge abutments and pontics to eliminate flat multiplication.
 */
export function calculateLabOrderCostAndMarkup(params: {
	materialOrConstruction: string;
	priceRub?: number | null;
	priceKopecks?: number | null;
	unitsCount?: number;
	customCostPerUnit?: number | null;
	customCostPerUnitKopecks?: number | null;
	abutmentsCount?: number | null;
	ponticsCount?: number | null;
	abutmentPriceKopecks?: number | null;
	ponticPriceKopecks?: number | null;
	abutmentCostKopecks?: number | null;
	ponticCostKopecks?: number | null;
	costSource?: LabCostSource | undefined;
	isEstimated?: boolean | undefined;
}): LabOrderCostBreakdown {
	const units = Math.max(1, params.unitsCount ?? 1);
	const normalizedKey = params.materialOrConstruction.toLowerCase().replace(/[-\s]/g, "_");

	// Try matching preset first
	const matchedPreset = CANONICAL_DENTAL_LAB_PRESETS.find(
		(p) =>
			p.constructionType === normalizedKey ||
			p.id.includes(normalizedKey) ||
			params.materialOrConstruction.toLowerCase().includes(p.shortTitle.toLowerCase()),
	);

	const hasExplicitUnitCost =
		(params.customCostPerUnitKopecks != null && params.customCostPerUnitKopecks >= 0) ||
		(params.customCostPerUnit != null && params.customCostPerUnit >= 0) ||
		(params.abutmentCostKopecks != null && params.abutmentCostKopecks >= 0);

	const fallbackCostPerUnitKopecks = matchedPreset
		? rublesToKopecks(matchedPreset.suggestedCostRub)
		: (MATERIAL_TURNAROUND_DAYS_MAP[normalizedKey]?.baseCostKopecks ?? 0);

	const defaultCostPerUnitKopecks = params.customCostPerUnitKopecks != null && params.customCostPerUnitKopecks >= 0
		? Math.round(Number(params.customCostPerUnitKopecks))
		: params.customCostPerUnit != null && params.customCostPerUnit >= 0
			? rublesToKopecks(params.customCostPerUnit)
			: fallbackCostPerUnitKopecks;

	const costSource: LabCostSource = params.costSource
		?? (hasExplicitUnitCost
			? "explicit_cost"
			: fallbackCostPerUnitKopecks > 0
				? "fallback_reference"
				: "unknown");
	const isEstimated = params.isEstimated
		?? (costSource === "fallback_reference" || costSource === "historical_lab_item" || costSource === "unknown");

	const defaultPricePerUnitKopecks = matchedPreset
		? rublesToKopecks(matchedPreset.suggestedPriceRub)
		: defaultCostPerUnitKopecks;

	// Дифференциация опорных коронок (abutments) и фасеток/понтиков (pontics) для мостовидных протезов (Мандат 8bm)
	const isBridge = normalizedKey.includes("bridge");
	const hasBridgeCounts = (params.abutmentsCount != null && params.abutmentsCount > 0) || (isBridge && units >= 3);
	const abutments = params.abutmentsCount != null && params.abutmentsCount >= 0
		? params.abutmentsCount
		: hasBridgeCounts ? 2 : units;
	const pontics = params.ponticsCount != null && params.ponticsCount >= 0
		? params.ponticsCount
		: hasBridgeCounts ? Math.max(0, units - abutments) : 0;

	// Понтик по умолчанию 70% стоимости опорной коронки (целочисленные копейки, Мандат 8bm)
	const abutmentPriceKop = params.abutmentPriceKopecks != null && params.abutmentPriceKopecks >= 0
		? Math.round(params.abutmentPriceKopecks)
		: defaultPricePerUnitKopecks;
	const ponticPriceKop = params.ponticPriceKopecks != null && params.ponticPriceKopecks >= 0
		? Math.round(params.ponticPriceKopecks)
		: percentageOfKopecks(abutmentPriceKop, 7000);

	const abutmentCostKop = params.abutmentCostKopecks != null && params.abutmentCostKopecks >= 0
		? Math.round(params.abutmentCostKopecks)
		: defaultCostPerUnitKopecks;
	const ponticCostKop = params.ponticCostKopecks != null && params.ponticCostKopecks >= 0
		? Math.round(params.ponticCostKopecks)
		: percentageOfKopecks(abutmentCostKop, 7000);

	let estimatedCostKopecks: Kopecks;
	let suggestedPriceKopecks: Kopecks;

	if (hasBridgeCounts && pontics > 0) {
		estimatedCostKopecks = toExactKopecks((abutmentCostKop * abutments) + (ponticCostKop * pontics));
		suggestedPriceKopecks = params.priceKopecks != null && params.priceKopecks >= 0
			? toExactKopecks(Math.round(Number(params.priceKopecks)))
			: params.priceRub != null && params.priceRub >= 0
				? rublesToKopecks(params.priceRub)
				: toExactKopecks((abutmentPriceKop * abutments) + (ponticPriceKop * pontics));
	} else {
		estimatedCostKopecks = toExactKopecks(defaultCostPerUnitKopecks * units);
		suggestedPriceKopecks = params.priceKopecks != null && params.priceKopecks >= 0
			? toExactKopecks(Math.round(Number(params.priceKopecks)))
			: params.priceRub != null && params.priceRub >= 0
				? rublesToKopecks(params.priceRub)
				: toExactKopecks(defaultPricePerUnitKopecks * units);
	}

	const grossMarginKopecks = toExactKopecks(Math.max(0, suggestedPriceKopecks - estimatedCostKopecks));
	const grossMarginPercent = suggestedPriceKopecks > 0
		? Math.round((grossMarginKopecks / suggestedPriceKopecks) * 100)
		: 0;

	return {
		suggestedPriceRub: kopecksToRubles(suggestedPriceKopecks),
		estimatedCostRub: kopecksToRubles(estimatedCostKopecks),
		grossMarginRub: kopecksToRubles(grossMarginKopecks),
		grossMarginPercent,
		unitsCount: units,
		costSource,
		isEstimated,
		suggestedPriceKopecks,
		estimatedCostKopecks,
		grossMarginKopecks,
		abutmentsCount: abutments,
		ponticsCount: pontics,
		abutmentsCostKopecks: toExactKopecks(abutmentCostKop * abutments),
		ponticsCostKopecks: toExactKopecks(ponticCostKop * pontics),
		abutmentsPriceKopecks: toExactKopecks(abutmentPriceKop * abutments),
		ponticsPriceKopecks: toExactKopecks(ponticPriceKop * pontics),
	};
}

/**
 * Асинхронный расчет стоимости и наценки с обращением к реальным ценам в БД
 */
export async function calculateLabOrderCostAndMarkupAsync(
	tx: TenantDb,
	orgId: string,
	params: {
		materialOrConstruction: string;
		priceRub?: number | null;
		unitsCount?: number;
		laboratoryId?: string | null;
	},
): Promise<LabOrderCostBreakdown> {
	const resolvedPrices = await fetchLabPriceFromDb(
		tx,
		orgId,
		params.materialOrConstruction,
		params.laboratoryId,
	);

	const resolvedOptions: {
		materialOrConstruction: string;
		priceRub?: number | null;
		unitsCount?: number;
		customCostPerUnit?: number | null;
		costSource: LabCostSource;
		isEstimated: boolean;
	} = {
		materialOrConstruction: params.materialOrConstruction,
		priceRub: params.priceRub ?? resolvedPrices.priceRub,
		costSource: resolvedPrices.costSource,
		isEstimated: resolvedPrices.isEstimated,
	};
	if (resolvedPrices.costSource !== "unknown") {
		resolvedOptions.customCostPerUnit = resolvedPrices.costRub;
	}
	if (params.unitsCount !== undefined) {
		resolvedOptions.unitsCount = params.unitsCount;
	}

	return calculateLabOrderCostAndMarkup(resolvedOptions);
}

/**
 * Estimates CAD/CAM schedule pipeline: production end -> clinic delivery -> chairside fitting appointment.
 */
export function estimateDeliveryAndFittingSchedule(
	sentDate: Date = new Date(),
	turnaroundDays = 5,
): LabOrderFittingSchedule {
	const productionDueDate = calculateBusinessDaysDueDate(sentDate, turnaroundDays);
	// Delivery to clinic: +1 business day after production
	const clinicDeliveryDate = calculateBusinessDaysDueDate(productionDueDate, 1);
	// Fitting appointment: +1 business day after delivery
	const suggestedFittingDate = calculateBusinessDaysDueDate(clinicDeliveryDate, 1);

	return {
		productionDueDate,
		clinicDeliveryDate,
		suggestedFittingDate,
	};
}
