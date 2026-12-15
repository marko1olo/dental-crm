import type {
	MigrationColumnMapping,
	MigrationTargetField,
} from "@dental/shared";
import {
	normalizeCanonicalSurfaces,
	normalizeDentalIcd10Code,
} from "@dental/shared";
import {
	isValidInnRu,
	isValidPassportRu,
	isValidSnils,
} from "../columnProfile.js";
import { stripRtfToText } from "../formats/rtfStripper.js";
import {
	convertToothFormula,
	isNullToken,
	normalizeToothCode,
	truncateForMessage,
} from "../valueNormalize.js";
import type {
	ApplyParsedField,
	ToothNotationInput,
} from "./rowTransformTypes.js";

export function dispatchClinicalOrIdentityField(params: {
	field: MigrationTargetField;
	column: MigrationColumnMapping;
	rawValue: string;
	toothNotation: ToothNotationInput;
	values: Record<string, unknown>;
	apply: ApplyParsedField;
}): boolean {
	const { field, column, rawValue, toothNotation, values, apply } = params;
	switch (field) {
		case "toothState.toothCode":
		case "visit.toothCode":
		case "treatmentPlan.toothCode":
		case "invoice.toothCode":
		case "imagingStudy.toothCode":
			apply(
				field,
				column.sourceColumn,
				rawValue,
				normalizeToothCode(rawValue, toothNotation),
				column.decidedBy,
				column.confidence,
			);
			return true;

		case "toothState.surfaces": {
			const trimmed = rawValue.trim();
			if (trimmed === "" || isNullToken(trimmed)) return true;
			const parsedSurfaces = normalizeCanonicalSurfaces(trimmed);
			apply(
				field,
				column.sourceColumn,
				rawValue,
				{
					value: parsedSurfaces,
					issue:
						parsedSurfaces.length > 0
							? null
							: `Поверхности «${truncateForMessage(trimmed)}» не распознаны.`,
					transforms: ["tooth:surfaces"],
					confidence: parsedSurfaces.length > 0 ? 0.96 : 0,
				},
				column.decidedBy,
				column.confidence,
			);
			return true;
		}

		case "visit.icd10Code":
		case "treatmentPlan.diagnosisIcd10":
		case "toothState.icd10Code": {
			const trimmed = rawValue.trim();
			if (trimmed === "" || isNullToken(trimmed)) return true;
			const icd = normalizeDentalIcd10Code(trimmed);
			apply(
				field,
				column.sourceColumn,
				rawValue,
				{
					value: icd,
					issue: icd ? null : `Код МКБ-10 «${truncateForMessage(trimmed)}» не распознан.`,
					transforms: ["clinical:icd10"],
					confidence: icd ? 0.96 : 0,
				},
				column.decidedBy,
				column.confidence,
			);
			return true;
		}

		case "toothState.formulaBlob": {
			const plain = stripRtfToText(rawValue);
			if (!plain) return true;
			const converted = convertToothFormula(plain, {
				notation: toothNotation,
			});
			values.toothFormulaRecords = converted.records;
			values.toothArchScopes = converted.archScopes;
			apply(
				field,
				column.sourceColumn,
				rawValue,
				{
					value: plain,
					issue: null,
					transforms: ["clinical:formula-blob"],
					confidence: converted.records.length > 0 ? 0.92 : 0.75,
				},
				column.decidedBy,
				column.confidence,
			);
			return true;
		}

		case "patient.snils": {
			const trimmed = rawValue.trim();
			if (trimmed === "" || isNullToken(trimmed)) return true;
			const digits = trimmed.replace(/\D/g, "");
			const valid = isValidSnils(trimmed);
			apply(
				field,
				column.sourceColumn,
				rawValue,
				{
					value: valid ? digits : trimmed,
					issue: valid ? null : `СНИЛС «${truncateForMessage(trimmed)}» не прошёл контрольную сумму.`,
					transforms: ["ru:snils"],
					confidence: valid ? 0.99 : 0.55,
				},
				column.decidedBy,
				column.confidence,
			);
			return true;
		}

		case "patient.inn": {
			const trimmed = rawValue.trim();
			if (trimmed === "" || isNullToken(trimmed)) return true;
			const valid = isValidInnRu(trimmed);
			apply(
				field,
				column.sourceColumn,
				rawValue,
				{
					value: trimmed,
					issue: valid ? null : `ИНН «${truncateForMessage(trimmed)}» не прошёл проверку контрольных цифр.`,
					transforms: ["ru:inn"],
					confidence: valid ? 0.99 : 0.55,
				},
				column.decidedBy,
				column.confidence,
			);
			return true;
		}

		case "patient.passport": {
			const trimmed = rawValue.trim();
			if (trimmed === "" || isNullToken(trimmed)) return true;
			const valid = isValidPassportRu(trimmed);
			apply(
				field,
				column.sourceColumn,
				rawValue,
				{
					value: trimmed.replace(/\s+/g, " "),
					issue: valid ? null : `Паспорт «${truncateForMessage(trimmed)}» не соответствует формату СС СС НННННН.`,
					transforms: ["ru:passport"],
					confidence: valid ? 0.97 : 0.65,
				},
				column.decidedBy,
				column.confidence,
			);
			return true;
		}

		default:
			return false;
	}
}
