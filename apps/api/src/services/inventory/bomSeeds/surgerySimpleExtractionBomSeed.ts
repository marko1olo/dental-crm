/**
 * @file surgerySimpleExtractionBomSeed.ts
 * Техкарта расходных материалов для простого удаления зуба (Мандат 8b).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const SURGERY_SIMPLE_EXTRACTION_BOM_SEED: DefaultBomProcedureSeed = {
	serviceCode: "A16.07.001.002",
	serviceTitle: "Удаление постоянного зуба (простое)",
	serviceCategory: "surgery",
	specialty: "surgeon",
	basePriceKopecks: 350000,
	durationMinutes: 25,
	materials: [
		{
			name: "Анестетик артикаиновый 4% с эпинефрином 1:100000 1.7 мл",
			category: "anesthesia",
			unit: "карп.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 22000,
			defaultStockQty: 150,
			criticalThreshold: null,
		},
		{
			name: "Антисептический компресс для лунки (паста/губка)",
			category: "surgery",
			unit: "доза",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 28000,
			defaultStockQty: 50,
			criticalThreshold: null,
		},
		{
			name: "Гемостатическая коллагеновая губка рассасывающаяся",
			category: "surgery",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 11000,
			defaultStockQty: 60,
			criticalThreshold: null,
		},
		{
			name: "Марлевые тампоны стерильные для лунки",
			category: "ppe",
			unit: "шт.",
			quantityToDeduct: 2,
			defaultUnitCostKopecks: 1500,
			defaultStockQty: 300,
			criticalThreshold: null,
		},
		{
			name: "Перчатки нитриловые неопудренные (пара)",
			category: "ppe",
			unit: "пары",
			quantityToDeduct: 2,
			defaultUnitCostKopecks: 3500,
			defaultStockQty: 500,
			criticalThreshold: null,
		},
	],
};
