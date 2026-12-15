/**
 * apps/web/src/components/catalog/pricelistCatalogData.ts
 *
 * Канонический SSOT фасад прейскуранта услуг стоматологической клиники.
 * Декомпозирован строго по Мандату 8b (лимит строк <= 80 строк на фасад).
 * Модули:
 * - ./pricelist/pricelistCatalogTypes.ts — типы, нормализаторы, статистика
 * - ./pricelist/pricelistCatalogPresets.ts — канонические пакеты и золотой пресет РФ
 * - ./pricelist/pricelistCatalogStorage.ts — синхронизация с PG18 и localStorage
 */

import {
	formatKopecksCompactRu,
	formatKopecksToRubles as sharedFormatKopecksToRubles,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";

export * from "./pricelist/pricelistCatalogTypes";
export * from "./pricelist/pricelistCatalogPresets";
export * from "./pricelist/pricelistCatalogStorage";

// =============================================================================
// HELPER ARITHMETIC COMPATIBILITY BRIDGES (SSOT @dental/shared/src/money.ts)
// =============================================================================

export { formatKopecksCompactRu as formatKopecksToRubles };

export function kopecksToRublesExact(kopecks: number): string {
	const formatted = sharedFormatKopecksToRubles(kopecks);
	return formatted.endsWith(".00") ? formatted.slice(0, -3) : formatted;
}

export function parseRublesToKopecks(rublesInput: string | number): number {
	if (typeof rublesInput === "number") {
		return rublesToKopecks(rublesInput);
	}
	if (!rublesInput || typeof rublesInput !== "string") {
		return 0;
	}
	const cleaned = rublesInput
		.replace(/[₽\u00A0\s]|руб\.?/gi, "")
		.replace(",", ".")
		.trim();
	if (!cleaned) return 0;
	const num = Number(cleaned);
	if (!Number.isFinite(num) || Number.isNaN(num)) {
		return 0;
	}
	return rublesToKopecks(num);
}

export function kopecksToRublesNumber(kopecks: number): number {
	return kopecksToRubles(kopecks);
}
