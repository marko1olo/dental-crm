/**
 * apps/web/src/components/sanpin/waste/wasteWeightCalculators.ts
 *
 * Упрощенный расчет массы медицинских отходов партии/смены (СанПиН 2.1.3684-21).
 * Мандат 8b: строго 30-40 строк. Отказ от микро-симуляции граммов тары.
 */

import { clientLogger } from "../../../services/logging/clientLogger.js";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing.js";
import { getMedicalWastePackaging, type MedicalWastePackagingTypeId } from "./medicalWastePresets.js";

function parseStrictNonNegativeWeight(raw: unknown, fieldName: string): number {
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null) {
		clientLogger.warn("[wasteWeightCalculators] Invalid weight input", {
			fieldName,
			rawValue: raw,
		});
		throw new RangeError(`Некорректное значение массы (${fieldName}): ${String(raw)}`);
	}
	return Math.max(0, parsed);
}

export function calculateWasteNetWeight(grossKg: number, tareKg = 0): number {
	const g = parseStrictNonNegativeWeight(grossKg, "grossKg");
	const t = parseStrictNonNegativeWeight(tareKg, "tareKg");
	const net = Math.max(0, g - t);
	return Number(net.toFixed(2));
}

export function calculateWasteWeights(
	grossKg: number,
	packagingType: MedicalWastePackagingTypeId,
	customTareKg?: number | undefined,
): { grossKg: number; tareKg: number; netKg: number } {
	const packaging = getMedicalWastePackaging(packagingType);
	const tareKg =
		customTareKg !== undefined
			? parseStrictNonNegativeWeight(customTareKg, "customTareKg")
			: packaging.defaultTareWeightKg;

	const g = Number(parseStrictNonNegativeWeight(grossKg, "grossKg").toFixed(2));
	const t = Number(tareKg.toFixed(2));
	const netKg = calculateWasteNetWeight(g, t);

	return { grossKg: g, tareKg: t, netKg };
}

export function calculateWasteWeightsFromGrams(
	grossGrams: number,
	packagingType: MedicalWastePackagingTypeId,
	customTareGrams?: number | undefined,
): {
	grossGrams: number;
	tareGrams: number;
	netGrams: number;
	grossKg: number;
	tareKg: number;
	netKg: number;
} {
	const packaging = getMedicalWastePackaging(packagingType);
	const defaultTareGrams = Math.round(packaging.defaultTareWeightKg * 1000);
	const tareG =
		customTareGrams !== undefined
			? Math.round(parseStrictNonNegativeWeight(customTareGrams, "customTareGrams"))
			: defaultTareGrams;

	const grossG = Math.round(parseStrictNonNegativeWeight(grossGrams, "grossGrams"));
	const netG = Math.max(0, grossG - tareG);

	return {
		grossGrams: grossG,
		tareGrams: tareG,
		netGrams: netG,
		grossKg: Number((grossG / 1000).toFixed(2)),
		tareKg: Number((tareG / 1000).toFixed(2)),
		netKg: Number((netG / 1000).toFixed(2)),
	};
}
