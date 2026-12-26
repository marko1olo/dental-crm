/**
 * codeNormalizer.ts — Normalization of Service / Nomenclature Codes and Commercial Titles.
 * Mandate 8ap: Clean domain normalization, Cyrillic-to-Latin A/B unification.
 * Strictly <= 120 lines.
 */

import { findOrder804nCode, normalize804nCode } from "@dental/shared";
import type { NormalizedCodeExtraction } from "./matcherTypes.js";

/**
 * Normalizes a statutory code by converting Cyrillic A/B to Latin and uppercasing.
 */
export function normalizeServiceCode(rawCode: string): string {
	return normalize804nCode(rawCode);
}

/**
 * Extracts statutory nomenclature code from combined line and cleaned title if present.
 */
export function extractStatutoryCode(
	rawLine: string,
	cleanedTitle: string,
): NormalizedCodeExtraction | null {
	const match = findOrder804nCode(`${rawLine} ${cleanedTitle}`);
	if (!match) return null;

	const { rawCode, normalizedCode } = match;
	const escapedRawCode = rawCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

	let titleWithoutCode = cleanedTitle.replace(new RegExp(escapedRawCode, "i"), "").trim();
	titleWithoutCode = titleWithoutCode.replace(/^[\s\-–—:=.]+/, "").trim();

	return {
		rawCode,
		normalizedCode,
		cleanedTitleWithoutCode: titleWithoutCode,
	};
}
