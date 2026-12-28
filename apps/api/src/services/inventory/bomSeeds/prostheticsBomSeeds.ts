/**
 * @file prostheticsBomSeeds.ts
 * Техкарты расходных материалов для ортопедии и снятия слепков (Мандат 8b).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const PROSTHETICS_BOM_SEEDS: readonly DefaultBomProcedureSeed[] = [
	{
		serviceCode: "A02.07.010.001",
		serviceTitle: "Снятие оттиска с одной челюсти (А-силикон / альгинатная масса)",
		serviceCategory: "prosthetics",
		specialty: "orthopedist",
		basePriceKopecks: 250000,
		durationMinutes: 30,
		materials: [
			{
				name: "Базовая слепочная масса А-силикон",
				category: "other",
				unit: "мл",
				quantityToDeduct: 50,
				defaultUnitCostKopecks: 1800,
				defaultStockQty: 500,
				criticalThreshold: null,
			},
			{
				name: "Корригирующая слепочная масса А-силикон (картридж)",
				category: "other",
				unit: "мл",
				quantityToDeduct: 10,
				defaultUnitCostKopecks: 4500,
				defaultStockQty: 200,
				criticalThreshold: null,
			},
			{
				name: "Ложка оттискная металлическая/перфорированная",
				category: "ppe",
				unit: "шт.",
				quantityToDeduct: 1,
				defaultUnitCostKopecks: 6000,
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
	},
	{
		serviceCode: "A16.07.049",
		serviceTitle: "Повторная фиксация несъемной ортопедической конструкции (коронки) на постоянный цемент",
		serviceCategory: "prosthetics",
		specialty: "orthopedist",
		basePriceKopecks: 300000,
		durationMinutes: 30,
		materials: [
			{
				name: "Цемент стеклоиономерный / композитный для постоянной фиксации",
				category: "composite",
				unit: "г",
				quantityToDeduct: 0.3,
				defaultUnitCostKopecks: 120000,
				defaultStockQty: 30,
				criticalThreshold: null,
			},
			{
				name: "Нить ретракционная непропитанная #00",
				category: "other",
				unit: "см",
				quantityToDeduct: 10,
				defaultUnitCostKopecks: 1200,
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
		],
	},
];
