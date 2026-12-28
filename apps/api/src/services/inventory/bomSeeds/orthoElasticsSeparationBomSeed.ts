/**
 * @file orthoElasticsSeparationBomSeed.ts
 * Техкарты расходных материалов для ортодонтических эластиков и сепарации (Мандат 8b).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const ORTHO_ELASTICS_SEPARATION_BOM_SEEDS: readonly DefaultBomProcedureSeed[] = [
	{
		serviceCode: "A16.07.048.007",
		serviceTitle: "Наложение эластической межчелюстной тяги (эластики)",
		serviceCategory: "orthodontics",
		specialty: "orthodontist",
		basePriceKopecks: 120000,
		durationMinutes: 15,
		materials: [
			{
				name: "Межчелюстные эластики калиброванные (тяга по II/III классу, упаковка)",
				category: "other",
				unit: "упак.",
				quantityToDeduct: 1,
				defaultUnitCostKopecks: 45000,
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
		serviceCode: "A16.07.048.008",
		serviceTitle: "Сепарация межзубная ортодонтическая / установка сепарационных колец",
		serviceCategory: "orthodontics",
		specialty: "orthodontist",
		basePriceKopecks: 150000,
		durationMinutes: 20,
		materials: [
			{
				name: "Кольца сепарационные межзубные эластические",
				category: "other",
				unit: "шт.",
				quantityToDeduct: 4,
				defaultUnitCostKopecks: 2500,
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
