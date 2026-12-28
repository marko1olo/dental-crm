/**
 * @file endoTwoCanalPrepBomSeed.ts
 * Инструментальная и медикаментозная обработка плохо проходимого корневого канала (1 канал).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const ENDO_TWO_CANAL_PREP_BOM_SEED: DefaultBomProcedureSeed = {
	serviceCode: "A16.07.030.002",
	serviceTitle: "Инструментальная и медикаментозная обработка плохо проходимого корневого канала",
	serviceCategory: "therapy",
	specialty: "therapist",
	basePriceKopecks: 450000,
	durationMinutes: 45,
	materials: [
		{
			name: "Раствор натрия гипохлорита 3% для ирригации",
			category: "endo",
			unit: "мл",
			quantityToDeduct: 15,
			defaultUnitCostKopecks: 800,
			defaultStockQty: 1000,
			criticalThreshold: null,
		},
		{
			name: "Гель ЭДТА 17% для химического расширения каналов",
			category: "endo",
			unit: "мл",
			quantityToDeduct: 0.5,
			defaultUnitCostKopecks: 24000,
			defaultStockQty: 50,
			criticalThreshold: null,
		},
		{
			name: "Эндолубрикант водорастворимый с ЭДТА",
			category: "endo",
			unit: "мл",
			quantityToDeduct: 0.5,
			defaultUnitCostKopecks: 19000,
			defaultStockQty: 40,
			criticalThreshold: null,
		},
		{
			name: "Машинный Ni-Ti ротационный файл",
			category: "endo",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 85000,
			defaultStockQty: 60,
			criticalThreshold: null,
		},
		{
			name: "Штифты бумажные абсорбирующие стерильные (пины)",
			category: "endo",
			unit: "шт.",
			quantityToDeduct: 3,
			defaultUnitCostKopecks: 1500,
			defaultStockQty: 400,
			criticalThreshold: null,
		},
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
