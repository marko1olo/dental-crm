/**
 * @file surgeryRetainedToothBomSeed.ts
 * Техкарта расходных материалов для удаления ретинированного зуба (Мандат 8b).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const SURGERY_RETAINED_TOOTH_BOM_SEED: DefaultBomProcedureSeed = {
	serviceCode: "A16.07.024",
	serviceTitle: "Удаление ретинированного / дистопированного зуба с лоскутом",
	serviceCategory: "surgery",
	specialty: "surgeon",
	basePriceKopecks: 950000,
	durationMinutes: 50,
	materials: [
		{
			name: "Анестетик артикаиновый 4% с эпинефрином 1:100000 1.7 мл",
			category: "anesthesia",
			unit: "карп.",
			quantityToDeduct: 2,
			defaultUnitCostKopecks: 22000,
			defaultStockQty: 150,
			criticalThreshold: null,
		},
		{
			name: "Шовный материал рассасывающийся полиглактин 4-0 с атравматической иглой",
			category: "surgery",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 25000,
			defaultStockQty: 50,
			criticalThreshold: null,
		},
		{
			name: "Гемостатическая желатиновая губка рассасывающаяся",
			category: "surgery",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 16000,
			defaultStockQty: 40,
			criticalThreshold: null,
		},
		{
			name: "Бор хирургический твердосплавный фиссурный",
			category: "surgery",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 42000,
			defaultStockQty: 30,
			criticalThreshold: null,
		},
		{
			name: "Микрохирургическое лезвие №15C стерильное",
			category: "surgery",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 8500,
			defaultStockQty: 100,
			criticalThreshold: null,
		},
	],
};
