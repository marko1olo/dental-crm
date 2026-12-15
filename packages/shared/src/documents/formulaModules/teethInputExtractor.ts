import type {
	ClinicalToothRowInput,
	DentalFormulaRecordInput,
	ToothStateData,
} from "./formulaTypes.js";

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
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
			if (!isRecord(row)) continue;
			const rawToothOrArea = row["toothOrArea"];
			const rawToothNumber = row["toothNumber"];
			const toothNum =
				typeof rawToothOrArea === "string"
					? Number.parseInt(rawToothOrArea, 10)
					: typeof rawToothNumber === "number" || typeof rawToothNumber === "string"
						? Number(rawToothNumber)
						: Number.NaN;
			if (Number.isFinite(toothNum)) {
				const rawStatus = row["status"];
				// Канон — visualRegionNote; legacy-ключ читается только для исторических payloads.
				const rawVisualNote = row["visualRegionNote"] ?? row["diagnosisOrFinding"];
				const rawStatusCode = row["statusCode"];
				const rawDiagText = row["diagnosisText"];
				const status =
					typeof rawStatus === "string" && rawStatus
						? rawStatus
						: typeof rawVisualNote === "string" && rawVisualNote
							? rawVisualNote
							: "sound";
				const statusCode =
					typeof rawStatusCode === "string" && rawStatusCode
						? rawStatusCode
						: undefined;
				const diagnosisText =
					typeof rawVisualNote === "string" && rawVisualNote
						? rawVisualNote
						: typeof rawDiagText === "string" && rawDiagText
							? rawDiagText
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
