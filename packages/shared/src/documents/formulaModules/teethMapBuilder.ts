import type {
	ClinicalToothRowInput,
	GraphicalDentalFormulaOptions,
	ToothStateData,
} from "./formulaTypes.js";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Собирает объединенную карту состояний зубов из различных форматов входных данных.
 */
export function buildConsolidatedTeethMap(options: GraphicalDentalFormulaOptions): Map<number, ToothStateData> {
	const map = new Map<number, ToothStateData>();

	// 1. Из toothStateMap
	if (options.toothStateMap) {
		for (const [key, val] of Object.entries(options.toothStateMap)) {
			const n = Number(key);
			if (n) map.set(n, val);
		}
	}

	// 2. Из dentalFormula
	if (options.dentalFormula) {
		const df = options.dentalFormula;
		if (Array.isArray(df.teeth)) {
			for (const t of df.teeth) {
				if (isPlainRecord(t)) {
					const n = Number(t.toothNumber);
					if (n) {
						map.set(n, {
							toothNumber: n,
							status: typeof t.status === "string" ? t.status : (typeof t.condition === "string" ? t.condition : "sound"),
							statusCode: typeof t.statusCode === "string" ? t.statusCode : (typeof t.code === "string" ? t.code : "H"),
							diagnosisText: typeof t.diagnosis === "string" ? t.diagnosis : (typeof t.diagnosisText === "string" ? t.diagnosisText : undefined),
							mobilityGrade: typeof t.mobilityGrade === "string" ? t.mobilityGrade : (typeof t.mobility === "string" ? t.mobility : undefined),
						});
					}
				}
			}
		} else if (typeof df === "object") {
			for (const [key, val] of Object.entries(df)) {
				const n = Number(key);
				if (n) {
					if (typeof val === "string") {
						map.set(n, {
							toothNumber: n,
							status: val,
							statusCode: val,
						});
					} else if (isPlainRecord(val)) {
						map.set(n, {
							toothNumber: n,
							status: typeof val.status === "string" ? val.status : (typeof val.condition === "string" ? val.condition : "sound"),
							statusCode: typeof val.statusCode === "string" ? val.statusCode : (typeof val.code === "string" ? val.code : "H"),
							diagnosisText: typeof val.diagnosisText === "string" ? val.diagnosisText : (typeof val.diagnosis === "string" ? val.diagnosis : undefined),
						});
					}
				}
			}
		}
	}

	// 3. Из clinicalToothRows
	if (Array.isArray(options.clinicalToothRows)) {
		for (const rawRow of options.clinicalToothRows) {
			if (rawRow && typeof rawRow === "object") {
				const row = rawRow as ClinicalToothRowInput;
				const n = Number(row.toothOrArea);
				if (n) {
					const existing = map.get(n);
					map.set(n, {
						toothNumber: n,
						status: row.status || existing?.status || "sound",
						statusCode: existing?.statusCode,
						surfaces: Array.isArray(row.surfaces) ? row.surfaces : existing?.surfaces,
						diagnosisText: row.diagnosisOrFinding || existing?.diagnosisText,
						plannedAction: row.plannedAction || existing?.plannedAction,
					});
				}
			}
		}
	}

	return map;
}
