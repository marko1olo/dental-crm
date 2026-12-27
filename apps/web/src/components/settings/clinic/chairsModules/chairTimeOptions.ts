import type { DenteSelectOption } from "../../../ui";

const HALF_HOUR_TIME_VALUES: readonly string[] = Array.from({ length: 48 }, (_, index) => {
	const hours = String(Math.floor(index / 2)).padStart(2, "0");
	const minutes = index % 2 === 0 ? "00" : "30";
	return `${hours}:${minutes}`;
});

const HH_MM_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/**
 * Builds sorted 24-hour HH:mm options for DenteSelect, preserving custom non-half-hour values.
 */
export function buildChairTimeOptions(currentValue: string): readonly DenteSelectOption[] {
	const trimmed = currentValue.trim();
	const values =
		HH_MM_PATTERN.test(trimmed) && !HALF_HOUR_TIME_VALUES.includes(trimmed)
			? [...HALF_HOUR_TIME_VALUES, trimmed].sort((a, b) => a.localeCompare(b))
			: HALF_HOUR_TIME_VALUES;
	return values.map((time) => ({ value: time, label: time }));
}
