/**
 * @file endoFourCanalObturationBomSeed.ts
 * Техкарта расходных материалов для пломбирования корневых каналов (4 канала).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const ENDO_FOUR_CANAL_OBTURATING_BOM_SEED: DefaultBomProcedureSeed = {
	serviceCode: "A16.07.008.004",
	serviceTitle: "Пломбирование корневых каналов четырехканального зуба (4 канала)",
	serviceCategory: "therapy",
	specialty: "therapist",
	basePriceKopecks: 1150000,
	durationMinutes: 55,
	materials: [
		{
			name: "Эпоксидный полимерный силер для постоянной обтурации",
			category: "endo",
			unit: "г",
			quantityToDeduct: 0.4,
			defaultUnitCostKopecks: 480000,
			defaultStockQty: 20,
			criticalThreshold: 2,
		},
		{
			name: "Гуттаперчевые конусные штифты 0.04/0.06 калиброванные",
			category: "endo",
			unit: "шт.",
			quantityToDeduct: 4,
			defaultUnitCostKopecks: 6000,
			defaultStockQty: 300,
			criticalThreshold: 30,
		},
		{
			name: "Штифты бумажные абсорбирующие стерильные (пины)",
			category: "endo",
			unit: "шт.",
			quantityToDeduct: 12,
			defaultUnitCostKopecks: 1500,
			defaultStockQty: 400,
			criticalThreshold: 50,
		},
		{
			name: "Перчатки нитриловые неопудренные (пара)",
			category: "ppe",
			unit: "пары",
			quantityToDeduct: 2,
			defaultUnitCostKopecks: 3500,
			defaultStockQty: 500,
			criticalThreshold: 50,
		},
	],
};
