import type {
	ClinicalToothRowInput,
	DentalFormulaRecordInput,
	ToothStateData,
} from "./formulaTypes.js";

interface GenericToothRow {
	readonly toothOrArea?: unknown;
	readonly toothNumber?: unknown;
	readonly status?: unknown;
	readonly diagnosisOrFinding?: unknown;
	readonly statusCode?: unknown;
	readonly diagnosisText?: unknown;
}

/**
 * Преобразует произвольный ввод данных зубной формулы в унифицированную карту зубов Map<number, ToothStateData>.
 */
export function extractTeethMapFromInput(
	input?:
		| Record<string | number, ToothStateData | string | Record<string, unknown>>
		| Array<ClinicalToothRowInput>
		| readonly Record<string, unknown>[]
		| DentalFormulaRecordInput
		| null
		| undefined,
): Map<number, ToothStateData> {
	const map = new Map<number, ToothStateData>();
	if (!input) return map;

	// Если передан массив строк
	if (Array.isArray(input)) {
		for (const row of input) {
			const item = row as GenericToothRow;
			const toothNum =
				typeof item.toothOrArea === "string"
					? Number.parseInt(item.toothOrArea, 10)
					: typeof item.toothNumber === "number" || typeof item.toothNumber === "string"
						? Number(item.toothNumber)
						: Number.NaN;
			if (Number.isFinite(toothNum)) {
				const status =
					typeof item.status === "string" && item.status
						? item.status
						: typeof item.diagnosisOrFinding === "string" && item.diagnosisOrFinding
							? item.diagnosisOrFinding
							: "sound";
				const statusCode =
					typeof item.statusCode === "string" && item.statusCode
						? item.statusCode
						: undefined;
				const diagnosisText =
					typeof item.diagnosisOrFinding === "string" && item.diagnosisOrFinding
						? item.diagnosisOrFinding
						: typeof item.diagnosisText === "string" && item.diagnosisText
							? item.diagnosisText
							: undefined;

				map.set(toothNum, {
					toothNumber: toothNum,
					status,
					statusCode,
					diagnosisText,
				});
			}
		}
		return map;
	}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

	// Если передан объект с полем teeth
	if (isRecord(input)) {
		if (Array.isArray(input.teeth)) {
			for (const t of input.teeth) {
				if (!isRecord(t)) continue;
				const toothNum = Number(t.toothNumber ?? t.tooth ?? t.toothOrArea);
				if (Number.isFinite(toothNum)) {
					map.set(toothNum, {
						toothNumber: toothNum,
						status: String(t.status ?? t.state ?? "sound"),
						statusCode: t.statusCode ? String(t.statusCode) : undefined,
						diagnosisText: t.diagnosisText ? String(t.diagnosisText) : undefined,
					});
				}
			}
			return map;
		}

		// Иначе объект ключей 11..48: status
		for (const [key, val] of Object.entries(input)) {
			const toothNum = Number.parseInt(key, 10);
			if (Number.isFinite(toothNum)) {
				if (typeof val === "string") {
					map.set(toothNum, {
						toothNumber: toothNum,
						status: val,
						statusCode: val,
					});
				} else if (isRecord(val)) {
					map.set(toothNum, {
						toothNumber: toothNum,
						status: String(val.status ?? val.state ?? "sound"),
						statusCode: val.statusCode ? String(val.statusCode) : undefined,
						diagnosisText: val.diagnosisText ? String(val.diagnosisText) : undefined,
					});
				}
			}
		}
	}

	return map;
}
