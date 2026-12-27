/**
 * @file endoMultiCanalObturationBomSeed.ts
 * Пломбирование корневых каналов трехканального зуба (3 канала) (Мандат 8b).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const ENDO_MULTI_CANAL_OBTURATING_BOM_SEED: DefaultBomProcedureSeed = {
	serviceCode: "A16.07.008.003",
	serviceTitle: "Закрытие перфорации стенки корневого канала зуба",
	serviceCategory: "therapy",
	specialty: "therapist",
	basePriceKopecks: 950000,
	durationMinutes: 45,
	materials: [
		{
			name: "Эпоксидный полимерный силер для постоянной обтурации",
			category: "endo",
			unit: "г",
			quantityToDeduct: 0.3,
			defaultUnitCostKopecks: 480000,
			defaultStockQty: 20,
			criticalThreshold: 2,
		},
		{
			name: "Гуттаперчевые конусные штифты 0.04/0.06 калиброванные",
			category: "endo",
			unit: "шт.",
			quantityToDeduct: 3,
			defaultUnitCostKopecks: 6000,
			defaultStockQty: 300,
			criticalThreshold: 30,
		},
		{
			name: "Штифты бумажные абсорбирующие стерильные (пины)",
			category: "endo",
			unit: "шт.",
			quantityToDeduct: 9,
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
