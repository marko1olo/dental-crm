/**
 * packages/shared/src/dental/toothNotationMapper.ts
 *
 * Canonical bijective mapper between ISO 3950 FDI (stored in PostgreSQL/API)
 * and UI/Voice/Import notations:
 * - FDI (11..48 permanent, 51..85 deciduous)
 * - Universal (1..32 permanent, A..T deciduous)
 * - Palmer (UR1..LR8 permanent, URA..LRE deciduous + symbolic Unicode quadrants)
 */

import {
	ALL_FDI_TEETH,
	isValidFdiToothNumber,
} from "../clinical/dentalFormulaFdi.js";
import type { ToothNotation } from "../intl/countryCompliancePacks.js";

const FDI_TO_UNIVERSAL: Readonly<Record<number, string>> = Object.freeze({
	// Quadrant 1 (Upper Right permanent: 18 -> #1 .. 11 -> #8)
	18: "1",
	17: "2",
	16: "3",
	15: "4",
	14: "5",
	13: "6",
	12: "7",
	11: "8",
	// Quadrant 2 (Upper Left permanent: 21 -> #9 .. 28 -> #16)
	21: "9",
	22: "10",
	23: "11",
	24: "12",
	25: "13",
	26: "14",
	27: "15",
	28: "16",
	// Quadrant 3 (Lower Left permanent: 38 -> #17 .. 31 -> #24)
	38: "17",
	37: "18",
	36: "19",
	35: "20",
	34: "21",
	33: "22",
	32: "23",
	31: "24",
	// Quadrant 4 (Lower Right permanent: 41 -> #25 .. 48 -> #32)
	41: "25",
	42: "26",
	43: "27",
	44: "28",
	45: "29",
	46: "30",
	47: "31",
	48: "32",
	// Quadrant 5 (Upper Right deciduous: 55 -> A .. 51 -> E)
	55: "A",
	54: "B",
	53: "C",
	52: "D",
	51: "E",
	// Quadrant 6 (Upper Left deciduous: 61 -> F .. 65 -> J)
	61: "F",
	62: "G",
	63: "H",
	64: "I",
	65: "J",
	// Quadrant 7 (Lower Left deciduous: 75 -> K .. 71 -> O)
	75: "K",
	74: "L",
	73: "M",
	72: "N",
	71: "O",
	// Quadrant 8 (Lower Right deciduous: 81 -> P .. 85 -> T)
	81: "P",
	82: "Q",
	83: "R",
	84: "S",
	85: "T",
});

const UNIVERSAL_TO_FDI: Readonly<Record<string, number>> = Object.freeze(
	Object.fromEntries(
		Object.entries(FDI_TO_UNIVERSAL).map(([fdiStr, univ]) => [univ, Number(fdiStr)]),
	),
);

const PALMER_QUADRANT_BY_FDI_QUADRANT: Readonly<Record<number, string>> = Object.freeze({
	1: "UR",
	2: "UL",
	3: "LL",
	4: "LR",
	5: "UR",
	6: "UL",
	7: "LL",
	8: "LR",
});

const DECIDUOUS_POS_TO_PALMER_LETTER: Readonly<Record<number, string>> = Object.freeze({
	1: "A",
	2: "B",
	3: "C",
	4: "D",
	5: "E",
});

const PALMER_TO_FDI: Readonly<Record<string, number>> = (() => {
	const map: Record<string, number> = {};
	for (const fdi of ALL_FDI_TEETH) {
		const quad = Math.floor(fdi / 10);
		const pos = fdi % 10;
		const palmerQuad = PALMER_QUADRANT_BY_FDI_QUADRANT[quad];
		if (!palmerQuad) continue;
		const token =
			quad >= 5
				? `${palmerQuad}${DECIDUOUS_POS_TO_PALMER_LETTER[pos] ?? ""}`
				: `${palmerQuad}${pos}`;
		map[token] = fdi;
	}
	return Object.freeze(map);
})();

function normalizeFdiInput(fdi: number | string): number | null {
	if (typeof fdi === "number") {
		return isValidFdiToothNumber(fdi) ? fdi : null;
	}
	const trimmed = String(fdi).trim().replace(/^#/, "");
	if (!/^\d{2}$/.test(trimmed)) return null;
	const num = Number.parseInt(trimmed, 10);
	return isValidFdiToothNumber(num) ? num : null;
}

/**
 * Converts canonical FDI tooth number (11..48, 51..85) to Universal notation ("1".."32" or "A".."T").
 */
export function fdiToUniversal(fdi: number | string): string | null {
	const valid = normalizeFdiInput(fdi);
	if (valid === null) return null;
	return FDI_TO_UNIVERSAL[valid] ?? null;
}

/**
 * Converts Universal notation ("1".."32", "#1".."#32", "A".."T", "#A".."#T") to canonical FDI number.
 */
export function universalToFdi(universal: number | string): number | null {
	if (typeof universal === "number") {
		if (!Number.isInteger(universal) || universal < 1 || universal > 32) return null;
		return UNIVERSAL_TO_FDI[String(universal)] ?? null;
	}
	const cleaned = String(universal).trim().toUpperCase().replace(/^#/, "");
	if (!cleaned) return null;
	return UNIVERSAL_TO_FDI[cleaned] ?? null;
}

/**
 * Converts canonical FDI tooth number (11..48, 51..85) to Palmer code ("UR1".."LR8", "URA".."LRE").
 */
export function fdiToPalmer(fdi: number | string): string | null {
	const valid = normalizeFdiInput(fdi);
	if (valid === null) return null;
	const quad = Math.floor(valid / 10);
	const pos = valid % 10;
	const palmerQuad = PALMER_QUADRANT_BY_FDI_QUADRANT[quad];
	if (!palmerQuad) return null;
	if (quad >= 5) {
		const letter = DECIDUOUS_POS_TO_PALMER_LETTER[pos];
		return letter ? `${palmerQuad}${letter}` : null;
	}
	return `${palmerQuad}${pos}`;
}

/**
 * Converts Palmer notation ("UR1", "UR-1", "UL 6", "URE", "1┘", "└1", "1┐", "┌1", "E┘") to FDI.
 */
export function palmerToFdi(palmer: string): number | null {
	const trimmed = String(palmer ?? "").trim().toUpperCase();
	if (!trimmed) return null;

	// Standard ASCII Palmer ("UR1", "UR 1", "UR-1", "LRE")
	const compact = trimmed.replace(/[\s\-_]+/g, "");
	const direct = PALMER_TO_FDI[compact];
	if (direct !== undefined) return direct;

	// Symbolic bracket Palmer (Unicode box-drawing quadrants)
	// UR: ┘ (or #┘), UL: └ (└#), LL: ┌ (┌#), LR: ┐ (#┐)
	const urMatch = /^([1-8A-E])┘$/.exec(compact);
	if (urMatch?.[1]) return PALMER_TO_FDI[`UR${urMatch[1]}`] ?? null;
	const ulMatch = /^└([1-8A-E])$/.exec(compact);
	if (ulMatch?.[1]) return PALMER_TO_FDI[`UL${ulMatch[1]}`] ?? null;
	const llMatch = /^┌([1-8A-E])$/.exec(compact);
	if (llMatch?.[1]) return PALMER_TO_FDI[`LL${llMatch[1]}`] ?? null;
	const lrMatch = /^([1-8A-E])┐$/.exec(compact);
	if (lrMatch?.[1]) return PALMER_TO_FDI[`LR${lrMatch[1]}`] ?? null;

	return null;
}

export interface FormatToothDisplayOptions {
	readonly includeUniversalHash?: boolean | undefined;
}

/**
 * Formats a canonical FDI tooth number for display in the requested dental notation.
 * Permanent Universal defaults to "#8" (unless includeUniversalHash is false); deciduous Universal is "A".."T".
 */
export function formatToothForDisplay(
	fdi: number | string,
	notation: ToothNotation = "fdi",
	options?: FormatToothDisplayOptions,
): string {
	const valid = normalizeFdiInput(fdi);
	if (valid === null) {
		return String(fdi);
	}
	if (notation === "fdi") {
		return String(valid);
	}
	if (notation === "universal") {
		const univ = FDI_TO_UNIVERSAL[valid];
		if (!univ) return String(valid);
		const includeHash = options?.includeUniversalHash ?? true;
		const isPermanent = /^\d+$/.test(univ);
		return includeHash && isPermanent ? `#${univ}` : univ;
	}
	return fdiToPalmer(valid) ?? String(valid);
}

/**
 * Parses a tooth label entered in the given notation back into canonical FDI number (11..48, 51..85).
 */
export function parseToothLabelToFdi(
	input: string | number,
	notation: ToothNotation = "fdi",
): number | null {
	if (typeof input === "number") {
		return notation === "universal" ? universalToFdi(input) : normalizeFdiInput(input);
	}
	const trimmed = String(input ?? "").trim();
	if (!trimmed) return null;

	if (notation === "fdi") {
		return normalizeFdiInput(trimmed);
	}
	if (notation === "universal") {
		return universalToFdi(trimmed);
	}
	return palmerToFdi(trimmed);
}

/**
 * Canonical alias for converting any raw tooth token (FDI | Universal | Palmer)
 * into ISO 3950 FDI integer (11..48 permanent, 51..85 deciduous) before clinical storage.
 */
export function toCanonicalFdi(
	rawToken: string | number,
	notation: ToothNotation = "fdi",
): number | null {
	return parseToothLabelToFdi(rawToken, notation);
}
