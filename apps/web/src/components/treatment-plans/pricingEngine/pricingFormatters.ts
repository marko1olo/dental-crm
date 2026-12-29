import {
	type Kopecks,
	formatKopecksWholeRubRu,
	parseKopecks,
	parseStrictFiniteNumber,
	rublesToKopecks,
	toExactKopecks,
} from "@dental/shared";
import { clientLogger } from "../../../services/logging/clientLogger.js";

/**
 * Разбор денежного значения без исключения посреди отрисовки.
 * @param allowEmptyAsZero - если true, null/undefined/"" дает 0 (для смет),
 *                            если false, дает null (для одонтограммы, где отсутствие цены = unknown).
 */
export function safeKopecks(
	value: number | string | null | undefined,
	options: { allowEmptyAsZero?: boolean } = { allowEmptyAsZero: true },
): Kopecks | null {
	if (value === null || value === undefined || value === "") {
		return options.allowEmptyAsZero ? toExactKopecks(0) : null;
	}
	if (typeof value === "number" && !Number.isFinite(value)) return null;
	try {
		return parseKopecks(value);
	} catch (err) {
		clientLogger.warn("[pricingFormatters] Invalid kopecks input", err);
		return null;
	}
}

export const parseSafeKopecks = safeKopecks;

/**
 * Форматирование суммы в рублях на понятном русском языке.
 * Запрет на сырые «NULL», «NaN ₽», «404 Not Found» или машинный мусор в UI.
 */
const MAX_SAFE_RUB_ABS = 90_071_992_547_409;

export function formatPlanPriceRub(
	amountRub: number | string | null | undefined,
	fallbackText = "Цена не указана",
): string {
	if (amountRub === null || amountRub === undefined || amountRub === "") {
		return fallbackText;
	}
	const parsed = parseStrictFiniteNumber(amountRub);
	if (parsed === null || Math.abs(parsed) > MAX_SAFE_RUB_ABS) {
		return fallbackText;
	}
	return formatKopecksWholeRubRu(rublesToKopecks(parsed)).replace(/[\u00A0\u202F]/g, " ");
}

/**
 * Форматирует сумму в рублях для отображения пациенту у кресла.
 */
export function formatChairsidePrice(amountRub: number | undefined | null): string {
	const safe =
		typeof amountRub === "number" &&
		Number.isFinite(amountRub) &&
		Math.abs(amountRub) <= MAX_SAFE_RUB_ABS
			? amountRub
			: 0;
	return formatKopecksWholeRubRu(rublesToKopecks(safe));
}

/**
 * Форматирует сумму в копейках в рублевую строку (SSOT @dental/shared).
 */
export { formatKopecksWholeRubRu as formatKopecksToRubString } from "@dental/shared";
