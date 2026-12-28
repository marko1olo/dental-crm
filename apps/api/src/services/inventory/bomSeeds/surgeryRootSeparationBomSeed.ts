/**
 * @file surgeryRootSeparationBomSeed.ts
 * Техкарта расходных материалов для сложного удаления с разъединением корней (Мандат 8b).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const SURGERY_ROOT_SEPARATION_BOM_SEED: DefaultBomProcedureSeed = {
	serviceCode: "A16.07.001.003",
	serviceTitle: "Удаление зуба сложное с разъединением корней",
	serviceCategory: "surgery",
	specialty: "surgeon",
	basePriceKopecks: 600000,
	durationMinutes: 40,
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
			name: "Игла карпульная 30G евростандарт 25 мм",
			category: "anesthesia",
			unit: "шт.",
			quantityToDeduct: 2,
			defaultUnitCostKopecks: 2800,
			defaultStockQty: 200,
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
			name: "Гемостатическая коллагеновая губка рассасывающаяся",
			category: "surgery",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 31000,
			defaultStockQty: 50,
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
