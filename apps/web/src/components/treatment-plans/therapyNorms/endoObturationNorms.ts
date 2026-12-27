import type { ProcedureMaterialNorm } from "../types";

export const ENDO_OBTURATON_NORMS: Record<string, readonly ProcedureMaterialNorm[]> = {
	// A16.07.008.001: пломбирование корневого канала пастой / пульпотомия временного зуба
	"A16.07.008.001": [
		{ id: "norm-obt1-paste", materialName: "Паста эндодонтическая для постоянного пломбирования канала", category: "Эндодонтия", quantityPerProcedure: 0.2, unitOfMeasure: "г", defaultUnitCostKopecks: 240000, mandatory: true, scalingMode: "per_canal" },
		{ id: "norm-obt1-paper-points", materialName: "Штифты бумажные абсорбирующие стерильные", category: "Эндодонтия", quantityPerProcedure: 2, unitOfMeasure: "шт.", defaultUnitCostKopecks: 1500, mandatory: true, scalingMode: "per_canal" },
		{ id: "norm-pulpotomy-biodentine", materialName: "Биоактивный заменитель дентина (силикат кальция)", category: "Детская терапия", quantityPerProcedure: 1, unitOfMeasure: "порц.", defaultUnitCostKopecks: 145000, mandatory: true, scalingMode: "per_tooth", lotTrackingRequired: true },
	],

	// A16.07.008.002: пломбирование корневого канала гуттаперчивыми штифтами (база на 1 канал; per_tooth не умножается при qty = canalCount)
	"A16.07.008.002": [
		{ id: "norm-endo-files", materialName: "Машинные никель-титановые ротационные файлы", category: "Эндодонтия", quantityPerProcedure: 1, unitOfMeasure: "шт.", defaultUnitCostKopecks: 85000, mandatory: true, scalingMode: "per_tooth" },
		{ id: "norm-endo-gutta", materialName: "Гуттаперчевые конусные штифты калиброванные 0.04/0.06", category: "Эндодонтия", quantityPerProcedure: 1, unitOfMeasure: "шт.", defaultUnitCostKopecks: 6000, mandatory: true, scalingMode: "per_canal" },
		{ id: "norm-endo-sealer", materialName: "Биокерамический или эпоксидный силер для обтурации", category: "Эндодонтия", quantityPerProcedure: 0.1, unitOfMeasure: "г", defaultUnitCostKopecks: 140000, mandatory: true, scalingMode: "per_canal" },
		{ id: "norm-endo-anesthesia", materialName: "Анестетик артикаиновый 4% с эпинефрином 1:100 000", category: "Анестезия", quantityPerProcedure: 1, unitOfMeasure: "карп.", defaultUnitCostKopecks: 19500, mandatory: true, scalingMode: "per_tooth", lotTrackingRequired: true },
		{ id: "norm-endo-paper-points", materialName: "Штифты бумажные абсорбирующие стерильные", category: "Эндодонтия", quantityPerProcedure: 3, unitOfMeasure: "шт.", defaultUnitCostKopecks: 1500, mandatory: true, scalingMode: "per_canal" },
	],

	// A16.07.008.003: закрытие перфорации стенки корневого канала зуба
	"A16.07.008.003": [
		{ id: "norm-perf-bioceramic", materialName: "Биокерамический цемент на основе силиката кальция", category: "Эндодонтия", quantityPerProcedure: 1, unitOfMeasure: "порц.", defaultUnitCostKopecks: 145000, mandatory: true, scalingMode: "per_tooth", lotTrackingRequired: true },
		{ id: "norm-perf-paper-points", materialName: "Штифты бумажные абсорбирующие стерильные", category: "Эндодонтия", quantityPerProcedure: 3, unitOfMeasure: "шт.", defaultUnitCostKopecks: 1500, mandatory: true, scalingMode: "per_tooth" },
	],
};
