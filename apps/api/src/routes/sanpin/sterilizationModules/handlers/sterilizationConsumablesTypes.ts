/**
 * apps/api/src/routes/sanpin/sterilizationModules/handlers/sterilizationConsumablesTypes.ts
 *
 * Типы и контракты автоматического списания расходных материалов цикла автоклавирования.
 * Мандат 8b: строго <= 120 строк.
 */

import type { FastifyBaseLogger } from "fastify";

export interface SterilizationDeductionParams {
	readonly organizationId: string;
	readonly userId?: string | null;
	readonly count?: number;
	readonly packagingType?: string | null;
	readonly indicatorType?: string | null;
	readonly cycleNumber?: number;
	readonly barcode?: string | null;
	readonly logger?: FastifyBaseLogger | undefined;
	readonly log?: FastifyBaseLogger | undefined;
}

export interface SterilizationDeductionResult {
	readonly success: boolean;
	readonly deductedItems: Array<{
		readonly itemName: string;
		readonly quantityDeducted: number;
		readonly isOverdraft: boolean;
		readonly remainingStock: number;
	}>;
}

export interface SterilizationDeductionItem {
	readonly name: string;
	readonly qty: number;
	readonly category: string;
	readonly unit: string;
}

function resolveDisposablePouchName(packagingType?: string | null): string | null {
	if (typeof packagingType !== "string") return null;
	const pt = packagingType.trim().toLowerCase();
	if (!pt) return null;
	if (
		pt === "metal_cassette" ||
		pt === "other" ||
		pt === "unpacked" ||
		pt.startsWith("bix") ||
		pt.includes("casset") ||
		pt.includes("kasset") ||
		pt.includes("crepe") ||
		pt.includes("unwrapped")
	) {
		return null;
	}
	if (
		pt === "kraft_heat_sealed" ||
		pt === "kraft_pouch" ||
		pt === "kraft_bag" ||
		pt === "laminated_heat_sealed" ||
		pt === "kraft_bag_combined" ||
		pt.includes("heat") ||
		pt.includes("laminat") ||
		pt.includes("kombin")
	) {
		return "Пакеты комбинированные термосвариваемые (стерилизация)";
	}
	if (
		pt === "kraft_self_adhesive" ||
		pt === "kraft_self_seal" ||
		pt.includes("adhesive")
	) {
		return "Пакеты самоклеящиеся (стерилизация)";
	}
	return null;
}

function resolveIndicatorItemName(indicatorType?: string | null): string | null {
	if (typeof indicatorType !== "string") return null;
	const ind = indicatorType.trim().toLowerCase();
	if (!ind) return null;
	if (ind.includes("6")) return "Индикаторы стерилизации 6 класса";
	if (ind.includes("5")) return "Индикаторы стерилизации 5 класса";
	if (ind.includes("4")) return "Индикаторы стерилизации 4 класса";
	if (ind.includes("bio")) return "Биологические индикаторы стерилизации";
	if (ind.includes("bowie")) return "Индикаторы теста Бови-Дика";
	if (ind.includes("helix")) return "Индикаторы теста Хеликс";
	return "Химические индикаторы стерилизации";
}

export function resolveConsumablesToDeduct(
	count: number,
	packagingType?: string | null,
	indicatorType?: string | null,
): SterilizationDeductionItem[] {
	const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
	const items: SterilizationDeductionItem[] = [];
	const targetPouchName = resolveDisposablePouchName(packagingType);
	if (targetPouchName && safeCount > 0) {
		items.push({ name: targetPouchName, qty: safeCount, category: "consumable", unit: "шт" });
	}
	const targetIndicatorName = resolveIndicatorItemName(indicatorType);
	if (targetIndicatorName) {
		// Строго 1 индикатор на загрузку камеры (только если тип индикатора передан явно).
		items.push({ name: targetIndicatorName, qty: 1, category: "consumable", unit: "шт" });
	}
	return items;
}

export function resolveSterilizationConsumableItems(
	count: number,
	targetPouchName = "Стерильные пакеты (стерилизация)",
	targetIndicatorName?: string | null,
): SterilizationDeductionItem[] {
	const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
	const items: SterilizationDeductionItem[] = [];
	const pouch = targetPouchName.trim();
	if (pouch && safeCount > 0) {
		items.push({ name: pouch, qty: safeCount, category: "consumable", unit: "шт" });
	}
	if (typeof targetIndicatorName === "string" && targetIndicatorName.trim().length > 0) {
		items.push({
			name: targetIndicatorName.trim(),
			qty: 1,
			category: "consumable",
			unit: "шт",
		});
	}
	return items;
}
