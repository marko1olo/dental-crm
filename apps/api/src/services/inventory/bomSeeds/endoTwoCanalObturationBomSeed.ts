/**
 * @file endoTwoCanalObturationBomSeed.ts
 * Техкарта расходных материалов для пломбирования корневого канала зуба гуттаперчивыми штифтами (1 канал).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const ENDO_TWO_CANAL_OBTURATING_BOM_SEED: DefaultBomProcedureSeed = {
	serviceCode: "A16.07.008.002",
	serviceTitle: "Пломбирование корневого канала зуба гуттаперчивыми штифтами",
	serviceCategory: "therapy",
	specialty: "therapist",
	basePriceKopecks: 400000,
	durationMinutes: 35,
	materials: [
		{
			name: "Эпоксидный полимерный силер для постоянной обтурации",
			category: "endo",
			unit: "г",
			quantityToDeduct: 0.1,
			defaultUnitCostKopecks: 480000,
			defaultStockQty: 20,
			criticalThreshold: null,
		},
		{
			name: "Гуттаперчевые конусные штифты 0.04/0.06 калиброванные",
			category: "endo",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 6000,
			defaultStockQty: 300,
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
