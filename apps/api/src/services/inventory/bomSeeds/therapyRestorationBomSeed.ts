/**
 * @file therapyRestorationBomSeed.ts
 * Техкарта расходных материалов для пломбирования зуба светоотверждаемым нанокомпозитом (Мандат 8b).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const THERAPY_RESTORATION_BOM_SEED: DefaultBomProcedureSeed = {
	serviceCode: "A16.07.002.010",
	serviceTitle: "Восстановление зуба пломбой I, V, VI класс (нанокомпозит светоотверждаемый)",
	serviceCategory: "therapy",
	specialty: "therapist",
	basePriceKopecks: 450000,
	durationMinutes: 45,
	materials: [
		{
			name: "Композит светоотверждаемый наногибридный",
			category: "composite",
			unit: "г",
			quantityToDeduct: 0.35,
			defaultUnitCostKopecks: 130000,
			defaultStockQty: 50,
			criticalThreshold: null,
		},
		{
			name: "Адгезив самопротравливающий универсальный",
			category: "composite",
			unit: "мл",
			quantityToDeduct: 0.1,
			defaultUnitCostKopecks: 180000,
			defaultStockQty: 20,
			criticalThreshold: null,
		},
		{
			name: "Гель травильный 37% ортофосфорная кислота",
			category: "composite",
			unit: "мл",
			quantityToDeduct: 0.2,
			defaultUnitCostKopecks: 17500,
			defaultStockQty: 30,
			criticalThreshold: null,
		},
		{
			name: "Платок коффердама латексный",
			category: "ppe",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 11500,
			defaultStockQty: 100,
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
			name: "Игла карпульная 30G евростандарт 25 мм",
			category: "anesthesia",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 2800,
			defaultStockQty: 200,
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
		{
			name: "Слюноотсос одноразовый с гибким наконечником",
			category: "ppe",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 1250,
			defaultStockQty: 300,
			criticalThreshold: null,
		},
	],
};
