import type { ClinicalEstimateItem } from "./clinicalWorkflowTypes";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { extractTherapyAndEndoHeuristics } from "./diaryParserHeuristicsTherapy";
import { extractSurgeryAndDiagnosticsHeuristics } from "./diaryParserHeuristicsSurgery";

export function extractFromDiaryHeuristics(
	treatmentText: string,
	statusText: string,
	diagText: string,
	toothNumber?: number | undefined,
): ClinicalEstimateItem[] {
	// Мандат 8bi: угадывание услуг по ключевым словам с ценами из фиктивного каталога допустимо
	// только в витринном демо-режиме. В бою смета строится строго из структурированных данных
	// протокола (услуги 804н, строки лечения) — реальных данных из БД.
	if (!isDemoShowcaseMode()) return [];
	const therapyItems = extractTherapyAndEndoHeuristics(treatmentText, diagText, toothNumber);
	const surgeryItems = extractSurgeryAndDiagnosticsHeuristics(treatmentText, statusText, diagText, toothNumber);
	return [...therapyItems, ...surgeryItems];
}
