/**
 * splitIntoClinicalClauses.ts — Разбивка клинического текста на логические фразы.
 */

export function splitIntoClinicalClauses(text: string): string[] {
	if (!text) return [];
	return text
		.split(/(?:[.;\n]+|(?<![\p{L}\p{N}_])(?:затем|далее|после этого)(?![\p{L}\p{N}_]))/iu)
		.map((s) => s.trim())
		.filter((s) => s.length > 2);
}
