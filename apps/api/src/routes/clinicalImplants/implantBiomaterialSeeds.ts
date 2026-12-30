/**
 * Семена хирургических биоматериалов (костные графты, мембраны, швы)
 * для складского модуля клиники (демо-контур DENTE_DEMO_SHOWCASE).
 * Цены не зашиваются — реальная себестоимость приходит из приходной накладной (unitCostKopecks: 0n).
 */
export interface CanonicalImplantWarehouseSeed {
	readonly name: string;
	readonly category: string;
	readonly unit: string;
	readonly stockQuantity: string;
	readonly currentQty: string;
	readonly unitCostKopecks: bigint;
	readonly pricePerUnitKopecks: bigint;
	readonly sku: string;
	readonly barcode: string;
	readonly lotNumber: string;
	readonly expirationDate: string;
	readonly notes: string;
}

export const CANONICAL_BIOMATERIAL_SEEDS: readonly CanonicalImplantWarehouseSeed[] = [
	{
		name: "Костный графт (ксенографт, гранулы 0.5 г, 0.25–1 мм)",
		category: "Хирургия",
		unit: "упак.",
		stockQuantity: "8.000",
		currentQty: "8.000",
		unitCostKopecks: 0n,
		pricePerUnitKopecks: 0n,
		sku: "GRAFT-XENO-05",
		barcode: "010761214000551110GR-892121SN-339182",
		lotNumber: "GR-8921",
		expirationDate: "2028-06-30",
		notes: "Ксеногенный костнопластический графт, мелкая грануляция 0.25–1 мм",
	},
	{
		name: "Коллагеновая барьерная мембрана (16×22 мм)",
		category: "Хирургия",
		unit: "упак.",
		stockQuantity: "5.000",
		currentQty: "5.000",
		unitCostKopecks: 0n,
		pricePerUnitKopecks: 0n,
		sku: "MEMB-COLL-1622",
		barcode: "010761214000882210MB-331021SN-559281",
		lotNumber: "MB-3310",
		expirationDate: "2028-08-31",
		notes: "Биорезорбируемая барьерная коллагеновая мембрана 16×22 мм",
	},
	{
		name: "Шовный материал полиглактин 4-0 (рассасывающийся с иглой 19 мм)",
		category: "Расходные материалы",
		unit: "шт.",
		stockQuantity: "20.000",
		currentQty: "20.000",
		unitCostKopecks: 0n,
		pricePerUnitKopecks: 0n,
		sku: "SUTURE-PGLA-40",
		barcode: "010501014000773310ST-202621SN-901823",
		lotNumber: "ST-2026",
		expirationDate: "2027-12-31",
		notes: "Плетёный синтетический рассасывающийся шовный материал полиглактин 4-0",
	},
];
