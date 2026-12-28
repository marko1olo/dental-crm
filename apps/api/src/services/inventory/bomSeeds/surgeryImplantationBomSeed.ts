/**
 * @file surgeryImplantationBomSeed.ts
 * Техкарта расходных материалов для дентальной имплантации (Мандат 8b).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const SURGERY_IMPLANTATION_BOM_SEED: DefaultBomProcedureSeed = {
	serviceCode: "A16.07.054",
	serviceTitle: "Внутрикостная дентальная имплантация (установка имплантата)",
	serviceCategory: "surgery",
	specialty: "surgeon",
	basePriceKopecks: 3500000,
	durationMinutes: 60,
	materials: [
		{
			name: "Стерильный операционный набор СИЗ хирурга и ассистента",
			category: "ppe",
			unit: "компл.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 95000,
			defaultStockQty: 30,
			criticalThreshold: null,
		},
		{
			name: "Шовный материал монофиламентный полипропилен 5-0",
			category: "surgery",
			unit: "шт.",
			quantityToDeduct: 2,
			defaultUnitCostKopecks: 36000,
			defaultStockQty: 50,
			criticalThreshold: null,
		},
		{
			name: "Физиологический раствор стерильный 0.9% 500 мл",
			category: "surgery",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 14000,
			defaultStockQty: 60,
			criticalThreshold: null,
		},
		{
			name: "Микрохирургическое лезвие №15C стерильное",
			category: "surgery",
			unit: "шт.",
			quantityToDeduct: 2,
			defaultUnitCostKopecks: 8500,
			defaultStockQty: 100,
			criticalThreshold: null,
		},
		{
			name: "Анестетик артикаиновый 4% с эпинефрином 1:100000 1.7 мл",
			category: "anesthesia",
			unit: "карп.",
			quantityToDeduct: 2,
			defaultUnitCostKopecks: 22000,
			defaultStockQty: 150,
			criticalThreshold: null,
		},
		{
			name: "Игла карпульная 30G евростандарт 25 мм",
			category: "anesthesia",
			unit: "шт.",
			quantityToDeduct: 2,
			defaultUnitCostKopecks: 2800,
			defaultStockQty: 200,
			criticalThreshold: null,
		},
		{
			name: "Дентальный титановый имплантат Ø4.0 L10 (хирургический артикул)",
			category: "surgery",
			unit: "шт.",
			quantityToDeduct: 1,
			defaultUnitCostKopecks: 1850000,
			defaultStockQty: 25,
			criticalThreshold: null,
		},
	],
};
