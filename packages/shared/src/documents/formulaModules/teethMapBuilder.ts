import type {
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
			if (isPlainRecord(rawRow)) {
				const n = Number(rawRow["toothOrArea"]);
				if (n) {
					const existing = map.get(n);
					const rawStatus = typeof rawRow["status"] === "string" ? rawRow["status"] : undefined;
					const rawSurfaces = Array.isArray(rawRow["surfaces"])
						? rawRow["surfaces"].filter((s): s is string => typeof s === "string")
						: undefined;
					// Канон — visualRegionNote; legacy-ключ — только исторические payloads.
					const rawDiagnosis =
						typeof rawRow["visualRegionNote"] === "string"
							? rawRow["visualRegionNote"]
							: typeof rawRow["diagnosisOrFinding"] === "string"
								? rawRow["diagnosisOrFinding"]
								: undefined;
					const rawPlanned =
						typeof rawRow["plannedAction"] === "string" ? rawRow["plannedAction"] : undefined;
					map.set(n, {
						toothNumber: n,
						status: rawStatus || existing?.status || "sound",
						statusCode: existing?.statusCode,
						surfaces: rawSurfaces ?? existing?.surfaces,
						diagnosisText: rawDiagnosis || existing?.diagnosisText,
						plannedAction: rawPlanned || existing?.plannedAction,
					});
				}
			}
		}
	}

	return map;
}
