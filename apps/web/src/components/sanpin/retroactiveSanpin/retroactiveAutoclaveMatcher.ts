import {
	AUTOCLAVE_REGIME_PRESETS,
	STATUTORY_CLINIC_CABINETS,
} from "./retroactiveDisinfectionPresets.js";
import {
	calculatePeriodDateRange,
	RUSSIAN_DAYS_OF_WEEK,
} from "./retroactiveDateRange.js";
import type { AutoclaveRegimeConfig } from "./types.js";

export {
	AUTOCLAVE_REGIME_PRESETS,
	STATUTORY_CLINIC_CABINETS,
	calculatePeriodDateRange,
	RUSSIAN_DAYS_OF_WEEK,
};

export function resolveAutoclaveRegime(
	regimeId: AutoclaveRegimeConfig["id"],
): AutoclaveRegimeConfig {
	const found =
		AUTOCLAVE_REGIME_PRESETS.find((r) => r.id === regimeId) ??
		AUTOCLAVE_REGIME_PRESETS[0];
	if (!found) {
		throw new Error("AUTOCLAVE_REGIME_PRESETS must not be empty");
	}
	return found;
}
