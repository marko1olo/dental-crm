/**
 * toothNumberParser.ts — Layer 1: Грамматический парсер номеров зубов взрослого и молочного прикуса.
 *
 * Делегирует в единый SSOT `@dental/shared` (`extractFdiTeethNumbers`), поддерживая все 3 нотации
 * (`fdi` | `universal` | `palmer`) и всегда возвращая канонический ISO 3950 FDI (11–48, 51–85).
 */

import { extractFdiTeethNumbers as extractCanonicalFdiTeethNumbers } from "@dental/shared";
import type { ToothNotation } from "@dental/shared/intl";

export function extractFdiTeethNumbers(
	text: string,
	notation: ToothNotation = "fdi",
): number[] {
	return extractCanonicalFdiTeethNumbers(text, notation);
}
