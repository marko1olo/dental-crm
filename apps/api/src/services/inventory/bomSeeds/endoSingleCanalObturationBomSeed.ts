/**
 * @file endoSingleCanalObturationBomSeed.ts
 * Пломбирование корневого канала зуба пастой (1 канал) (Мандат 8b).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const ENDO_SINGLE_CANAL_OBTURATING_BOM_SEED: DefaultBomProcedureSeed = {
	serviceCode: "A16.07.008.001",
	serviceTitle: "Пломбирование корневого канала зуба пастой",
	serviceCategory: "therapy",
	specialty: "therapist",
	basePriceKopecks: 400000,
	durationMinutes: 30,
	materials: [
		{
			name: "Паста эндодонтическая для постоянного пломбирования канала",
			category: "endo",
			unit: "г",
			quantityToDeduct: 0.2,
			defaultUnitCostKopecks: 240000,
			defaultStockQty: 20,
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
