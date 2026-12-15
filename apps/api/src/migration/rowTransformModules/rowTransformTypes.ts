import type {
	MigrationColumnMapping,
	MigrationEntityKind,
	MigrationFieldLineage,
	MigrationQuarantineReason,
	MigrationTargetField,
} from "@dental/shared";
import type { DateFormatHint, NormalizedValue } from "../valueNormalize.js";

export type NegativeAmountSemantics =
	| "refund"
	| "debt"
	| "advance_writeoff"
	| "error_blocking";

export type ToothNotationInput =
	| "auto"
	| "fdi"
	| "universal_1_32"
	| "palmer"
	| "dentalpro_fdi_jaws"
	| "stomx_id_catalog"
	| "ru_letter_formula"
	| "free_text_extract";

export interface RowIssue {
	reason: MigrationQuarantineReason;
	/** true — строку нельзя загрузить как есть. false — можно, но оператор должен знать. */
	blocking: boolean;
	fieldPath: string | null;
	message: string;
	suggestedFix: string | null;
}

export interface TransformedRow {
	entityKind: MigrationEntityKind;
	/** Значения по целевым полям. Ключи — без префикса сущности. */
	values: Record<string, unknown>;
	lineage: MigrationFieldLineage[];
	issues: RowIssue[];
	/** Наименьшая уверенность среди заполненных полей. */
	confidence: number;
}

export interface TransformRowInput {
	entityKind: MigrationEntityKind;
	columns: string[];
	row: string[];
	mapping: MigrationColumnMapping[];
	/** Подсказки о формате даты по колонкам, посчитанные один раз на таблицу. */
	dateHints: Map<string, DateFormatHint>;
	/** Порог уверенности, ниже которого строка уходит в карантин. */
	confidenceThreshold: number;
	/** Семантика отрицательных денежных сумм (D-11): возврат / долг / списание аванса / блокировка. */
	negativeAmountSemantics?: NegativeAmountSemantics | undefined;
	/** Явно выбранная или определённая по таблице нотация зубной формулы (D-10). */
	toothNotation?: ToothNotationInput | undefined;
	/** Политика Zero-Data-Loss: сохранять неразобранные/игнорируемые колонки в values.legacyMetadata (по умолчанию true). */
	preserveUnmappedToLegacyMetadata?: boolean | undefined;
}

export type ApplyParsedField = <T>(
	targetField: MigrationTargetField,
	sourceColumn: string,
	rawValue: string,
	parsed: NormalizedValue<T>,
	decidedBy: MigrationColumnMapping["decidedBy"],
	mappingConfidence: number,
	transform?: (value: T) => unknown,
) => void;
