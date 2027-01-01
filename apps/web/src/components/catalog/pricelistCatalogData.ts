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
	CURRENCY_SPECS,
	formatKopecksToRubles as sharedFormatKopecksToRubles,
	kopecksToRubles,
	parseMajorInputToMinorUnits,
	rublesToKopecks,
	type WorldCurrencyCode,
} from "@dental/shared";
import { activeStaffUiLocaleState } from "../../i18n/activeLocaleState";
import { clientLogger } from "../../services/logging/clientLogger";

export * from "./pricelist/pricelistCatalogTypes";
export * from "./pricelist/pricelistCatalogPresets";
export * from "./pricelist/pricelistCatalogStorage";

// =============================================================================
// HELPER ARITHMETIC COMPATIBILITY BRIDGES (SSOT @dental/shared/src/money.ts)
// =============================================================================

export { formatCompactMinorDisplayMoney as formatKopecksToRubles } from "../../i18n/formatDisplayMoney";

export function kopecksToRublesExact(kopecks: number): string {
	const formatted = sharedFormatKopecksToRubles(kopecks);
	return formatted.endsWith(".00") ? formatted.slice(0, -3) : formatted;
}

const CURRENCY_TOKENS_TO_STRIP = Array.from(
	new Set([
		...Object.values(CURRENCY_SPECS).flatMap((spec) =>
			spec.symbol.length > 1 || spec.symbol !== "с" ? [spec.symbol, spec.code] : [spec.code],
		),
		"руб.",
		"руб",
		"￥",
	]),
).sort((a, b) => b.length - a.length);

function stripCurrencyTokens(input: string): string {
	let cleaned = input;
	for (const token of CURRENCY_TOKENS_TO_STRIP) {
		if (token.length === 1) {
			cleaned = cleaned.split(token).join("");
		} else {
			cleaned = cleaned.replace(
				new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"),
				"",
			);
		}
	}
	return cleaned.trim();
}

export function parseRublesToKopecks(
	rublesInput: string | number,
	currencyCode?: WorldCurrencyCode,
): number {
	const resolvedCurrency: WorldCurrencyCode =
		currencyCode ?? activeStaffUiLocaleState.currencyCode ?? "RUB";
	if (typeof rublesInput === "number") {
		if (!Number.isFinite(rublesInput)) return 0;
		return resolvedCurrency === "RUB"
			? rublesToKopecks(rublesInput)
			: Number(parseMajorInputToMinorUnits(String(rublesInput), resolvedCurrency));
	}
	if (!rublesInput || typeof rublesInput !== "string") {
		return 0;
	}
	const cleaned = stripCurrencyTokens(rublesInput);
	if (!cleaned) return 0;
	try {
		const minor = parseMajorInputToMinorUnits(cleaned, resolvedCurrency);
		if (minor > BigInt(Number.MAX_SAFE_INTEGER) || minor < BigInt(Number.MIN_SAFE_INTEGER)) {
			return 0;
		}
		return Number(minor);
	} catch (err) {
		clientLogger.warn(
			"[pricelistCatalogData] Не удалось разобрать сумму из строки прейскуранта",
			err,
			{ cleaned, resolvedCurrency },
		);
		return 0;
	}
}

export function kopecksToRublesNumber(kopecks: number): number {
	return kopecksToRubles(kopecks);
}
