import type { ProcedureMaterialNorm } from "../types";

/**
 * Каноническая норма расхода для временного пломбирования корневого канала лекарственным препаратом (Ca(OH)2, код 804н A16.07.030.003).
 * Вынесена отдельно до атомарной волны снятия суффиксной коллизии `.030.001..004` в `ENDO_PREP_NORMS`,
 * чтобы не перезаписывать ключ `"A16.07.030.003"` (3-канальная обработка) в плоском спред-словаре `THERAPY_MATERIAL_NORMS`.
 */
export const ENDO_CAOH2_MEDICATION_NORMS: readonly ProcedureMaterialNorm[] = [
	{ id: "norm-caoh2-paste", materialName: "Лечебная паста гидроксида кальция с рентгеноконтрастным наполнителем", category: "Эндодонтия", quantityPerProcedure: 0.5, unitOfMeasure: "мл", defaultUnitCostKopecks: 38000, mandatory: true },
	{ id: "norm-caoh2-temp-fill", materialName: "Временный пломбировочный материал безэвгенольный (дентин-паста)", category: "Терапия", quantityPerProcedure: 0.3, unitOfMeasure: "г", defaultUnitCostKopecks: 8000, mandatory: true },
	{ id: "norm-caoh2-paper-points", materialName: "Штифты бумажные абсорбирующие стерильные", category: "Эндодонтия", quantityPerProcedure: 3, unitOfMeasure: "шт.", defaultUnitCostKopecks: 1500, mandatory: true },
];

export const ENDO_SPECIAL_NORMS: Record<string, readonly ProcedureMaterialNorm[]> = {
	// Временный legacy-ключ до атомарной миграции ENDO_PREP_NORMS (.030.001..004 -> quantity=canals):
	// в 804н A16.07.091 — снятие временной пломбы, а лекарственное пломбирование канала — A16.07.030.003.
	"A16.07.091": ENDO_CAOH2_MEDICATION_NORMS,

	// A16.07.082: Распломбирование корневого канала зуба
	"A16.07.082": [
		{ id: "norm-unseal-solvent", materialName: "Органический растворитель гуттаперчи", category: "Эндодонтия", quantityPerProcedure: 0.5, unitOfMeasure: "мл", defaultUnitCostKopecks: 22000, mandatory: true },
		{ id: "norm-unseal-files", materialName: "Машинные ретритмент-файлы для распломбирования каналов", category: "Эндодонтия", quantityPerProcedure: 1, unitOfMeasure: "шт.", defaultUnitCostKopecks: 92000, mandatory: true },
		{ id: "norm-unseal-hypochlorite", materialName: "Раствор натрия гипохлорита 3% для ирригации", category: "Дезинфекция", quantityPerProcedure: 15, unitOfMeasure: "мл", defaultUnitCostKopecks: 600, mandatory: true },
	],

	// A16.07.009.001: Лечение периодонтита
	"A16.07.009.001": [
		{ id: "norm-perio-calcium", materialName: "Лечебная паста гидроксида кальция с рентгеноконтрастным наполнителем", category: "Эндодонтия", quantityPerProcedure: 0.5, unitOfMeasure: "мл", defaultUnitCostKopecks: 38000, mandatory: true },
		{ id: "norm-perio-chlorhexidine", materialName: "Хлоргексидина биглюконат 2% для финишной антисептики", category: "Дезинфекция", quantityPerProcedure: 15, unitOfMeasure: "мл", defaultUnitCostKopecks: 800, mandatory: true },
		{ id: "norm-perio-files", materialName: "Машинные никель-титановые ротационные файлы", category: "Эндодонтия", quantityPerProcedure: 1, unitOfMeasure: "шт.", defaultUnitCostKopecks: 89000, mandatory: true },
		{ id: "norm-perio-gutta-sealer", materialName: "Гуттаперча термопластическая и биокерамический силер", category: "Эндодонтия", quantityPerProcedure: 1, unitOfMeasure: "компл.", defaultUnitCostKopecks: 55000, mandatory: true },
	],
};
