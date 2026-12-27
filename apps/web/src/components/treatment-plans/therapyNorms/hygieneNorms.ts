import type { ProcedureMaterialNorm } from "../types";

export const HYGIENE_NORMS: Record<string, readonly ProcedureMaterialNorm[]> = {
	// A06.07.013: КЛКТ 3D диагностика
	"A06.07.013": [
		{
			id: "norm-ct-protective-cover",
			materialName: "Одноразовый чехол для позиционера томографа",
			category: "Расходные материалы",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 3500,
			mandatory: true,
			hideInPatientPresentation: true,
		},
		{
			id: "norm-ct-antiseptic-wipe",
			materialName: "Дезинфицирующая салфетка спиртовая",
			category: "Дезинфекция",
			quantityPerProcedure: 2,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 1500,
			mandatory: true,
			hideInPatientPresentation: true,
		},
	],

	// A16.07.051: Профессиональная гигиена полости рта (порошкоструйная чистка + УЗ)
	"A16.07.051": [
		{
			id: "norm-hyg-powder",
			materialName: "Порошок глициновый мелкодисперсный для воздушно-абразивной чистки",
			category: "Гигиена",
			quantityPerProcedure: 25,
			unitOfMeasure: "г",
			defaultUnitCostKopecks: 1800,
			mandatory: true,
		},
		{
			id: "norm-hyg-prophy-paste",
			materialName: "Паста полировочная профилактическая",
			category: "Гигиена",
			quantityPerProcedure: 3,
			unitOfMeasure: "г",
			defaultUnitCostKopecks: 4000,
			mandatory: true,
		},
		{
			id: "norm-hyg-brush",
			materialName: "Щетка полировочная циркулярная нейлоновая",
			category: "Расходные материалы",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 6500,
			mandatory: true,
		},
		{
			id: "norm-hyg-varnish",
			materialName: "Фторлак защитный стоматологический",
			category: "Профилактика",
			quantityPerProcedure: 0.5,
			unitOfMeasure: "мл",
			defaultUnitCostKopecks: 32000,
			mandatory: true,
		},
		{
			id: "norm-hyg-optoragate",
			materialName: "Ретрактор губ и щёк мягкий безлатексный",
			category: "Расходные материалы",
			quantityPerProcedure: 1,
			unitOfMeasure: "шт.",
			defaultUnitCostKopecks: 21000,
			mandatory: true,
		},
	],
};
