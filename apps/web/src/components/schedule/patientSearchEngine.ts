/**
 * patientSearchEngine.ts — Thin re-export facade delegating to the canonical
 * patient search SSOT (`../patients/patientSearch`).
 */

import type { PatientSearchResultItem } from "../patients/patientSearch";

export type {
	QuickPatientPrefill,
	SearchMatchHighlightPart,
	PatientSearchResultItem,
	FindPotentialDuplicatesCriteria,
	PotentialDuplicateItem,
} from "../patients/patientSearch";

export type QuickPatientSearchResult = PatientSearchResultItem;

export {
	findPotentialDuplicates,
	highlightSearchMatches,
	parseSearchQueryForQuickPatient,
	searchPatientsQuick,
} from "../patients/patientSearch";
