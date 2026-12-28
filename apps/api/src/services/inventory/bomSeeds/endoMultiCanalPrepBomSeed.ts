/**
 * @file endoMultiCanalPrepBomSeed.ts
 * Временное пломбирование лекарственным препаратом корневого канала (Ca(OH)2, код 804н A16.07.030.003).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const ENDO_MULTI_CANAL_PREP_BOM_SEED: DefaultBomProcedureSeed = {
	serviceCode: "A16.07.030.003",
	serviceTitle: "Временное пломбирование лекарственным препаратом корневого канала",
	serviceCategory: "therapy",
	specialty: "therapist",
	basePriceKopecks: 200000,
	durationMinutes: 25,
	materials: [
		{
			name: "Лечебная паста гидроксида кальция с рентгеноконтрастным наполнителем",
			category: "endo",
			unit: "мл",
			quantityToDeduct: 0.5,
			defaultUnitCostKopecks: 76000,
			defaultStockQty: 20,
			criticalThreshold: null,
		},
		{
			name: "Временный пломбировочный материал безэвгенольный (дентин-паста)",
			category: "therapy",
			unit: "г",
			quantityToDeduct: 0.3,
			defaultUnitCostKopecks: 26000,
			defaultStockQty: 30,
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
