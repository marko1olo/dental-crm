/**
 * Canonical facade for migration value normalizers.
 * Preserves 100% backward compatibility with all existing imports.
 */

export type {
	DateFormatHint,
	DateOrder,
	Gender,
	NormalizedDateTime,
	NormalizedName,
	NormalizedPhone,
	NormalizedValue,
} from "./normalizers/index.js";

export {
	combineNameParts,
	dateOnlyPart,
	detectDateOrder,
	fixNameCase,
	formatNormalizedDateTime,
	isNullToken,
	normalizeBooleanValue,
	normalizeDateTimeValue,
	normalizeDateValue,
	normalizeEmailValue,
	normalizeEnumValue,
	normalizeGenderValue,
	normalizeMoneyRubles,
	normalizeMoneyValue,
	normalizeNameValue,
	normalizePhoneValue,
	normalizeSignedMoneyKopecks,
	normalizeText,
	normalizeToothCode,
	normalizeToothColumnWithDisambiguation,
	storedDateTimeToUtc,
	truncateForMessage,
	convertToothFormula,
	detectTableToothNotation,
	mapFormulaStateToken,
} from "./normalizers/index.js";
