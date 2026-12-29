/**
 * radiologyPriceFallback.ts — FALLBACK_UNTIL_PRICEBOOK
 *
 * FALLBACK_UNTIL_PRICEBOOK: единый помеченный модуль-фолбэк с зашитыми ценами
 * радиологических/имплантологических/эндодонтических позиций.
 *
 * ИСТИНА — прайс-лист PostgreSQL 18 (GET /api/pricelist, см. components/catalog/pricelist/
 * pricelistCatalogStorage.ts, resolveRadiologyPrice в radiologyPriceSource.ts).
 * Значения ниже доступны СТРОГО в демо-режиме (`isDemoShowcaseMode()`); в боевом режиме
 * без активной позиции прайс-листа функции возвращают `null`, не подставляя цены с потолка.
 * Ключи марок (`ImplantBrandKey`) сохранены для совместимости паспортов и спецификаций.
 * Все деньги — целочисленные копейки через rublesToKopecks из @dental/shared.
 */

import { rublesToKopecks } from "@dental/shared";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import type { ImplantBrandKey } from "./implantSafetyEngine";

const DEMO_CBCT_RUB = 3500;
const DEMO_RVG_RUB = 450;

const DEMO_IMPLANT_PRICES_RUB: Readonly<Record<ImplantBrandKey, number>> = {
	straumann: 48000,
	nobel_biocare: 45000,
	osstem: 24000,
	dentium: 26000,
	mis: 22000,
};

const DEMO_IMPLANT_FIXTURE_PRICES_KOPECKS: Readonly<Record<ImplantBrandKey, number>> = {
	straumann: 3850000,
	nobel_biocare: 3950000,
	osstem: 1850000,
	dentium: 1900000,
	mis: 1950000,
};

const DEMO_IMPLANT_GENERIC_RUB = 25000;
const DEMO_HEALING_ABUTMENT_STAGE_RUB = 5500;

const DEMO_SINUS_LIFT_OPEN_RUB = 32000;
const DEMO_SINUS_LIFT_CLOSED_RUB = 18000;
const DEMO_BONE_GRAFT_RUB = 18000;
const DEMO_BONE_GRAFT_SMALL_RUB = 15000;
const DEMO_GBR_RUB = 16000;

const DEMO_ENDO_COFFERDAM_RUB = 800;
const DEMO_ENDO_CANAL_PREP_MILD_RUB = 2500;
const DEMO_ENDO_CANAL_PREP_MODERATE_RUB = 2800;
const DEMO_ENDO_CANAL_PREP_SEVERE_RUB = 3200;
const DEMO_ENDO_OBTURATION_MILD_RUB = 2200;
const DEMO_ENDO_OBTURATION_SEVERE_RUB = 2600;
const DEMO_ENDO_BUILDUP_RUB = 4500;

const DEMO_SURGICAL_GUIDE_LAB_RUB = 7500;

const DEMO_HEALING_ABUTMENT_PRICES_KOPECKS: Readonly<Record<ImplantBrandKey, number>> = {
	straumann: 650000,
	nobel_biocare: 650000,
	osstem: 350000,
	dentium: 350000,
	mis: 350000,
};

const DEMO_PROSTHETIC_ABUTMENT_PRICES_KOPECKS: Readonly<Record<ImplantBrandKey, number>> = {
	straumann: 1250000,
	nobel_biocare: 1200000,
	osstem: 750000,
	dentium: 750000,
	mis: 700000,
};

function demoPriceOrNull(amount: number | undefined): number | null {
	return isDemoShowcaseMode() && typeof amount === "number" && Number.isFinite(amount)
		? amount
		: null;
}

function readBrandPrice(
	prices: Readonly<Record<ImplantBrandKey, number>>,
	brand: ImplantBrandKey,
): number | null {
	return demoPriceOrNull(Object.hasOwn(prices, brand) ? prices[brand] : undefined);
}

export function getFallbackCbctRub(): number | null {
	return demoPriceOrNull(DEMO_CBCT_RUB);
}

export function getFallbackRvgRub(): number | null {
	return demoPriceOrNull(DEMO_RVG_RUB);
}

export function getFallbackImplantPriceRub(brand: ImplantBrandKey): number | null {
	return readBrandPrice(DEMO_IMPLANT_PRICES_RUB, brand);
}

export function getFallbackImplantFixturePriceKopecks(brand: ImplantBrandKey): number | null {
	return readBrandPrice(DEMO_IMPLANT_FIXTURE_PRICES_KOPECKS, brand);
}

export function getFallbackImplantGenericRub(): number | null {
	return demoPriceOrNull(DEMO_IMPLANT_GENERIC_RUB);
}

export function getFallbackHealingAbutmentStageRub(): number | null {
	return demoPriceOrNull(DEMO_HEALING_ABUTMENT_STAGE_RUB);
}

export function getFallbackSinusLiftOpenRub(): number | null {
	return demoPriceOrNull(DEMO_SINUS_LIFT_OPEN_RUB);
}

export function getFallbackSinusLiftClosedRub(): number | null {
	return demoPriceOrNull(DEMO_SINUS_LIFT_CLOSED_RUB);
}

export function getFallbackBoneGraftRub(): number | null {
	return demoPriceOrNull(DEMO_BONE_GRAFT_RUB);
}

export function getFallbackBoneGraftSmallRub(): number | null {
	return demoPriceOrNull(DEMO_BONE_GRAFT_SMALL_RUB);
}

export function getFallbackGbrRub(): number | null {
	return demoPriceOrNull(DEMO_GBR_RUB);
}

export function getFallbackEndoCofferdamRub(): number | null {
	return demoPriceOrNull(DEMO_ENDO_COFFERDAM_RUB);
}

export function getFallbackEndoCanalPrepRub(
	riskTier: "mild" | "moderate" | "severe",
): number | null {
	if (riskTier === "severe") return demoPriceOrNull(DEMO_ENDO_CANAL_PREP_SEVERE_RUB);
	if (riskTier === "moderate") return demoPriceOrNull(DEMO_ENDO_CANAL_PREP_MODERATE_RUB);
	return demoPriceOrNull(DEMO_ENDO_CANAL_PREP_MILD_RUB);
}

export function getFallbackEndoObturationRub(riskTier: "mild" | "severe"): number | null {
	return demoPriceOrNull(
		riskTier === "severe" ? DEMO_ENDO_OBTURATION_SEVERE_RUB : DEMO_ENDO_OBTURATION_MILD_RUB,
	);
}

export function getFallbackEndoBuildupRub(): number | null {
	return demoPriceOrNull(DEMO_ENDO_BUILDUP_RUB);
}

export function getFallbackSurgicalGuideLabRub(): number | null {
	return demoPriceOrNull(DEMO_SURGICAL_GUIDE_LAB_RUB);
}

export function getFallbackHealingAbutmentPriceKopecks(brand: ImplantBrandKey): number | null {
	return readBrandPrice(DEMO_HEALING_ABUTMENT_PRICES_KOPECKS, brand);
}

export function getFallbackProstheticAbutmentPriceKopecks(brand: ImplantBrandKey): number | null {
	return readBrandPrice(DEMO_PROSTHETIC_ABUTMENT_PRICES_KOPECKS, brand);
}

/** Целочисленные копейки из рублей (ROT-030: без float-умножений). */
export function fallbackRubToKopecks(rub: number): number {
	return rublesToKopecks(rub);
}
