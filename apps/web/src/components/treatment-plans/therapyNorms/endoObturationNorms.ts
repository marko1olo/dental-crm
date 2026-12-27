import type { ProcedureMaterialNorm } from "../types";

export const ENDO_OBTURATON_NORMS: Record<string, readonly ProcedureMaterialNorm[]> = {
	// A16.07.008.001: 1 канал / Пульпотомия временного зуба
	"A16.07.008.001": [
		{ id: "norm-obt1-gutta", materialName: "Гуттаперчевые конусные штифты калиброванные 0.04/0.06", category: "Эндодонтия", quantityPerProcedure: 1, unitOfMeasure: "шт.", defaultUnitCostKopecks: 6000, mandatory: true },
		{ id: "norm-obt1-sealer", materialName: "Биокерамический или эпоксидный силер для обтурации", category: "Эндодонтия", quantityPerProcedure: 0.1, unitOfMeasure: "г", defaultUnitCostKopecks: 140000, mandatory: true },
		{ id: "norm-obt1-paper-points", materialName: "Штифты бумажные абсорбирующие стерильные", category: "Эндодонтия", quantityPerProcedure: 2, unitOfMeasure: "шт.", defaultUnitCostKopecks: 1500, mandatory: true },
		{ id: "norm-pulpotomy-biodentine", materialName: "Биоактивный заменитель дентина (силикат кальция)", category: "Детская терапия", quantityPerProcedure: 1, unitOfMeasure: "порц.", defaultUnitCostKopecks: 145000, mandatory: true, lotTrackingRequired: true },
	],

	// A16.07.008.002: 2 канала
	"A16.07.008.002": [
		{ id: "norm-endo-files", materialName: "Машинные никель-титановые ротационные файлы", category: "Эндодонтия", quantityPerProcedure: 1, unitOfMeasure: "шт.", defaultUnitCostKopecks: 85000, mandatory: true },
		{ id: "norm-endo-hypochlorite", materialName: "Раствор натрия гипохлорита 3% для ирригации", category: "Дезинфекция", quantityPerProcedure: 25, unitOfMeasure: "мл", defaultUnitCostKopecks: 600, mandatory: true },
		{ id: "norm-endo-edta", materialName: "Гель ЭДТА 17% для расширения каналов", category: "Эндодонтия", quantityPerProcedure: 1, unitOfMeasure: "мл", defaultUnitCostKopecks: 9000, mandatory: true },
		{ id: "norm-endo-gutta", materialName: "Гуттаперчевые конусные штифты калиброванные 0.04/0.06", category: "Эндодонтия", quantityPerProcedure: 2, unitOfMeasure: "шт.", defaultUnitCostKopecks: 6000, mandatory: true },
		{ id: "norm-endo-sealer", materialName: "Биокерамический или эпоксидный силер для обтурации", category: "Эндодонтия", quantityPerProcedure: 0.2, unitOfMeasure: "г", defaultUnitCostKopecks: 140000, mandatory: true },
		{ id: "norm-endo-anesthesia", materialName: "Анестетик артикаиновый 4% с эпинефрином 1:100 000", category: "Анестезия", quantityPerProcedure: 2, unitOfMeasure: "карп.", defaultUnitCostKopecks: 19500, mandatory: true, lotTrackingRequired: true },
		{ id: "norm-endo-paper-points", materialName: "Штифты бумажные абсорбирующие стерильные", category: "Эндодонтия", quantityPerProcedure: 6, unitOfMeasure: "шт.", defaultUnitCostKopecks: 1500, mandatory: true },
	],

	// A16.07.008.003: 3 канала
	"A16.07.008.003": [
		{ id: "norm-obt3-gutta", materialName: "Гуттаперчевые конусные штифты калиброванные 0.04/0.06", category: "Эндодонтия", quantityPerProcedure: 3, unitOfMeasure: "шт.", defaultUnitCostKopecks: 6000, mandatory: true },
		{ id: "norm-obt3-sealer", materialName: "Биокерамический или эпоксидный силер для обтурации", category: "Эндодонтия", quantityPerProcedure: 0.3, unitOfMeasure: "г", defaultUnitCostKopecks: 140000, mandatory: true },
		{ id: "norm-obt3-paper-points", materialName: "Штифты бумажные абсорбирующие стерильные", category: "Эндодонтия", quantityPerProcedure: 6, unitOfMeasure: "шт.", defaultUnitCostKopecks: 1500, mandatory: true },
	],

	// A16.07.008.004: 4 канала
	"A16.07.008.004": [
		{ id: "norm-obt4-gutta", materialName: "Гуттаперчевые конусные штифты калиброванные 0.04/0.06", category: "Эндодонтия", quantityPerProcedure: 4, unitOfMeasure: "шт.", defaultUnitCostKopecks: 6000, mandatory: true },
		{ id: "norm-obt4-sealer", materialName: "Биокерамический или эпоксидный силер для обтурации", category: "Эндодонтия", quantityPerProcedure: 0.4, unitOfMeasure: "г", defaultUnitCostKopecks: 140000, mandatory: true },
		{ id: "norm-obt4-paper-points", materialName: "Штифты бумажные абсорбирующие стерильные", category: "Эндодонтия", quantityPerProcedure: 8, unitOfMeasure: "шт.", defaultUnitCostKopecks: 1500, mandatory: true },
	],
};
