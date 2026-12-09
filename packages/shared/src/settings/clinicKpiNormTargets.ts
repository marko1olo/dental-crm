export type ClinicKpiTargetPresetKey =
	| "chair_occupancy"
	| "rebooking"
	| "plan_execution";

export type ClinicKpiCorridorTuple = readonly [number, number];

export interface ClinicKpiNormPresetSpec {
	readonly presetKey: ClinicKpiTargetPresetKey;
	readonly settingKey: string;
	readonly metricTitleRu: string;
	readonly defaultRange: ClinicKpiCorridorTuple;
}

export interface ClinicKpiNormCorridor {
	readonly presetKey: ClinicKpiTargetPresetKey;
	readonly settingKey: string;
	readonly metricTitleRu: string;
	readonly minPct: number;
	readonly maxPct: number;
	readonly range: ClinicKpiCorridorTuple;
	readonly labelRu: string;
	readonly shortLabelRu: string;
}

export type ClinicKpiStatus = "below_norm" | "within_norm" | "above_norm";

export type ClinicKpiSettingsOverrides =
	| Readonly<Record<string, unknown>>
	| ReadonlyMap<string, unknown>
	| null
	| undefined;

export const CLINIC_KPI_DEFAULT_NORM_RANGE: ClinicKpiCorridorTuple = [65, 85];

export const CLINIC_KPI_TARGET_PRESET_KEYS: readonly ClinicKpiTargetPresetKey[] = [
	"chair_occupancy",
	"rebooking",
	"plan_execution",
] as const;

export const CLINIC_KPI_TARGET_PRESET_SPECS: Readonly<
	Record<ClinicKpiTargetPresetKey, ClinicKpiNormPresetSpec>
> = Object.freeze({
	chair_occupancy: {
		presetKey: "chair_occupancy",
		settingKey: "clinic.kpi.chair_occupancy_norm_range",
		metricTitleRu: "Загрузка кресел",
		defaultRange: [65, 85],
	},
	rebooking: {
		presetKey: "rebooking",
		settingKey: "clinic.kpi.rebooking_norm_range",
		metricTitleRu: "Повторная запись",
		defaultRange: [65, 85],
	},
	plan_execution: {
		presetKey: "plan_execution",
		settingKey: "clinic.kpi.plan_execution_norm_range",
		metricTitleRu: "Выполнение планов",
		defaultRange: [65, 85],
	},
});

export function isClinicKpiTargetPresetKey(
	value: unknown,
): value is ClinicKpiTargetPresetKey {
	return (
		value === "chair_occupancy" ||
		value === "rebooking" ||
		value === "plan_execution"
	);
}

function isPlainObj(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOverrideEntryValue(raw: unknown): unknown {
	if (isPlainObj(raw) && "value" in raw && ("effectiveScope" in raw || "valueVersion" in raw)) {
		return raw.value;
	}
	return raw;
}

function readKeyFromOverrides(
	overrides: ClinicKpiSettingsOverrides,
	key: string,
): unknown {
	if (!overrides) return undefined;
	if (overrides instanceof Map) {
		return overrides.has(key) ? readOverrideEntryValue(overrides.get(key)) : undefined;
	}
	if (!isPlainObj(overrides)) return undefined;

	if (key in overrides) {
		return readOverrideEntryValue(overrides[key]);
	}

	const resolvedSub = overrides.resolved;
	if (isPlainObj(resolvedSub) && key in resolvedSub) {
		return readOverrideEntryValue(resolvedSub[key]);
	}

	const valuesSub = overrides.values;
	if (isPlainObj(valuesSub) && key in valuesSub) {
		return readOverrideEntryValue(valuesSub[key]);
	}

	return undefined;
}

/**
 * Parses a norm range candidate from tuple `[min, max]` or `{ minPct, maxPct }` / `{ min, max }`.
 * Ensures finite bounds within `0..100` with `minPct <= maxPct`.
 */
export function parseKpiNormRangeCandidate(raw: unknown): ClinicKpiCorridorTuple | null {
	if (Array.isArray(raw) && raw.length >= 2) {
		const rawMin = raw[0];
		const rawMax = raw[1];
		const minNum = typeof rawMin === "number" ? rawMin : Number(rawMin);
		const maxNum = typeof rawMax === "number" ? rawMax : Number(rawMax);
		if (
			Number.isFinite(minNum) &&
			Number.isFinite(maxNum) &&
			minNum >= 0 &&
			maxNum <= 100 &&
			minNum <= maxNum
		) {
			return [Math.round(minNum * 10) / 10, Math.round(maxNum * 10) / 10];
		}
		return null;
	}

	if (isPlainObj(raw)) {
		const rawMin = raw.minPct ?? raw.min;
		const rawMax = raw.maxPct ?? raw.max;
		const minNum = typeof rawMin === "number" ? rawMin : Number(rawMin);
		const maxNum = typeof rawMax === "number" ? rawMax : Number(rawMax);
		if (
			Number.isFinite(minNum) &&
			Number.isFinite(maxNum) &&
			minNum >= 0 &&
			maxNum <= 100 &&
			minNum <= maxNum
		) {
			return [Math.round(minNum * 10) / 10, Math.round(maxNum * 10) / 10];
		}
	}

	return null;
}

function formatCorridorNumber(val: number): string {
	return Number.isInteger(val) ? String(val) : val.toFixed(1).replace(".", ",");
}

export function formatClinicKpiCorridorLabel(
	range: ClinicKpiCorridorTuple,
	prefix = "Целевая норма",
): string {
	const [minPct, maxPct] = range;
	return `${prefix}: ${formatCorridorNumber(minPct)}–${formatCorridorNumber(maxPct)}%`;
}

/**
 * Resolves the unified clinic KPI norm corridor (`65–85%` by default) from settings overrides.
 * Priority:
 *  1) Specific key `clinic.kpi.<preset>_norm_range`
 *  2) Combined preset map `clinic.kpi.target_norm_presets[presetKey]`
 *  3) Direct preset key `overrides[presetKey]`
 *  4) Default `[65, 85]`
 */
export function resolveClinicKpiTargetCorridor(
	presetKey: ClinicKpiTargetPresetKey,
	overrides?: ClinicKpiSettingsOverrides,
): ClinicKpiNormCorridor {
	const spec = CLINIC_KPI_TARGET_PRESET_SPECS[presetKey];

	const directSetting = parseKpiNormRangeCandidate(
		readKeyFromOverrides(overrides, spec.settingKey),
	);

	let bundleSetting: ClinicKpiCorridorTuple | null = null;
	if (!directSetting) {
		const bundleRaw = readKeyFromOverrides(overrides, "clinic.kpi.target_norm_presets");
		if (isPlainObj(bundleRaw) && presetKey in bundleRaw) {
			bundleSetting = parseKpiNormRangeCandidate(bundleRaw[presetKey]);
		}
	}

	let shorthandSetting: ClinicKpiCorridorTuple | null = null;
	if (!directSetting && !bundleSetting) {
		shorthandSetting = parseKpiNormRangeCandidate(
			readKeyFromOverrides(overrides, presetKey),
		);
	}

	const resolvedRange: ClinicKpiCorridorTuple =
		directSetting ?? bundleSetting ?? shorthandSetting ?? spec.defaultRange;

	const [minPct, maxPct] = resolvedRange;
	return {
		presetKey: spec.presetKey,
		settingKey: spec.settingKey,
		metricTitleRu: spec.metricTitleRu,
		minPct,
		maxPct,
		range: [minPct, maxPct],
		labelRu: formatClinicKpiCorridorLabel([minPct, maxPct], "Целевая норма"),
		shortLabelRu: `Норма ${formatCorridorNumber(minPct)}–${formatCorridorNumber(maxPct)}%`,
	};
}

/**
 * Classifies a KPI percentage value against a target norm corridor (`minPct..maxPct` inclusive).
 */
export function classifyClinicKpiStatus(
	valuePct: number,
	corridor: Pick<ClinicKpiNormCorridor, "minPct" | "maxPct">,
): ClinicKpiStatus {
	if (!Number.isFinite(valuePct) || valuePct < corridor.minPct) {
		return "below_norm";
	}
	if (valuePct > corridor.maxPct) {
		return "above_norm";
	}
	return "within_norm";
}
