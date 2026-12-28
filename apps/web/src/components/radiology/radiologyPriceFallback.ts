/**
 * radiologyPriceFallback.ts — FALLBACK_UNTIL_PRICEBOOK
 *
 * FALLBACK_UNTIL_PRICEBOOK: единый помеченный модуль-фолбэк с зашитыми ценами
 * радиологических/имплантологических/эндодонтических позиций.
 *
 * ИСТИНА — прайс-лист PostgreSQL 18 (GET /api/pricelist, см. components/catalog/pricelist/
 * pricelistCatalogStorage.ts, resolveRadiologyPrice в radiologyPriceSource.ts).
 * Значения ниже используются ТОЛЬКО пока в прайс-листе нет активной позиции
 * с соответствующим кодом 804н. Все деньги — целочисленные копейки через
 * rublesToKopecks из @dental/shared (ROT-030: бан *Rub float в новых правках).
 *
 * Компромисс зафиксирован в отчёте L1: гниль «цен с потолка» собрана здесь
 * вместо россыпи по 5+ файлам; при наполнении прайс-листа позиции удаляются
 * из этого модуля (или он целиком уходит в утиль).
 */

import { rublesToKopecks } from "@dental/shared";
import type { ImplantBrandKey } from "./implantSafetyEngine";

/** КЛКТ A06.07.013 — 3500 ₽ (SSOT: radiologyCatalog / pricelistCatalogPresets). */
export const FALLBACK_CBCT_RUB = 3500;

/** Прицельный снимок визиографа A06.07.012 (радиовизиография) — 450 ₽ (45000 коп, VisiographHotFolderToast). */
export const FALLBACK_RVG_RUB = 450;

/** Внутрикостная дентальная имплантация A16.07.054(.001) — цена хирургического этапа (услуга + имплантат).
 * Отличие от FALLBACK_IMPLANT_FIXTURE_PRICES_KOPECKS (напр. 48 000 ₽ vs 38 500 ₽ = 9 500 ₽ для straumann)
 * отражает стоимость хирургического этапа поверх одного имплантата. */
export const FALLBACK_IMPLANT_PRICES_RUB: Record<ImplantBrandKey, number> = {
	straumann: 48000,
	nobel_biocare: 45000,
	osstem: 24000,
	dentium: 26000,
	mis: 22000,
};

/** FALLBACK_UNTIL_PRICEBOOK: базовая цена самого имплантата (без хирургического этапа,
 * единый источник для implantLibrary, implantSafetyEngine и implantClinicalGeometry). */
export const FALLBACK_IMPLANT_FIXTURE_PRICES_KOPECKS: Record<ImplantBrandKey, number> = {
	straumann: 3850000,
	nobel_biocare: 3950000,
	osstem: 1850000,
	dentium: 1900000,
	mis: 1950000,
};

/** Имплантация — нейтральный потолок, если бренд неизвестен (implantPlanBuilder). */
export const FALLBACK_IMPLANT_GENERIC_RUB = 25000;

/** Формирователь десны (хирургический этап) A16.07.054.002 — 5500 ₽. */
export const FALLBACK_HEALING_ABUTMENT_STAGE_RUB = 5500;

/** Синус-лифтинг / костная пластика (implantFinanceBridge). */
export const FALLBACK_SINUS_LIFT_OPEN_RUB = 32000;
export const FALLBACK_SINUS_LIFT_CLOSED_RUB = 18000;
export const FALLBACK_BONE_GRAFT_RUB = 18000;
export const FALLBACK_BONE_GRAFT_SMALL_RUB = 15000;
export const FALLBACK_GBR_RUB = 16000;

/** Эндодонтия (endoClinicalIntegrationBridge, коды 804н в мосте). */
export const FALLBACK_ENDO_COFFERDAM_RUB = 800;
export const FALLBACK_ENDO_CANAL_PREP_MILD_RUB = 2500;
export const FALLBACK_ENDO_CANAL_PREP_MODERATE_RUB = 2800;
export const FALLBACK_ENDO_CANAL_PREP_SEVERE_RUB = 3200;
export const FALLBACK_ENDO_OBTURATION_MILD_RUB = 2200;
export const FALLBACK_ENDO_OBTURATION_SEVERE_RUB = 2600;
export const FALLBACK_ENDO_BUILDUP_RUB = 4500;

/** ЗТЛ: хирургический навигационный шаблон по КЛКТ (cbctReportGenerator) — 7500 ₽. */
export const FALLBACK_SURGICAL_GUIDE_LAB_RUB = 7500;

/** Формирователи десны / абатменты по брендам (implantSafetyEngine). */
export const FALLBACK_HEALING_ABUTMENT_PRICES_KOPECKS: Record<ImplantBrandKey, number> = {
	straumann: 650000,
	nobel_biocare: 650000,
	osstem: 350000,
	dentium: 350000,
	mis: 350000,
};

export const FALLBACK_PROSTHETIC_ABUTMENT_PRICES_KOPECKS: Record<ImplantBrandKey, number> = {
	straumann: 1250000,
	nobel_biocare: 1200000,
	osstem: 750000,
	dentium: 750000,
	mis: 700000,
};

/** Целочисленные копейки из рублей (ROT-030: без float-умножений). */
export function fallbackRubToKopecks(rub: number): number {
	return rublesToKopecks(rub);
}
