/**
 * @file orthoArchwireBomSeed.ts
 * Техкарты расходных материалов для смены и активации ортодонтических дуг (Мандат 8b).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const ORTHO_ARCHWIRE_BOM_SEEDS: readonly DefaultBomProcedureSeed[] = [
	{
		serviceCode: "A16.07.048.005",
		serviceTitle: "Активация дуги / ортодонтического аппарата (смена лигатур, цепочки)",
		serviceCategory: "orthodontics",
		specialty: "orthodontist",
		basePriceKopecks: 350000,
		durationMinutes: 30,
		materials: [
			{
				name: "Эластическая цепочка силовая ортодонтическая",
				category: "ortho_archwire",
				unit: "см",
				quantityToDeduct: 5,
				defaultUnitCostKopecks: 8000,
				defaultStockQty: 200,
				criticalThreshold: null,
			},
			{
				name: "Эластические лигатуры цветные/прозрачные",
				category: "other",
				unit: "шт.",
				quantityToDeduct: 10,
				defaultUnitCostKopecks: 1500,
				defaultStockQty: 500,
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
		serviceCode: "A16.07.048.006",
		serviceTitle: "Смена ортодонтической дуги (1 челюсть: NiTi / CuNiTi / SS / TMA)",
		serviceCategory: "orthodontics",
		specialty: "orthodontist",
		basePriceKopecks: 400000,
		durationMinutes: 30,
		materials: [
			{
				name: "Дуга ортодонтическая (CuNiTi / NiTi / TMA / SS)",
				category: "ortho_archwire",
				unit: "шт.",
				quantityToDeduct: 1,
				defaultUnitCostKopecks: 120000,
				defaultStockQty: 50,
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
