/**
 * @file therapyHygieneBomSeed.ts
 * Техкарта расходных материалов для профессиональной гигиены (порошкоструйная чистка и ультразвук).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const THERAPY_HYGIENE_BOM_SEED: DefaultBomProcedureSeed = {
	serviceCode: "A16.07.051",
	serviceTitle: "Профессиональная гигиена полости рта и зубов (ультразвук и порошкоструйная обработка)",
	serviceCategory: "hygiene",
	specialty: "hygienist",
	basePriceKopecks: 550000,
	durationMinutes: 50,
	materials: [
		{
			name: "Порошок глициновый мелкодисперсный для профилактической чистки",
			category: "hygiene",
			unit: "г",
			quantityToDeduct: 25,
			defaultUnitCostKopecks: 1800,
			defaultStockQty: 500,
			criticalThreshold: null,
		},
		{
			name: "Полировочная паста стоматологическая",
			category: "hygiene",
			unit: "г",
			quantityToDeduct: 3,
			defaultUnitCostKopecks: 4000,
			defaultStockQty: 100,
			criticalThreshold: null,
		},
		{
			name: "Щетка полировочная циркулярная нейлоновая",
			category: "hygiene",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 6500,
			defaultStockQty: 100,
			criticalThreshold: null,
		},
		{
			name: "Ретрактор губ и щёк мягкий безлатексный",
			category: "hygiene",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 21000,
			defaultStockQty: 80,
			criticalThreshold: null,
		},
		{
			name: "Фторлак защитный стоматологический",
			category: "hygiene",
			unit: "мл",
			quantityToDeduct: 0.5,
			defaultUnitCostKopecks: 64000,
			defaultStockQty: 30,
			criticalThreshold: null,
		},
		{
			name: "Слюноотсос одноразовый с гибким наконечником",
			category: "ppe",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 1250,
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
