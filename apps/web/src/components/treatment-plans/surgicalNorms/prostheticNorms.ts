/**
 * apps/web/src/components/treatment-plans/surgicalNorms/prostheticNorms.ts
 *
 * Нормы расхода материалов для коронок и керамических вкладок.
 */

import type { ProcedureMaterialNorm } from "../types";

export const prostheticNorms: Record<string, readonly ProcedureMaterialNorm[]> = {
	"A16.07.004.001": [
		{
			id: "norm-crown-silicone",
			materialName: "Слепочная масса А-силикон прецизионная",
			category: "Ортопедия",
			quantityPerProcedure: 1,
			unitOfMeasure: "порц.",
			defaultUnitCostKopecks: 85000,
			mandatory: true,
		},
		{
			id: "norm-crown-retraction-cord",
			materialName: "Ретракционная нить вязаная с пропиткой #00",
			category: "Ортопедия",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 12000,
			mandatory: true,
		},
		{
			id: "norm-crown-temp-cement",
			materialName: "Цемент временный безэвгенольный",
			category: "Ортопедия",
			quantityPerProcedure: 0.5,
			unitOfMeasure: "г",
			defaultUnitCostKopecks: 16000,
			mandatory: true,
		},
		{
			id: "norm-crown-perm-cement",
			materialName: "Самоадгезивный композитный фиксирующий цемент",
			category: "Ортопедия",
			quantityPerProcedure: 0.5,
			unitOfMeasure: "г",
			defaultUnitCostKopecks: 52000,
			mandatory: true,
		},
	],

	"A16.07.003": [
		{
			id: "norm-inlay-adhesive-system",
			materialName: "Адгезивная система двойного отверждения для керамики",
			category: "Ортопедия",
			quantityPerProcedure: 1,
			unitOfMeasure: "компл.",
			defaultUnitCostKopecks: 120000,
			mandatory: true,
		},
		{
			id: "norm-inlay-silane",
			materialName: "Силан-праймер для керамики",
			category: "Ортопедия",
			quantityPerProcedure: 0.1,
			unitOfMeasure: "мл",
			defaultUnitCostKopecks: 45000,
			mandatory: true,
		},
		{
			id: "norm-inlay-rubberdam",
			materialName: "Коффердам сверхэластичный плотный",
			category: "Изоляция",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 12000,
			mandatory: true,
		},
	],
};
