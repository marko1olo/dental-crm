import type { DentalSpecialty, ServiceCategory } from "../index.js";
export {
	findOrder804nCode,
	isOrder804nCode as isStatutory804nCode,
	normalize804nCode as normalizeStatutoryCode,
} from "./order804n/order804nCodeValidation.js";

export type MatchConfidenceKind =
	| "exact_code"
	| "high_keyword"
	| "medium_keyword"
	| "low_keyword"
	| "fallback";

export interface NomenclatureMatchResult {
	readonly code804n: string;
	readonly statutoryTitle804n: string;
	readonly category: ServiceCategory;
	readonly specialty: DentalSpecialty;
	readonly confidence: number; // 0..1
	readonly confidenceKind: MatchConfidenceKind;
	readonly cleanedTitle: string;
	readonly matchedKeywords: readonly string[];
}
