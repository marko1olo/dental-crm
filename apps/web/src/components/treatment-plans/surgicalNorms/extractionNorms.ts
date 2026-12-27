/**
 * apps/web/src/components/treatment-plans/surgicalNorms/extractionNorms.ts
 *
 * Нормы расхода материалов для простого и сложного удаления зубов.
 */

import type { ProcedureMaterialNorm } from "../types";

export const extractionNorms: Record<string, readonly ProcedureMaterialNorm[]> = {
	"A16.07.001.001": [
		{
			id: "norm-ext-sponge",
			materialName: "Гемостатическая коллагеновая губка",
			category: "Хирургия",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 31000,
			mandatory: true,
		},
		{
			id: "norm-ext-suture",
			materialName: "Шовный материал нерассасывающийся PTFE / полипропилен 4-0 с колющей иглой",
			category: "Хирургия",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 29000,
			mandatory: true,
		},
		{
			id: "norm-ext-anesthesia",
			materialName: "Анестетик артикаиновый 4% 1:100000",
			category: "Анестезия",
			quantityPerProcedure: 2,
			unitOfMeasure: "карп.",
			defaultUnitCostKopecks: 19500,
			mandatory: true,
			lotTrackingRequired: true,
		},
		{
			id: "norm-ext-drape",
			materialName: "Стерильный комплект хирургического покрытия пациента",
			category: "Хирургия",
			quantityPerProcedure: 1,
			unitOfMeasure: "компл.",
			defaultUnitCostKopecks: 35000,
			mandatory: true,
		},
	],

	"A16.07.001.002": [
		{
			id: "norm-cplx-ext-blade",
			materialName: "Микрохирургическое лезвие № 15C стерильное",
			category: "Хирургия",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 8500,
			mandatory: true,
		},
		{
			id: "norm-cplx-ext-bur",
			materialName: "Твердосплавный трепанационный бор хирургический",
			category: "Хирургия",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 42000,
			mandatory: true,
		},
		{
			id: "norm-cplx-ext-sponge",
			materialName: "Коллагеновый конус гемостатический с ионами серебра",
			category: "Хирургия",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 48000,
			mandatory: true,
		},
		{
			id: "norm-cplx-ext-suture",
			materialName: "Шовный материал полигликолид PGA 4-0 рассасывающийся",
			category: "Хирургия",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 34000,
			mandatory: true,
		},
		{
			id: "norm-cplx-ext-anesthesia",
			materialName: "Анестетик артикаиновый 4% 1:100000",
			category: "Анестезия",
			quantityPerProcedure: 3,
			unitOfMeasure: "карп.",
			defaultUnitCostKopecks: 19500,
			mandatory: true,
			lotTrackingRequired: true,
		},
	],
};
