/**
 * diagnosisExtractor.ts — Агрегатор каталога диагнозов и извлечение из речи.
 */

import type { DiagnosisDefinition } from "../types";
import { THERAPY_DIAGNOSES } from "./therapyDictionary";
import { SURGERY_DIAGNOSES } from "./surgeryDictionary";
import { PROSTHETICS_DIAGNOSES } from "./prostheticsDictionary";
import { PERIO_DIAGNOSES } from "./perioDictionary";

export const CLINICAL_DIAGNOSES_CATALOG: DiagnosisDefinition[] = [
	...THERAPY_DIAGNOSES,
	...SURGERY_DIAGNOSES,
	...PROSTHETICS_DIAGNOSES,
	...PERIO_DIAGNOSES,
];

const SORTED_DIAGNOSIS_PATTERNS: ReadonlyArray<{
	readonly item: DiagnosisDefinition;
	readonly normPattern: string;
}> = CLINICAL_DIAGNOSES_CATALOG.flatMap((item) =>
	item.patterns.map((pattern) => ({
		item,
		normPattern: pattern.toLowerCase().replace(/ё/g, "е"),
	})),
).sort((a, b) => b.normPattern.length - a.normPattern.length);

export function extractClinicalDiagnoses(
	text: string,
): DiagnosisDefinition | null {
	if (!text) return null;
	const norm = text.toLowerCase().replace(/ё/g, "е");

	for (const { item, normPattern } of SORTED_DIAGNOSIS_PATTERNS) {
		if (norm.includes(normPattern)) {
			return item;
		}
	}
	return null;
}
