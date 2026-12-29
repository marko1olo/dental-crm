import { SHARED_BASELINE_API_SERVICES } from "@dental/shared";
import type { Baseline804nServiceDefinition } from "./types.js";

/**
 * 4. БАЗОВЫЙ ПРЕЙСКУРАНТ РФ (ПРИКАЗ 804Н) — ЕДИНЫЙ SSOT ИЗ `@dental/shared`
 * (34 эталонные услуги, 0 дублей кодов, полная синхронизация API ⇄ Web).
 */
export const BASELINE_804N_PRICELIST_SERVICES: readonly Baseline804nServiceDefinition[] =
	SHARED_BASELINE_API_SERVICES;

