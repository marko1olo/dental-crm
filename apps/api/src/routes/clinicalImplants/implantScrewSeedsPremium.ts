import type { CanonicalImplantWarehouseSeed } from "./implantBiomaterialSeeds.js";

/**
 * Семена швейцарских и европейских премиальных имплантатов (Straumann, Nobel Biocare)
 * для складского модуля (демо-контур DENTE_DEMO_SHOWCASE).
 * Цены не зашиваются — реальная себестоимость приходит из приходной накладной (unitCostKopecks: 0n).
 */
export const CANONICAL_PREMIUM_IMPLANT_SEEDS: readonly CanonicalImplantWarehouseSeed[] = [
	{
		name: "Имплантат Straumann BLX Roxolid SLActive Ø3.5x10мм",
		category: "Имплантология",
		unit: "шт.",
		stockQuantity: "3.000",
		currentQty: "3.000",
		unitCostKopecks: 0n,
		pricePerUnitKopecks: 0n,
		sku: "021.2210",
		barcode: "010761314000991210ST-9011221SN-110820",
		lotNumber: "ST-90112",
		expirationDate: "2029-04-30",
		notes: "Швейцарский премиальный имплантат Straumann BLX Roxolid SLActive (RB)",
	},
	{
		name: "Имплантат Straumann BLX Roxolid SLActive Ø4.0x10мм",
		category: "Имплантология",
		unit: "шт.",
		stockQuantity: "4.000",
		currentQty: "4.000",
		unitCostKopecks: 0n,
		pricePerUnitKopecks: 0n,
		sku: "021.2310",
		barcode: "010761314000991210ST-9021421SN-110934",
		lotNumber: "ST-90214",
		expirationDate: "2029-05-31",
		notes: "Швейцарский премиальный имплантат Straumann BLX Roxolid SLActive",
	},
	{
		name: "Имплантат Nobel Biocare Parallel CC Ø3.5x10мм",
		category: "Имплантология",
		unit: "шт.",
		stockQuantity: "3.000",
		currentQty: "3.000",
		unitCostKopecks: 0n,
		pricePerUnitKopecks: 0n,
		sku: "NP-35100",
		barcode: "010733190000334410NB-4471921SN-771109",
		lotNumber: "NB-44719",
		expirationDate: "2028-08-31",
		notes: "Имплантат Nobel Biocare Conical Connection NP",
	},
	{
		name: "Имплантат Nobel Biocare Parallel CC Ø4.3x11.5мм",
		category: "Имплантология",
		unit: "шт.",
		stockQuantity: "3.000",
		currentQty: "3.000",
		unitCostKopecks: 0n,
		pricePerUnitKopecks: 0n,
		sku: "NP-35115",
		barcode: "010733190000334410NB-4482121SN-772819",
		lotNumber: "NB-44821",
		expirationDate: "2028-09-30",
		notes: "Имплантат Nobel Biocare Conical Connection (TiUnite поверхность)",
	},
];
