import { parseKopecks } from "@dental/shared";
import type { CabinetStockBatch } from "./clinicalWriteoffPresets.js";

export const DENTAL_CABINET_STOCK_PRESETS: readonly CabinetStockBatch[] = [
	{
		batchId: "bat_art_01",
		materialId: "mat_articaine_1_100000",
		cabinetId: "cab-01",
		cabinetNameRu: "Кабинет терапевтической стоматологии №1",
		lotNumber: "",
		expirationDate: "",
		manufactureDate: "",
		quantityAvailable: 50,
		criticalThreshold: 10,
		unitCostKopecks: parseKopecks("145.00"),
		supplierNameRu: "Дентал-Маркет",
	},
	{
		batchId: "bat_needle_01",
		materialId: "mat_dental_needle_30g",
		cabinetId: "cab-01",
		cabinetNameRu: "Кабинет терапевтической стоматологии №1",
		lotNumber: "",
		expirationDate: "",
		manufactureDate: "",
		quantityAvailable: 100,
		criticalThreshold: 20,
		unitCostKopecks: parseKopecks("12.50"),
		supplierNameRu: "МедСнаб Трейд",
	},
	{
		batchId: "bat_gloves_01",
		materialId: "mat_gloves_nitrile_m",
		cabinetId: "cab-01",
		cabinetNameRu: "Кабинет терапевтической стоматологии №1",
		lotNumber: "",
		expirationDate: "",
		manufactureDate: "",
		quantityAvailable: 80,
		criticalThreshold: 15,
		unitCostKopecks: parseKopecks("18.00"),
		supplierNameRu: "МедСнаб Трейд",
	},
];
