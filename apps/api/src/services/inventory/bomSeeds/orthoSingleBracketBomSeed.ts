/**
 * @file orthoSingleBracketBomSeed.ts
 * Техкарты расходных материалов для одиночных брекетов и замков (Мандат 8b).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const ORTHO_SINGLE_BRACKET_BOM_SEEDS: readonly DefaultBomProcedureSeed[] = [
	{
		serviceCode: "A16.07.048.003",
		serviceTitle: "Фиксация одного брекета (первичная или повторная при сколе)",
		serviceCategory: "orthodontics",
		specialty: "orthodontist",
		basePriceKopecks: 250000,
		durationMinutes: 20,
		materials: [
			{
				name: "Одиночный брекет самолигирующий (замок)",
				category: "ortho_bracket",
				unit: "шт.",
				quantityToDeduct: 1,
				defaultUnitCostKopecks: 280000,
				defaultStockQty: 40,
				criticalThreshold: null,
			},
			{
				name: "Адгезив светоотверждаемый для брекетов",
				category: "composite",
				unit: "шприц",
				quantityToDeduct: 0.05,
				defaultUnitCostKopecks: 350000,
				defaultStockQty: 10,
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
		serviceCode: "A16.07.048.004",
		serviceTitle: "Снятие одного брекета / ортодонтического элемента",
		serviceCategory: "orthodontics",
		specialty: "orthodontist",
		basePriceKopecks: 80000,
		durationMinutes: 15,
		materials: [
			{
				name: "Полировочная головка для удаления композита",
				category: "other",
				unit: "шт.",
				quantityToDeduct: 1,
				defaultUnitCostKopecks: 18000,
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
];
