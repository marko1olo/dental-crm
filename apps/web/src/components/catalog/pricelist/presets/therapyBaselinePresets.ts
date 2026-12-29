/**
 * DENTE Dental CRM — Therapy Baseline Services Presets (SSOT)
 *
 * Delegated directly to `@dental/shared` `CANONICAL_BASELINE_PRICELIST_CATALOG`.
 */

import { getBaselineWebServicesByCategory } from "@dental/shared";
import type { ServicePricelistItem } from "./types";

export const THERAPY_BASELINE_SERVICES: readonly ServicePricelistItem[] =
	getBaselineWebServicesByCategory("therapy");

const THERAPY_PART1_IDS = new Set([
	"srv-base-01",
	"srv-base-02",
	"srv-base-03",
	"srv-base-04",
	"srv-base-05",
	"srv-base-06",
]);

export const THERAPY_BASELINE_PART1: readonly ServicePricelistItem[] =
	THERAPY_BASELINE_SERVICES.filter((item) => THERAPY_PART1_IDS.has(item.id));

export const THERAPY_BASELINE_PART2: readonly ServicePricelistItem[] =
	THERAPY_BASELINE_SERVICES.filter((item) => !THERAPY_PART1_IDS.has(item.id));
