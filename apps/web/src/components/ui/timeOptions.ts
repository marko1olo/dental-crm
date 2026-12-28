import type { DenteSelectOption } from "./DenteSelect";

/**
 * Canonical 24-hour half-hour time options (`00:00` .. `23:30`) for `DenteSelect`.
 * Replaces native `<input type="time">` which renders AM/PM in English/mixed Chrome locales.
 */
export const TIME_24H_HALF_HOUR_OPTIONS: readonly DenteSelectOption[] = Array.from(
	{ length: 48 },
	(_, idx) => {
		const hh = String(Math.floor(idx / 2)).padStart(2, "0");
		const mm = idx % 2 === 0 ? "00" : "30";
		const value = `${hh}:${mm}`;
		return { value, label: value };
	},
);

/**
 * Returns the canonical 24-hour half-hour options list while preserving any custom
 * `HH:mm` value (e.g. `08:15`) sorted chronologically.
 */
export function build24hTimeOptions(currentValue?: string | null): readonly DenteSelectOption[] {
	const value = (currentValue ?? "").trim();
	if (!value || TIME_24H_HALF_HOUR_OPTIONS.some((opt) => opt.value === value)) {
		return TIME_24H_HALF_HOUR_OPTIONS;
	}
	return [...TIME_24H_HALF_HOUR_OPTIONS, { value, label: value }].sort((a, b) =>
		a.value.localeCompare(b.value),
	);
}
