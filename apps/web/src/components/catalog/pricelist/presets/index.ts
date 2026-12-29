/**
 * DENTE Dental CRM — Clinical Service Catalog & Nomenclature Presets
 *
 * Layer 5: Presets Barrel & Canonical Presets Assembly
 */

import { SHARED_BASELINE_WEB_SERVICES } from "@dental/shared";
import {
	ANESTHESIA_STATUTORY_PRESETS,
	CONSULTATION_STATUTORY_PRESETS,
	PACKAGE_STATUTORY_PRESETS,
	PEDIATRIC_STATUTORY_PRESETS,
	RADIOLOGY_STATUTORY_PRESETS,
} from "./diagnosticPediatricPresets";
import {
	ORTHODONTIC_STATUTORY_PRESETS,
	ORTHOPEDIC_STATUTORY_PRESETS,
} from "./orthoProstheticPresets";
import {
	SURGERY_STATUTORY_PRESETS,
} from "./surgeryImplantPresets";
import {
	HYGIENE_STATUTORY_PRESETS,
	THERAPY_STATUTORY_PRESETS,
} from "./therapyPresets";
import type { ServicePricelistItem } from "./types";

export * from "./constants";
export * from "./diagnosticPediatricPresets";
export * from "./orthoProstheticPresets";
export * from "./presetMatcher";
export * from "./surgeryImplantPresets";
export * from "./therapyPresets";
export type * from "./types";

/**
 * Canonical Presets of Clinical Service Nomenclature for Dental Practices (50 canonical presets)
 * Assembled with 100% byte-for-byte and section parity.
 */
export const CANONICAL_SERVICE_PRESETS: readonly ServicePricelistItem[] = [
	// 1. КОНСУЛЬТАЦИИ И ОСМОТРЫ (B01.065)
	...CONSULTATION_STATUTORY_PRESETS,
	// 2. ТЕРАПИЯ И ЭНДОДОНТИЯ (A16.07)
	...THERAPY_STATUTORY_PRESETS,
	// 3. ХИРУРГИЯ И ИМПЛАНТАЦИЯ (A16.07)
	...SURGERY_STATUTORY_PRESETS,
	// 4. ОРТОПЕДИЯ И ПРОТЕЗИРОВАНИЕ (A16.07)
	...ORTHOPEDIC_STATUTORY_PRESETS,
	// 5. ОРТОДОНТИЯ (A16.07)
	...ORTHODONTIC_STATUTORY_PRESETS,
	// 6. ДЕТСКАЯ СТОМАТОЛОГИЯ (A16.07 / B01.065)
	...PEDIATRIC_STATUTORY_PRESETS,
	// 7. ДИАГНОСТИКА И РЕНТГЕН (A06.07)
	...RADIOLOGY_STATUTORY_PRESETS,
	// 8. ГИГИЕНА И ПРОФИЛАКТИКА (A16.07 / A11.07)
	...HYGIENE_STATUTORY_PRESETS,
	// 9. АНЕСТЕЗИОЛОГИЯ (B01.003.004)
	...ANESTHESIA_STATUTORY_PRESETS,
	// 10. ВНУТРИКЛИНИЧЕСКИЕ ПАКЕТЫ И УСЛУГИ (СВОБОДА КЛИНИКИ — MANDATE 8E)
	...PACKAGE_STATUTORY_PRESETS,
];

/** Backwards-compatible alias */
export const STATUTORY_ORDER_804N_PRESETS = CANONICAL_SERVICE_PRESETS;

/**
 * Baseline Pricelist (34 canonical services) — single source of truth from `@dental/shared`.
 * Assembled in canonical numeric order (`srv-base-01` to `srv-base-34`), 0 duplicate IDs/codes.
 */
export const BASELINE_PRICELIST_SERVICES: readonly ServicePricelistItem[] =
	SHARED_BASELINE_WEB_SERVICES;

/** Backwards-compatible alias */
export const BASELINE_804N_PRICELIST_SERVICES = BASELINE_PRICELIST_SERVICES;
