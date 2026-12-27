import type { ProcedureMaterialNorm } from "../types";

const PHOTOPOLYMER_CARIES_NORMS: readonly ProcedureMaterialNorm[] = [
	{
		id: "norm-caries-composite",
		materialName: "Нанокомпозит светоотверждаемый",
		category: "Терапия",
		quantityPerProcedure: 0.4,
		unitOfMeasure: "г",
		defaultUnitCostKopecks: 125000,
		mandatory: true,
	},
	{
		id: "norm-caries-adhesive",
		materialName: "Самопротравливающий адгезив 7-го поколения",
		category: "Терапия",
		quantityPerProcedure: 0.1,
		unitOfMeasure: "мл",
		defaultUnitCostKopecks: 180000,
		mandatory: true,
	},
	{
		id: "norm-caries-etching",
		materialName: "Гель травильный 37% ортофосфорная кислота",
		category: "Терапия",
		quantityPerProcedure: 0.2,
		unitOfMeasure: "мл",
		defaultUnitCostKopecks: 15000,
		mandatory: true,
	},
	{
		id: "norm-caries-matrix",
		materialName: "Секционная контурная матрица и деревянный клин",
		category: "Расходные материалы",
		quantityPerProcedure: 1,
		unitOfMeasure: "компл.",
		defaultUnitCostKopecks: 8500,
		mandatory: true,
	},
	{
		id: "norm-caries-anesthesia",
		materialName: "Анестетик артикаиновый 4% с эпинефрином 1:100 000",
		category: "Анестезия",
		quantityPerProcedure: 1,
		unitOfMeasure: "карп.",
		defaultUnitCostKopecks: 19500,
		mandatory: true,
		lotTrackingRequired: true,
	},
	{
		id: "norm-caries-needle",
		materialName: "Игла карпульная 30G евростандарт",
		category: "Расходные материалы",
		quantityPerProcedure: 1,
		unitOfMeasure: "шт.",
		defaultUnitCostKopecks: 2500,
		mandatory: true,
	},
	{
		id: "norm-caries-cofferdam",
		materialName: "Латексный платок для коффердама",
		category: "Изоляция",
		quantityPerProcedure: 1,
		unitOfMeasure: "шт.",
		defaultUnitCostKopecks: 11000,
		mandatory: true,
	},
];

export const CARIES_NORMS: Record<string, readonly ProcedureMaterialNorm[]> = {
	// Канонические коды 804н для восстановления зуба фотополимером (классы I/V/VI, II/III, IV по Блэку)
	"A16.07.002.010": PHOTOPOLYMER_CARIES_NORMS,
	"A16.07.002.011": PHOTOPOLYMER_CARIES_NORMS,
	"A16.07.002.012": PHOTOPOLYMER_CARIES_NORMS,
	// Legacy-ключ для старых пресетов и планов, ещё ссылающихся на A16.07.002.001
	"A16.07.002.001": PHOTOPOLYMER_CARIES_NORMS,
};
