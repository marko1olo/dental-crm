/**
 * @file endoMultiCanalObturationBomSeed.ts
 * Закрытие перфорации стенки корневого канала зуба (код 804н A16.07.008.003).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const ENDO_MULTI_CANAL_OBTURATING_BOM_SEED: DefaultBomProcedureSeed = {
	serviceCode: "A16.07.008.003",
	serviceTitle: "Закрытие перфорации стенки корневого канала зуба",
	serviceCategory: "therapy",
	specialty: "therapist",
	basePriceKopecks: 450000,
	durationMinutes: 45,
	materials: [
		{
			name: "Биокерамический цемент на основе силиката кальция для закрытия перфорации",
			category: "endo",
			unit: "порц.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 145000,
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
