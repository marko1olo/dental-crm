import type { WarehouseAuditItemLine } from "./warehouseAuditTypes.js";
import { computeAuditLineItem } from "./warehouseAuditTotalsCalculator.js";

export const DEFAULT_INVENTORY_ITEMS_PRESET: readonly WarehouseAuditItemLine[] = [
	computeAuditLineItem({
		itemId: "mat_articaine_100k_100", sku: "AN-ART-100", nameRu: "Артикаин 4% с эпинефрином 1:100 000 (100 карпул/уп)",
		category: "Анестетики", unitRu: "упак", okeiCode: "778", batchNumber: "LOT-2026A44",
		manufactureDate: "2024-01-10", expiryDate: "2027-12-31", storageLocationRu: "Стеллаж А-1, Полка 2",
		temperatureRegimeRu: "+15°C..+25°C", bookQuantity: 15, actualQuantity: 15, unitCostKopecks: 650000,
	}),
	computeAuditLineItem({
		itemId: "mat_articaine_100k_50", sku: "AN-ART-50", nameRu: "Артикаин 4% с адреналином 1:100 000 (50 карпул)",
		category: "Анестетики", unitRu: "упак", okeiCode: "778", batchNumber: "LOT-2024S19",
		manufactureDate: "2023-05-15", expiryDate: "2026-08-15", storageLocationRu: "Стеллаж А-1, Полка 3",
		temperatureRegimeRu: "+15°C..+25°C", bookQuantity: 8, actualQuantity: 8, unitCostKopecks: 420000,
		isWriteoffRequired: true,
	}),
	computeAuditLineItem({
		itemId: "mat_composite_uni_a2", sku: "COMP-UNI-A2", nameRu: "Микрогибридный композит, шприц 4 г, оттенок A2",
		category: "Композиты и адгезивы", unitRu: "шт", okeiCode: "796", batchNumber: "LOT-FLTK-992",
		manufactureDate: "2024-03-01", expiryDate: "2026-09-15", storageLocationRu: "Стеллаж Б-2, Сейф 1",
		temperatureRegimeRu: "+18°C..+23°C", bookQuantity: 20, actualQuantity: 22, unitCostKopecks: 285000,
	}),
	computeAuditLineItem({
		itemId: "mat_composite_nano_a3b", sku: "COMP-NANO-A3B", nameRu: "Нанокомпозит универсальный, шприц 4 г, оттенок A3B",
		category: "Композиты и адгезивы", unitRu: "шт", okeiCode: "796", batchNumber: "LOT-XTE-4410",
		manufactureDate: "2024-06-10", expiryDate: "2026-10-20", storageLocationRu: "Стеллаж Б-2, Сейф 1",
		temperatureRegimeRu: "+18°C..+23°C", bookQuantity: 12, actualQuantity: 10, unitCostKopecks: 360000,
	}),
	computeAuditLineItem({
		itemId: "mat_adhesive_uni_05", sku: "ADH-UNI-05", nameRu: "Универсальная адгезивная система, 5 мл",
		category: "Композиты и адгезивы", unitRu: "фл", okeiCode: "796", batchNumber: "LOT-SBU-811",
		manufactureDate: "2024-08-01", expiryDate: "2027-08-01", storageLocationRu: "Холодильник ХОЛ-1 (+4°C)",
		temperatureRegimeRu: "+2°C..+8°C", bookQuantity: 6, actualQuantity: 6, unitCostKopecks: 540000,
	}),
	computeAuditLineItem({
		itemId: "mat_impl_40_10", sku: "IMP-4010", nameRu: "Дентальный имплантат Ø4,0 × 10 мм",
		category: "Имплантология", unitRu: "шт", okeiCode: "796", batchNumber: "LOT-OS-5541",
		manufactureDate: "2024-02-15", expiryDate: "2029-06-30", storageLocationRu: "Сейф имплантатов С-1",
		temperatureRegimeRu: "+15°C..+25°C", bookQuantity: 10, actualQuantity: 9, unitCostKopecks: 1250000,
	}),
	computeAuditLineItem({
		itemId: "mat_bone_xeno_05g", sku: "BONE-XENO-05", nameRu: "Костнозамещающий материал (гранулы 0,5 г)",
		category: "Имплантология и хирургия", unitRu: "фл", okeiCode: "796", batchNumber: "LOT-OSS-3129",
		manufactureDate: "2024-04-12", expiryDate: "2028-04-12", storageLocationRu: "Сейф имплантатов С-1",
		temperatureRegimeRu: "+15°C..+25°C", bookQuantity: 8, actualQuantity: 8, unitCostKopecks: 1120000,
	}),
	computeAuditLineItem({
		itemId: "mat_suture_pgla_40", sku: "SUT-PGLA-40", nameRu: "Шовный материал рассасывающийся 4-0 (колющая игла 17 мм)",
		category: "Хирургия и шовный материал", unitRu: "упак", okeiCode: "778", batchNumber: "LOT-ETH-2041",
		manufactureDate: "2024-01-20", expiryDate: "2028-01-20", storageLocationRu: "Стеллаж В-1, Бокс 4",
		temperatureRegimeRu: "+15°C..+25°C", bookQuantity: 14, actualQuantity: 14, unitCostKopecks: 480000,
	}),
	computeAuditLineItem({
		itemId: "mat_alginate_453", sku: "IMP-ALG-453", nameRu: "Альгинатная оттискная масса, 453 г",
		category: "Ортопедия и слепочные массы", unitRu: "пак", okeiCode: "166", batchNumber: "LOT-ZHM-110",
		manufactureDate: "2024-05-10", expiryDate: "2027-05-10", storageLocationRu: "Стеллаж Г-3, Полка 1",
		temperatureRegimeRu: "+15°C..+25°C", bookQuantity: 18, actualQuantity: 19, unitCostKopecks: 145000,
	}),
	computeAuditLineItem({
		itemId: "mat_disinf_surfanios_5l", sku: "DS-SURF-5L", nameRu: "Концентрат для дезинфекции поверхностей, 5 л",
		category: "Дезинфекция и стерилизация", unitRu: "кан", okeiCode: "112", batchNumber: "LOT-AN-8802",
		manufactureDate: "2023-01-10", expiryDate: "2026-08-01", storageLocationRu: "Зона дезсредств Д-1",
		temperatureRegimeRu: "+5°C..+25°C", bookQuantity: 4, actualQuantity: 4, unitCostKopecks: 620000,
		isWriteoffRequired: true,
	}),
];
