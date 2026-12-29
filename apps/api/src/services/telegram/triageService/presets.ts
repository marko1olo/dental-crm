/**
 * presets.ts
 *
 * Layer 0: Clinical standards and price catalogs for dental triage.
 */

import type {
	CariesPreset,
	CrownTypePreset,
	ImplantSystemPreset,
	WhiteningPreset,
} from "./types.js";

// Каталог имплантационных систем (проверенные клинические стандарты РФ)
export const IMPLANT_PRESETS: ImplantSystemPreset[] = [
	{
		code: "osstem",
		brand: "Имплантат стандарт-класса",
		country: "Южная Корея",
		priceRub: 35000,
		warrantyYears: "По договору (клиника и производитель)",
	},
	{
		code: "dentium",
		brand: "Имплантат комфорт-класса",
		country: "Южная Корея",
		priceRub: 38000,
		warrantyYears: "По договору (клиника и производитель)",
	},
	{
		code: "straumann",
		brand: "Имплантат премиум-класса",
		country: "Швейцария",
		priceRub: 65000,
		warrantyYears: "По договору (клиника и производитель)",
	},
];

// Каталог ортопедических коронок на имплант / зуб
export const CROWN_PRESETS: CrownTypePreset[] = [
	{
		code: "zirconia",
		name: "Многослойный диоксид циркония",
		priceRub: 32000,
		aestheticRating: 5,
	},
	{
		code: "emax",
		name: "Прессованная безметалловая керамика",
		priceRub: 35000,
		aestheticRating: 5,
	},
	{
		code: "metal_ceramic",
		name: "Металлокерамика (стандарт)",
		priceRub: 18000,
		aestheticRating: 3,
	},
];

// Каталог терапевтического лечения кариеса
export const CARIES_PRESETS: CariesPreset[] = [
	{
		code: "medium",
		label: "Средний кариес (светоотверждаемый композит)",
		priceRub: 5500,
	},
	{
		code: "deep",
		label: "Глубокий кариес с лечебной прокладкой",
		priceRub: 7200,
	},
	{
		code: "aesthetic_front",
		label: "Художественная реставрация переднего зуба",
		priceRub: 9500,
	},
];

// Каталог отбеливания
export const WHITENING_PRESETS: WhiteningPreset[] = [
	{
		code: "flash",
		label: "Холодное светодиодное отбеливание",
		priceRub: 28000,
	},
	{
		code: "zoom4",
		label: "Аппаратное фотоотбеливание (до 8 тонов)",
		priceRub: 34000,
	},
	{
		code: "home_kit",
		label: "Домашнее отбеливание с индивидуальными капами",
		priceRub: 14000,
	},
];

export function findImplantPreset(code: string): ImplantSystemPreset {
	const fallback = IMPLANT_PRESETS[0];
	if (!fallback) {
		throw new Error("IMPLANT_PRESETS catalog is empty");
	}
	return IMPLANT_PRESETS.find((p) => p.code === code) ?? fallback;
}

export function findCrownPreset(code: string): CrownTypePreset {
	const fallback = CROWN_PRESETS[0];
	if (!fallback) {
		throw new Error("CROWN_PRESETS catalog is empty");
	}
	return CROWN_PRESETS.find((c) => c.code === code) ?? fallback;
}

export function findCariesPreset(code: string): CariesPreset | undefined {
	return CARIES_PRESETS.find((c) => c.code === code);
}

export function findWhiteningPreset(code: string): WhiteningPreset | undefined {
	return WHITENING_PRESETS.find((w) => w.code === code);
}
