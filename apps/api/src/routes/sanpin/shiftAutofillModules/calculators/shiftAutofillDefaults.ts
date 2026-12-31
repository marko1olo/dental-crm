import type { SterilizationBatchItem } from "../shiftAutofillSchemas.js";

export function getShiftSterilizationRecords(
	sterilizationRecords?: SterilizationBatchItem[] | Record<string, unknown>[],
	autoclaveFallback?: Record<string, unknown>[],
): (SterilizationBatchItem | Record<string, unknown>)[] {
	if (Array.isArray(sterilizationRecords) && sterilizationRecords.length > 0) {
		return sterilizationRecords;
	}
	if (Array.isArray(autoclaveFallback) && autoclaveFallback.length > 0) {
		return autoclaveFallback;
	}
	return [
		{
			sterilizerBrandModel: "Паровой автоклав класса B",
			cycleNumber: 1,
			itemsDescription: "Стоматологический инструментарий смены",
		},
		{
			sterilizerBrandModel: "Паровой автоклав класса B",
			cycleNumber: 2,
			itemsDescription: "Хирургические наконечники и турбины",
		},
	];
}
