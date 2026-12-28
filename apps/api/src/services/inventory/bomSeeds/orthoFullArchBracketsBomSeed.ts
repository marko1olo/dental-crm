/**
 * @file orthoFullArchBracketsBomSeed.ts
 * Техкарты расходных материалов для брекет-системы на всю челюсть (Мандат 8b).
 */

import type { DefaultBomProcedureSeed } from "./types.js";

export const ORTHO_FULL_ARCH_BRACKETS_BOM_SEEDS: readonly DefaultBomProcedureSeed[] = [
	{
		serviceCode: "A16.07.048.001",
		serviceTitle: "Ортодонтическая коррекция с применением брекет-систем (фиксация на 1 челюсть)",
		serviceCategory: "orthodontics",
		specialty: "orthodontist",
		basePriceKopecks: 4500000,
		durationMinutes: 60,
		materials: [
			{
				name: "Брекет-система металлическая самолигирующая (паз .022, набор 1 челюсть)",
				category: "ortho_bracket",
				unit: "компл.",
				quantityToDeduct: 1,
				defaultUnitCostKopecks: 2800000,
				defaultStockQty: 20,
				criticalThreshold: null,
			},
			{
				name: "Ортодонтическая дуга Copper Ni-Ti .014 термоактивная",
				category: "ortho_archwire",
				unit: "шт.",
				quantityToDeduct: 1,
				defaultUnitCostKopecks: 120000,
				defaultStockQty: 50,
				criticalThreshold: null,
			},
			{
				name: "Адгезив светоотверждаемый для брекетов",
				category: "composite",
				unit: "шприц",
				quantityToDeduct: 0.1,
				defaultUnitCostKopecks: 350000,
				defaultStockQty: 10,
				criticalThreshold: null,
			},
			{
				name: "Праймер ортодонтический адгезивный",
				category: "composite",
				unit: "мл",
				quantityToDeduct: 0.2,
				defaultUnitCostKopecks: 250000,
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
		serviceCode: "A16.07.048.002",
		serviceTitle: "Снятие брекет-системы с 1 челюсти и полировка эмали",
		serviceCategory: "orthodontics",
		specialty: "orthodontist",
		basePriceKopecks: 750000,
		durationMinutes: 45,
		materials: [
			{
				name: "Полировочная головка / диски для удаления адгезива",
				category: "other",
				unit: "шт.",
				quantityToDeduct: 2,
				defaultUnitCostKopecks: 18000,
				defaultStockQty: 100,
				criticalThreshold: null,
			},
			{
				name: "Паста полировочная с фтором без пемзы",
				category: "hygiene",
				unit: "г",
				quantityToDeduct: 2,
				defaultUnitCostKopecks: 4500,
				defaultStockQty: 150,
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
