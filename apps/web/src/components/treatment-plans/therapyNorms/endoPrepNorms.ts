import type { ProcedureMaterialNorm } from "../types";
import { ENDO_CAOH2_MEDICATION_NORMS } from "./endoSpecialNorms";

export const ENDO_PREP_NORMS: Record<string, readonly ProcedureMaterialNorm[]> = {
	// A16.07.030.001: хорошо проходимый корневой канал (база на 1 канал; per_tooth не умножается при qty = canalCount)
	"A16.07.030.001": [
		{ id: "norm-prep1-files", materialName: "Машинные никель-титановые ротационные файлы", category: "Эндодонтия", quantityPerProcedure: 1, unitOfMeasure: "шт.", defaultUnitCostKopecks: 85000, mandatory: true, scalingMode: "per_tooth" },
		{ id: "norm-prep1-hypochlorite", materialName: "Раствор натрия гипохлорита 3% для ирригации", category: "Дезинфекция", quantityPerProcedure: 15, unitOfMeasure: "мл", defaultUnitCostKopecks: 600, mandatory: true, scalingMode: "per_canal" },
		{ id: "norm-prep1-edta", materialName: "Гель ЭДТА 17% для расширения каналов", category: "Эндодонтия", quantityPerProcedure: 0.5, unitOfMeasure: "мл", defaultUnitCostKopecks: 9000, mandatory: true, scalingMode: "per_canal" },
		{ id: "norm-prep1-paper-points", materialName: "Штифты бумажные абсорбирующие стерильные", category: "Эндодонтия", quantityPerProcedure: 3, unitOfMeasure: "шт.", defaultUnitCostKopecks: 1500, mandatory: true, scalingMode: "per_canal" },
		{ id: "norm-prep1-anesthesia", materialName: "Анестетик артикаиновый 4% форте 1:100000", category: "Анестезия", quantityPerProcedure: 1, unitOfMeasure: "карп.", defaultUnitCostKopecks: 19500, mandatory: true, scalingMode: "per_tooth", lotTrackingRequired: true },
	],

	// A16.07.030.002: плохо проходимый корневой канал (база на 1 канал)
	"A16.07.030.002": [
		{ id: "norm-prep2-files", materialName: "Машинные никель-титановые ротационные файлы", category: "Эндодонтия", quantityPerProcedure: 1, unitOfMeasure: "шт.", defaultUnitCostKopecks: 85000, mandatory: true, scalingMode: "per_tooth" },
		{ id: "norm-prep2-hypochlorite", materialName: "Раствор натрия гипохлорита 3% для ирригации", category: "Дезинфекция", quantityPerProcedure: 15, unitOfMeasure: "мл", defaultUnitCostKopecks: 600, mandatory: true, scalingMode: "per_canal" },
		{ id: "norm-prep2-edta", materialName: "Гель ЭДТА 17% для расширения каналов", category: "Эндодонтия", quantityPerProcedure: 0.5, unitOfMeasure: "мл", defaultUnitCostKopecks: 9000, mandatory: true, scalingMode: "per_canal" },
		{ id: "norm-prep2-paper-points", materialName: "Штифты бумажные абсорбирующие стерильные", category: "Эндодонтия", quantityPerProcedure: 3, unitOfMeasure: "шт.", defaultUnitCostKopecks: 1500, mandatory: true, scalingMode: "per_canal" },
		{ id: "norm-prep2-anesthesia", materialName: "Анестетик артикаиновый 4% форте 1:100000", category: "Анестезия", quantityPerProcedure: 1, unitOfMeasure: "карп.", defaultUnitCostKopecks: 19500, mandatory: true, scalingMode: "per_tooth", lotTrackingRequired: true },
	],

	// A16.07.030.003: временное пломбирование лекарственным препаратом корневого канала (Ca(OH)2)
	"A16.07.030.003": ENDO_CAOH2_MEDICATION_NORMS,
};
