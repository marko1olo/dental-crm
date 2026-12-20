import { MACRO_ALIASES_MAP } from "@dental/shared";

/**
 * Алиасы макросов шаблонов.
 *
 * Единый справочник живёт в @dental/shared (MACRO_ALIASES_MAP) и используется
 * и веб-редактором шаблонов, и API-рендером. Здесь только переэкспорт под
 * историческим именем: до слияния двух словарей сеянные шаблоны с
 * {patient_name} не рендерились синхронным путём (P1-1 досье S27).
 */
export const MACRO_KEY_ALIASES: Record<string, string> = {
	...MACRO_ALIASES_MAP,
};

export function extractMacroKeys(templateText: string): string[] {
	const matches = templateText.match(/\{([a-zA-Z0-9_]+)\}/g) || [];
	const keys = new Set<string>();
	for (const raw of matches) {
		const key = raw.slice(1, -1).trim();
		if (key) {
			const canonical = MACRO_KEY_ALIASES[key.toLowerCase()] || key;
			keys.add(canonical);
		}
	}
	return Array.from(keys);
}
