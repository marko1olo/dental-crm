const UNIT_DISPLAY_MAP: Readonly<Record<string, string>> = {
	карп: "карп.",
	"карп.": "карп.",
	шпр: "шпр.",
	"шпр.": "шпр.",
	уп: "уп.",
	"уп.": "уп.",
	упак: "уп.",
	"упак.": "уп.",
	шт: "шт.",
	"шт.": "шт.",
	фл: "фл.",
	"фл.": "фл.",
	ам: "амп.",
	амп: "амп.",
	"амп.": "амп.",
	кор: "кор.",
	"кор.": "кор.",
};

/**
 * Normalizes dilution ratios like "1:200 000" / "1:100 000" with a non-breaking space
 * so narrow table columns never split the ratio across lines.
 */
export function formatInventoryMaterialName(name: string | null | undefined): string {
	if (!name) return "";
	return name.replace(/\b(1:\d{2,3}) (\d{3})\b/g, "$1\u00a0$2");
}

/**
 * Normalizes abbreviated Russian inventory units to one consistent dotted style
 * matching KPI labels ("6 поз.") and table header ("Ед. изм.").
 * Full words ("карпул", "набор", "банка") and SI symbols ("г", "мл", "л") stay intact.
 */
export function formatInventoryUnit(unit: string | null | undefined, fallback = "шт."): string {
	const raw = (unit ?? "").trim();
	if (!raw) return fallback;
	const mapped = UNIT_DISPLAY_MAP[raw.toLowerCase()];
	return mapped ?? raw;
}
