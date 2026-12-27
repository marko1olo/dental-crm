/**
 * apps/web/src/components/treatment-plans/surgicalNorms/graftAndGuideNorms.ts
 *
 * Нормы расхода материалов для костной пластики и хирургических шаблонов.
 */

import type { ProcedureMaterialNorm } from "../types";

export const graftAndGuideNorms: Record<string, readonly ProcedureMaterialNorm[]> = {
	"A16.07.041": [
		{
			id: "norm-graft-bone",
			materialName: "Ксеногенный натуральный костный графт (гранулы 0.5 см³)",
			category: "Хирургия",
			quantityPerProcedure: 1,
			unitOfMeasure: "упак.",
			defaultUnitCostKopecks: 890000,
			mandatory: true,
			lotTrackingRequired: true,
		},
		{
			id: "norm-graft-membrane",
			materialName: "Резорбируемая двухслойная коллагеновая мембрана 25×25 мм",
			category: "Хирургия",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 1150000,
			mandatory: true,
			lotTrackingRequired: true,
		},
		{
			id: "norm-graft-pins",
			materialName: "Титановые пины для фиксации мембраны",
			category: "Хирургия",
			quantityPerProcedure: 2,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 65000,
			mandatory: true,
		},
		{
			id: "norm-graft-suture",
			materialName: "Шовный материал монофиламентный PTFE 5-0",
			category: "Хирургия",
			quantityPerProcedure: 2,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 42000,
			mandatory: true,
		},
	],

	"A16.07.054": [
		{
			id: "norm-guide-photopolymer",
			materialName: "Биосовместимый фотополимер для 3D-печати хирургических шаблонов",
			category: "Лаборатория",
			quantityPerProcedure: 30,
			unitOfMeasure: "мл",
			defaultUnitCostKopecks: 6500,
			mandatory: true,
		},
		{
			id: "norm-guide-sleeves",
			materialName: "Титановые направляющие втулки (Sleeves) для навигационной хирургии",
			category: "Хирургия",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 75000,
			mandatory: true,
		},
	],
};
