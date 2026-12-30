/**
 * packages/shared/src/utils/index.ts
 *
 * Central utilities barrel per Mandate 8s.
 */

export * from "./abortError.js";
export * from "./dates.js";
export * from "./patientAge.js";
export * from "./strings.js";
export * from "./snils.js";
export * from "./idGenerators.js";
export * from "./loungePrivacy.js";
export {
	validateRussianInn,
	validateRussianOgrn,
	validateRussianKpp,
} from "../finance/taxDeduction.js";
