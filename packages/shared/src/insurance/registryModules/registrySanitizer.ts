export interface EscapeCsvCellOptions {
	readonly delimiter?: string | undefined;
}

/**
 * Escapes a cell value for standard RFC 4180 CSV format and neutralizes
 * spreadsheet formula injection (=, +, @, leading tab/CR, or non-numeric leading -),
 * including leading whitespace, while preserving explicit negative numbers (-1500, -1500.50, -1500,50).
 */
export function escapeCsvCell(
	value: string | number | boolean | undefined | null,
	options?: EscapeCsvCellOptions | number | undefined,
): string {
	if (value === undefined || value === null) return "";
	if (typeof value === "boolean") {
		return value ? "true" : "false";
	}
	if (typeof value === "number") {
		return Number.isFinite(value) ? String(value) : "";
	}
	const raw = String(value);
	const isExplicitNegativeNumber = /^ *-\d+(?:[.,]\d+)?$/.test(raw);
	const startsWithFormulaTrigger =
		/^[ \t\r]*[\t\r=+@]/.test(raw) ||
		(/^[ \t\r]*-/.test(raw) && !isExplicitNegativeNumber);
	const safe = startsWithFormulaTrigger ? `'${raw}` : raw;
	const delimiter =
		typeof options === "object" && options !== null ? options.delimiter : undefined;
	if (
		safe.includes(",") ||
		safe.includes(";") ||
		safe.includes('"') ||
		safe.includes("\n") ||
		safe.includes("\r") ||
		(delimiter ? safe.includes(delimiter) : false)
	) {
		return `"${safe.replace(/"/g, '""')}"`;
	}
	return safe;
}

/**
 * Normalizes date to ISO YYYY-MM-DD or clinical DD.MM.YYYY.
 */
export function formatClinicalDateRu(dateIso: string): string {
	if (!dateIso) return "";
	const parts = dateIso.slice(0, 10).split("-");
	if (parts.length === 3) {
		return `${parts[2]}.${parts[1]}.${parts[0]}`;
	}
	return dateIso;
}

/**
 * Sanitizes registry string value by stripping invalid control characters.
 */
export function sanitizeRegistryString(str: string): string {
	if (!str) return "";
	return str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim();
}
