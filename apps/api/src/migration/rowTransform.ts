import type {
	MigrationColumnMapping,
	MigrationFieldLineage,
	MigrationTargetField,
} from "@dental/shared";
import { MIGRATION_MAX_ROW_CHARS } from "@dental/shared";
import {
	collectMissingRequiredFieldIssues,
	domainRuleIssues,
	evaluateRowConfidence,
	isRequiredField,
} from "./rowTransformModules/rowDomainRules.pure.js";
import { dispatchMappedField } from "./rowTransformModules/rowFieldDispatcher.pure.js";
import {
	CONCATENATED_FIELDS,
	fieldName,
	lineageSourceValue,
} from "./rowTransformModules/rowTransformSynonyms.js";
import type {
	ApplyParsedField,
	RowIssue,
	TransformedRow,
	TransformRowInput,
} from "./rowTransformModules/rowTransformTypes.js";
import {
	combineNameParts,
	isNullToken,
	type NormalizedValue,
} from "./valueNormalize.js";

export type {
	RowIssue,
	TransformedRow,
	TransformRowInput,
} from "./rowTransformModules/rowTransformTypes.js";
export { latestCalendarDateOnEarth } from "./rowTransformModules/rowTransformSynonyms.js";

/**
 * Превращение исходной строки в значения нашей модели с lineage и карантином.
 */
export function transformRow(input: TransformRowInput): TransformedRow {
	const values: Record<string, unknown> = {};
	const lineage: MigrationFieldLineage[] = [];
	const issues: RowIssue[] = [];
	let minConfidence = 1;

	const columnIndex = new Map(
		input.columns.map((column, index) => [column, index]),
	);

	const totalLength = input.row.reduce((sum, cell) => sum + cell.length, 0);
	if (totalLength > MIGRATION_MAX_ROW_CHARS) {
		issues.push({
			reason: "row_too_large",
			blocking: true,
			fieldPath: null,
			message: `Строка занимает ${totalLength} символов при пределе ${MIGRATION_MAX_ROW_CHARS}. Обычно причина — неверный разделитель, из-за которого в одну строку попал весь файл.`,
			suggestedFix:
				"Проверьте разделитель и кодировку источника, затем повторите разбор.",
		});
		return {
			entityKind: input.entityKind,
			values,
			lineage,
			issues,
			confidence: 0,
		};
	}

	const apply: ApplyParsedField = <T>(
		targetField: MigrationTargetField,
		sourceColumn: string,
		rawValue: string,
		parsed: NormalizedValue<T>,
		decidedBy: MigrationColumnMapping["decidedBy"],
		mappingConfidence: number,
		transform: (value: T) => unknown = (value) => value,
	): void => {
		const key = fieldName(targetField);

		if (parsed.issue) {
			const blocking = isRequiredField(input.entityKind, targetField);
			issues.push({
				reason: parsed.issue.includes("кодировк")
					? "encoding_damage"
					: "unparsable_value",
				blocking,
				fieldPath: key,
				message: `Колонка «${sourceColumn}»: ${parsed.issue}`,
				suggestedFix: blocking
					? "Исправьте значение в источнике и повторите перенос этой строки из карантина."
					: "Поле оставлено пустым; остальные данные строки перенесены.",
			});
			lineage.push({
				field: targetField,
				sourceColumn,
				sourceValue: lineageSourceValue(rawValue),
				transforms: [...parsed.transforms, "rejected"],
				decidedBy,
				confidence: 0,
			});
			return;
		}

		if (parsed.value === null) return;

		const finalValue = transform(parsed.value);
		const confidence = mappingConfidence * parsed.confidence;
		const existingText = values[key];

		if (
			CONCATENATED_FIELDS.has(targetField) &&
			typeof finalValue === "string" &&
			typeof existingText === "string"
		) {
			values[key] = `${existingText}\n${sourceColumn}: ${finalValue}`;
		} else {
			values[key] = finalValue;
		}

		lineage.push({
			field: targetField,
			sourceColumn,
			sourceValue: lineageSourceValue(rawValue),
			transforms: parsed.transforms,
			decidedBy,
			confidence,
		});

		if (confidence < minConfidence) minConfidence = confidence;
	};

	const mappedColumns = new Set<string>();
	const legacyMetadata: Record<string, string> = {};
	const preserveUnmapped = input.preserveUnmappedToLegacyMetadata !== false;

	for (const column of input.mapping) {
		const index = columnIndex.get(column.sourceColumn);
		if (index === undefined) continue;
		mappedColumns.add(column.sourceColumn);
		const rawValue = input.row[index] ?? "";

		if (column.targetField === "ignore") {
			const trimmed = rawValue.trim();
			if (preserveUnmapped && trimmed !== "" && !isNullToken(trimmed, false)) {
				legacyMetadata[column.sourceColumn] = trimmed.slice(0, 1000);
			}
			continue;
		}

		const passthroughConfidence = dispatchMappedField({
			entityKind: input.entityKind,
			field: column.targetField,
			column,
			rawValue,
			dateHint: input.dateHints.get(column.sourceColumn),
			toothNotation: input.toothNotation ?? "auto",
			values,
			lineage,
			apply,
		});
		if (
			passthroughConfidence !== null &&
			passthroughConfidence < minConfidence
		) {
			minConfidence = passthroughConfidence;
		}
	}

	if (!values.fullName && (values.lastName || values.firstName)) {
		const combined = combineNameParts(
			typeof values.lastName === "string" ? values.lastName : null,
			typeof values.firstName === "string" ? values.firstName : null,
			typeof values.middleName === "string" ? values.middleName : null,
		);
		if (combined.value) {
			values.fullName = combined.value.fullName;
			const nameField: MigrationTargetField =
				input.entityKind === "doctor" ? "doctor.fullName" : "patient.fullName";
			lineage.push({
				field: nameField,
				sourceColumn: "фамилия + имя + отчество",
				sourceValue: null,
				transforms: combined.transforms,
				decidedBy: "deterministic",
				confidence: combined.confidence,
			});
		}
	}

	if (preserveUnmapped) {
		for (let i = 0; i < input.columns.length; i++) {
			const colName = input.columns[i];
			if (!colName || mappedColumns.has(colName)) continue;
			const rawCell = (input.row[i] ?? "").trim();
			if (rawCell !== "" && !isNullToken(rawCell, false)) {
				legacyMetadata[colName] = rawCell.slice(0, 1000);
			}
		}
		if (Object.keys(legacyMetadata).length > 0) {
			values.legacyMetadata = legacyMetadata;
		}
	}

	issues.push(
		...collectMissingRequiredFieldIssues(input.entityKind, values, issues),
	);
	issues.push(
		...domainRuleIssues(
			input.entityKind,
			values,
			input.negativeAmountSemantics,
		),
	);

	const confidence = evaluateRowConfidence(
		lineage,
		minConfidence,
		input.confidenceThreshold,
		issues,
	);

	return { entityKind: input.entityKind, values, lineage, issues, confidence };
}
