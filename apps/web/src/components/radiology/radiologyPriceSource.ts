/**
 * radiologyPriceSource.ts — источник цен радиологических мостов из прайс-листа PG18.
 *
 * ИСТИНА — прайс-лист PostgreSQL 18 через существующий API GET /api/pricelist
 * (fetchPricelistFromBackend в components/catalog/pricelist/pricelistCatalogStorage.ts,
 * который также кладёт результат в localStorage-кэш). Здесь — синхронный резолвер
 * по коду 804н над этим кэшем + асинхронный прогрев кэша с бэкенда.
 * Если активной позиции с кодом нет — используется помеченный фолбэк
 * radiologyPriceFallback.ts (FALLBACK_UNTIL_PRICEBOOK).
 *
 * Все деньги — целочисленные копейки (ROT-030, money.ts @dental/shared).
 */

import { kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import {
	fetchPricelistFromBackend,
	loadStoredCanonicalPricelist,
} from "../catalog/pricelist/pricelistCatalogStorage";
import { clientLogger } from "../../services/logging/clientLogger";

export interface ResolvedRadiologyPrice {
	/** Цена в копейках (BIGINT-совместимое целое) или null, если позиции нет в прайсе вне демо-режима. */
	readonly priceKopecks: number | null;
	/** Цена в рублях, целое число (для отображения в ₽) или null. */
	readonly priceRub: number | null;
	/** true — цена пришла из прайс-листа PG18, false — демо-фолбэк или отсутствие цены. */
	readonly fromPricelist: boolean;
}

function findPricelistKopecks(
	code804n: string,
	organizationId?: string | null,
): number | null {
	const items = loadStoredCanonicalPricelist(organizationId);
	for (const item of items) {
		if (!item.isActive) continue;
		const codes = [item.code, item.serviceCode, item.code804n, item.regulatoryCode, item.statutoryCode];
		if (codes.includes(code804n)) {
			return Math.round(item.priceKopecks);
		}
	}
	return null;
}

/**
 * Синхронное разрешение цены по коду: сначала localStorage-кэш прайс-листа
 * (наполняется студией прейскуранта и прогревом ниже), затем демо-фолбэк
 * строго в `isDemoShowcaseMode()`, иначе честный `null`.
 */
export function resolveRadiologyPrice(
	code804n: string,
	fallbackRub: number | null,
	organizationId?: string | null,
): ResolvedRadiologyPrice {
	const fromBook = findPricelistKopecks(code804n, organizationId);
	if (fromBook !== null && fromBook > 0) {
		return { priceKopecks: fromBook, priceRub: kopecksToRubles(fromBook), fromPricelist: true };
	}
	if (fallbackRub !== null && isDemoShowcaseMode()) {
		return {
			priceKopecks: rublesToKopecks(fallbackRub),
			priceRub: fallbackRub,
			fromPricelist: false,
		};
	}
	return {
		priceKopecks: null,
		priceRub: null,
		fromPricelist: false,
	};
}

/** Копейки из рублей с Integer-гарантией (ROT-030). */
export function rubPriceToKopecks(rub: number): number {
	return rublesToKopecks(rub);
}

/** Внутренняя монетарная арифметика мостов — только в копейках. */
export function sumKopecks(parts: readonly number[]): bigint {
	return BigInt(parts.reduce((acc, k) => acc + k, 0));
}

let isWarmupInFlight = false;

/**
 * Асинхронный прогрев: тянет актуальный прайс-лист с PG18-бэкенда и обновляет
 * localStorage-кэш. Вызывать один раз при монтировании радиологического модуля.
 */
export async function warmRadiologyPriceCache(
	organizationId?: string | null,
): Promise<void> {
	if (typeof window === "undefined" || isWarmupInFlight) return;
	isWarmupInFlight = true;
	try {
		await fetchPricelistFromBackend(undefined, organizationId);
	} catch (err: unknown) {
		clientLogger.warn("[radiologyPriceSource] Pricelist warmup failed, using cache/fallback", err, {
			module: "radiologyPriceSource",
		});
	} finally {
		isWarmupInFlight = false;
	}
}
