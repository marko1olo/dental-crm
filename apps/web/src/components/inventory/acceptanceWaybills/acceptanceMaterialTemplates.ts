import type { VatRate } from "../acceptanceWaybillsTypes.js";

export interface DentalMaterialTemplate {
	readonly name: string;
	readonly category: string;
	readonly unit: string;
	readonly defaultUnitPriceKopecks: number;
	readonly vatRate: VatRate;
	readonly defaultBatchPrefix: string;
	readonly shelfLifeMonths: number;
	readonly sku: string;
	readonly barcode?: string | undefined;
}

export const CANONICAL_DENTAL_MATERIAL_TEMPLATES: readonly DentalMaterialTemplate[] = [
	{
		name: "Артикаин 4% с эпинефрином 1:100 000 (50 карпул/уп)",
		category: "Анестетики",
		unit: "упак",
		defaultUnitPriceKopecks: 540000,
		vatRate: 0,
		defaultBatchPrefix: "ART",
		shelfLifeMonths: 24,
		sku: "AN-ART-100",
		barcode: "4607001234567",
	},
	{
		name: "Композит универсальный микрогибридный, шприц 4 г (оттенок A2)",
		category: "Терапия / Композиты",
		unit: "шт",
		defaultUnitPriceKopecks: 295000,
		vatRate: 0,
		defaultBatchPrefix: "COMP",
		shelfLifeMonths: 36,
		sku: "COMP-UNIV-A2",
		barcode: "4046719001234",
	},
	{
		name: "Адгезивная система 4-го поколения (набор: праймер 8 мл + адгезив 8 мл)",
		category: "Адгезивы",
		unit: "набор",
		defaultUnitPriceKopecks: 890000,
		vatRate: 0,
		defaultBatchPrefix: "ADH",
		shelfLifeMonths: 24,
		sku: "ADH-4GEN-KIT",
		barcode: "7611234567890",
	},
	{
		name: "Эндодонтические ротационные NiTi-файлы F1–F3 (6 шт/уп)",
		category: "Эндодонтия",
		unit: "упак",
		defaultUnitPriceKopecks: 385000,
		vatRate: 0,
		defaultBatchPrefix: "ENDO",
		shelfLifeMonths: 60,
		sku: "ENDO-NITI-F13",
		barcode: "4011234567891",
	},
	{
		name: "Слюноотсосы одноразовые со съемным наконечником (100 шт/уп)",
		category: "Расходные материалы",
		unit: "упак",
		defaultUnitPriceKopecks: 38000,
		vatRate: 0,
		defaultBatchPrefix: "SLVN",
		shelfLifeMonths: 60,
		sku: "DISP-SALIV-100",
		barcode: "8001234567892",
	},
	{
		name: "Перчатки смотровые нитриловые неопудренные размер M (100 шт/уп)",
		category: "СИЗ",
		unit: "упак",
		defaultUnitPriceKopecks: 45000,
		vatRate: 20,
		defaultBatchPrefix: "GLV",
		shelfLifeMonths: 36,
		sku: "PPE-GLV-NITR-M",
		barcode: "4601234567893",
	},
];
