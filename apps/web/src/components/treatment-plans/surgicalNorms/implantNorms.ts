/**
 * apps/web/src/components/treatment-plans/surgicalNorms/implantNorms.ts
 *
 * Нормы расхода материалов для дентальной имплантации и протезирования на имплантатах.
 */

import type { ProcedureMaterialNorm } from "../types";

export const implantNorms: Record<string, readonly ProcedureMaterialNorm[]> = {
	"A16.07.054.001": [
		{
			id: "norm-implant-fixture",
			materialName: "Дентальный титановый имплантат с микрошероховатой поверхностью (SLA/SLActive)",
			category: "Имплантаты",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 1180000,
			mandatory: true,
			lotTrackingRequired: true,
		},
		{
			id: "norm-implant-abutment",
			materialName: "Титановый формирователь десны (Healing Abutment)",
			category: "Имплантаты",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 220000,
			mandatory: true,
			lotTrackingRequired: true,
		},
		{
			id: "norm-implant-drapes",
			materialName: "Стерильное операционное белье хирургического протокола",
			category: "Хирургия",
			quantityPerProcedure: 1,
			unitOfMeasure: "компл.",
			defaultUnitCostKopecks: 55000,
			mandatory: true,
		},
		{
			id: "norm-implant-saline",
			materialName: "Стерильный физиологический раствор NaCl 0.9% 500мл для физиодиспенсера",
			category: "Расходные материалы",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 18000,
			mandatory: true,
		},
		{
			id: "norm-implant-suture",
			materialName: "Шовный материал полиамидный монофиламент 5-0",
			category: "Хирургия",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 31000,
			mandatory: true,
		},
	],

	"A16.07.006": [
		{
			id: "norm-impcrown-scanbody",
			materialName: "Скан-боди / трансфер оттискной для открытой ложки",
			category: "Ортопедия",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 95000,
			mandatory: true,
		},
		{
			id: "norm-impcrown-screw",
			materialName: "Клинический титановый винт фиксации абатмента (Torque 30 Ncm)",
			category: "Имплантаты",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 140000,
			mandatory: true,
			lotTrackingRequired: true,
		},
		{
			id: "norm-impcrown-teflon",
			materialName: "Лента тефлоновая стерильная для шахты винта",
			category: "Ортопедия",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 4500,
			mandatory: true,
		},
		{
			id: "norm-impcrown-composite",
			materialName: "Текучий композит светоотверждаемый для герметизации шахты",
			category: "Терапия",
			quantityPerProcedure: 0.2,
			unitOfMeasure: "г",
			defaultUnitCostKopecks: 22000,
			mandatory: true,
		},
	],
};
