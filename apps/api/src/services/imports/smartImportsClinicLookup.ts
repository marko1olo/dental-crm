/**
 * Legacy barrel shim preserving compatibility for remaining smartImports* callers until M5-Cleanup.
 */
export {
	addPublicLookupTarget,
	buildClinicPublicLookup,
	buildClinicSuggestionFromFields,
	buildManualClinicPublicLookupSuggestion,
	buildPublicLookupTargets,
	dadataNestedObject,
	dadataObject,
	dadataString,
	dadataToken,
	encoded,
	fetchDadataClinicSuggestions,
	mapDadataPartySuggestion,
	publicLookupDigits,
	publicLookupLabeledDigits,
	publicLookupSafeQuery,
	uniqueClinicPublicLookupSuggestions,
	type DadataObject,
} from "../clinicPublicLookupService.js";
