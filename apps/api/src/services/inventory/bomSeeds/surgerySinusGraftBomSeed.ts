/**
 * @file surgerySinusGraftBomSeed.ts
 * Техкарты расходных материалов для синус-лифтинга и костной пластики (Мандат 8b).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const SURGERY_SINUS_GRAFT_BOM_SEEDS: readonly DefaultBomProcedureSeed[] = [
	{
		serviceCode: "A16.07.055",
		serviceTitle: "Синус-лифтинг (закрытый / открытый, костная пластика)",
		serviceCategory: "surgery",
		specialty: "surgeon",
		basePriceKopecks: 1800000,
		durationMinutes: 45,
		materials: [
			{
				name: "Остеопластический костный материал (гранулы 0.5 г)",
				category: "surgery",
				unit: "шт.",
				quantityToDeduct: 1,
				defaultUnitCostKopecks: 1250000,
				defaultStockQty: 20,
				criticalThreshold: 4,
			},
			{
				name: "Шовный материал полигликолид ПГА 4-0 с иглой",
				category: "surgery",
				unit: "шт.",
				quantityToDeduct: 1,
				defaultUnitCostKopecks: 22000,
				defaultStockQty: 40,
				criticalThreshold: 8,
			},
			{
				name: "Анестетик артикаиновый 4% с эпинефрином 1:100000 1.7 мл",
				category: "anesthesia",
				unit: "карп.",
				quantityToDeduct: 2,
				defaultUnitCostKopecks: 22000,
				defaultStockQty: 150,
				criticalThreshold: 20,
			},
		],
	},
	{
		serviceCode: "A16.07.041.001",
		serviceTitle: "Костная пластика альвеолярного отростка с биодеградируемыми материалами (НКР)",
		serviceCategory: "surgery",
		specialty: "surgeon",
		basePriceKopecks: 3500000,
		durationMinutes: 60,
		materials: [
			{
				name: "Остеопластический костный материал (гранулы 0.5 г)",
				category: "surgery",
				unit: "шт.",
				quantityToDeduct: 1,
				defaultUnitCostKopecks: 1250000,
				defaultStockQty: 20,
				criticalThreshold: 4,
			},
			{
				name: "Мембрана коллагеновая резорбируемая 25×25 мм",
				category: "surgery",
				unit: "шт.",
				quantityToDeduct: 1,
				defaultUnitCostKopecks: 1450000,
				defaultStockQty: 15,
				criticalThreshold: 3,
			},
			{
				name: "Пины титановые для фиксации мембран (комплект 2 шт)",
				category: "surgery",
				unit: "компл.",
				quantityToDeduct: 1,
				defaultUnitCostKopecks: 120000,
				defaultStockQty: 20,
				criticalThreshold: 5,
			},
			{
				name: "Шовный материал рассасывающийся полиглактин 4-0 с атравматической иглой",
				category: "surgery",
				unit: "шт.",
				quantityToDeduct: 1,
				defaultUnitCostKopecks: 25000,
				defaultStockQty: 50,
				criticalThreshold: 10,
			},
			{
				name: "Анестетик артикаиновый 4% с эпинефрином 1:100000 1.7 мл",
				category: "anesthesia",
				unit: "карп.",
				quantityToDeduct: 2,
				defaultUnitCostKopecks: 22000,
				defaultStockQty: 150,
				criticalThreshold: 20,
			},
		],
	},
];
