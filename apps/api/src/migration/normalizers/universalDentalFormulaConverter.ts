/**
 * apps/api/src/migration/normalizers/universalDentalFormulaConverter.ts
 *
 * Stage 4: Two-Phase Universal Dental Formula Converter (D-10).
 * Phase A: Detect table-level tooth notation (disambiguating Universal 1..32 vs FDI 11..48).
 * Phase B: Translate FDI, Universal 1..32 & A..T, Palmer/Zsigmondy, DentalPRO (100/101/102),
 *          StomX (89 defect IDs + JU/JL/C), Russian/Latin compact formulas (C/P/Pt/R/П/К/О/ИМ/В/ВК),
 *          anatomical surfaces MODVLC, and free-text notes (YCLIENTS/Altegio).
 */

import {
	type CanonicalToothRecord,
	type CanonicalToothState,
	type DetailedToothCondition,
	type ToothNotationMode,
	type ToothSurfaceKey,
	type ToothSurfaceName,
	isValidFdiToothNumber,
	normalizeCanonicalSurfaces,
	normalizeDentalIcd10Code,
	normalizeToothState,
} from "@dental/shared";

export type ArchScopeMarker = "all_teeth" | "upper_jaw" | "lower_jaw";

export interface TableToothNotationDetection {
	notation: ToothNotationMode;
	confidence: number;
	evidence: string[];
}

export interface ToothFormulaConversionResult {
	detectedNotation: ToothNotationMode;
	records: CanonicalToothRecord[];
	archScopes: Array<{
		scope: ArchScopeMarker;
		rawToken: string;
		sourceNotation: ToothNotationMode;
		state: CanonicalToothState;
		detailedCondition?: DetailedToothCondition | undefined;
	}>;
	unparsedTokens: string[];
}

interface ParsedToothCondition {
	state: CanonicalToothState;
	detailedCondition?: DetailedToothCondition | undefined;
}

const SURFACE_KEY_TO_NAME: Readonly<Record<ToothSurfaceKey, ToothSurfaceName>> = {
	M: "mesial",
	O: "occlusal",
	D: "distal",
	V: "vestibular",
	L: "oral",
	C: "cervical",
};

const UNIVERSAL_PERMANENT_TO_FDI: Readonly<Record<number, string>> = (() => {
	const map: Record<number, string> = {};
	for (let n = 1; n <= 8; n++) map[n] = String(19 - n); // 1->18 .. 8->11
	for (let n = 9; n <= 16; n++) map[n] = String(20 + (n - 8)); // 9->21 .. 16->28
	for (let n = 17; n <= 24; n++) map[n] = String(55 - n); // 17->38 .. 24->31
	for (let n = 25; n <= 32; n++) map[n] = String(40 + (n - 24)); // 25->41 .. 32->48
	return map;
})();

const UNIVERSAL_DECIDUOUS_TO_FDI: Readonly<Record<string, string>> = {
	A: "55",
	B: "54",
	C: "53",
	D: "52",
	E: "51",
	F: "61",
	G: "62",
	H: "63",
	I: "64",
	J: "65",
	K: "75",
	L: "74",
	M: "73",
	N: "72",
	O: "71",
	P: "81",
	Q: "82",
	R: "83",
	S: "84",
	T: "85",
};

const ROMAN_DECIDUOUS_INDEX: Readonly<Record<string, number>> = {
	I: 1,
	II: 2,
	III: 3,
	IV: 4,
	V: 5,
};

// Numbers 1..10, 19, 20, 29, 30 CANNOT exist in FDI notation; presence in a column proves Universal 1..32.
const UNIVERSAL_ONLY_NUMBERS = new Set<number>([
	1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 19, 20, 29, 30,
]);

const PALMER_MARKERS_RE = /[┘└┐┌⏌⎿⎾⏋]|^(?:UR|UL|LR|LL)\s*[1-8IV]+$|^[+-][1-8IV]+$|^[1-8IV]+[+-]$/i;
const RU_COMPACT_TOKEN_RE = /^([1-8](?:\.?[1-8]))\s*[-–:]\s*([А-ЯЁA-Z0-9]+)(?:\(([^)]+)\))?$/i;
const DENTALPRO_ARCH_CODES: Readonly<Record<string, ArchScopeMarker>> = {
	"100": "all_teeth",
	"101": "upper_jaw",
	"102": "lower_jaw",
};
const STOMX_ARCH_CODES: Readonly<Record<string, ArchScopeMarker>> = {
	JU: "upper_jaw",
	JL: "lower_jaw",
	C: "all_teeth",
};

/**
 * StomX numeric defect_id dictionary (aligned with 89-defect clinical catalog).
 */
const STOMX_DEFECT_MAP: Readonly<Record<string, ParsedToothCondition>> = {
	"1": { state: "Caries" },
	"2": { state: "Pulpitis" },
	"3": { state: "Periodontitis" },
	"4": { state: "Filled" },
	"5": { state: "Crown" },
	"6": { state: "Missing" },
	"7": { state: "Root" },
	"8": { state: "Implant" },
	"9": { state: "Crown", detailedCondition: "implant_crown" },
	"10": { state: "Crown", detailedCondition: "bridge" },
	"11": { state: "Filled", detailedCondition: "veneer" },
	"12": { state: "Filled", detailedCondition: "inlay" },
	"13": { state: "Filled", detailedCondition: "sealant" },
	"14": { state: "Periodontitis", detailedCondition: "parodontosis" },
	"15": { state: "Planned_Crown", detailedCondition: "temporary_crown" },
	"16": { state: "Root", detailedCondition: "post" },
	"17": { state: "Root", detailedCondition: "stump_inlay" },
	"18": { state: "Periodontitis", detailedCondition: "mobility_1" },
	"19": { state: "Periodontitis", detailedCondition: "mobility_2" },
	"20": { state: "Periodontitis", detailedCondition: "mobility_3" },
	"21": { state: "Retained", detailedCondition: "impacted" },
	"22": { state: "Healthy", detailedCondition: "supernumerary" },
	"23": { state: "Healthy", detailedCondition: "brace" },
	"24": { state: "Retained", detailedCondition: "retainer" },
};

function mapSurfaceKeysToNames(keys: readonly ToothSurfaceKey[]): ToothSurfaceName[] {
	return keys.map((key) => SURFACE_KEY_TO_NAME[key]);
}

/**
 * Maps compact Russian and Latin clinical formula codes to DENTE CanonicalToothState
 * (+ optional granular sub-condition).
 */
export function parseFormulaStateToken(
	rawCode: string | null | undefined,
): ParsedToothCondition {
	const trimmed = (rawCode ?? "").trim();
	if (!trimmed) return { state: "Healthy" };

	// Exact script-sensitive codes first: Latin P = Pulpitis, Latin C = Caries, Latin R = Root
	if (trimmed === "P" || trimmed === "p") return { state: "Pulpitis" };
	if (trimmed === "Pt" || trimmed === "PT" || trimmed === "pt") {
		return { state: "Periodontitis" };
	}
	if (trimmed === "R" || trimmed === "r") return { state: "Root" };
	if (trimmed === "N" || trimmed === "n") return { state: "Healthy" };
	if (trimmed === "C" || trimmed === "c") return { state: "Caries" };

	const upper = trimmed.toUpperCase().replace(/Ё/g, "Е");
	if (upper === "С" || upper === "КР" || upper === "КАР") return { state: "Caries" };
	if (upper === "Р" || upper === "ПУЛ" || upper === "ПУЛЬП") return { state: "Pulpitis" };
	if (upper === "ПТ" || upper === "ПЕР" || upper === "ПЕРИОД") {
		return { state: "Periodontitis" };
	}
	if (upper === "П" || upper === "ПЛ" || upper === "F") return { state: "Filled" };
	if (upper === "К" || upper === "КОР" || upper === "CR") return { state: "Crown" };
	if (upper === "О" || upper === "ОТ" || upper === "ОТС" || upper === "X" || upper === "M") {
		return { state: "Missing" };
	}
	if (upper === "ИМ" || upper === "IMP" || upper === "I") return { state: "Implant" };
	if (upper === "ИК" || upper === "КИ" || upper === "IC") {
		return { state: "Crown", detailedCondition: "implant_crown" };
	}
	if (upper === "И" || upper === "МОСТ" || upper === "М" || upper === "BR") {
		return { state: "Crown", detailedCondition: "bridge" };
	}
	if (upper === "В" || upper === "ВКЛ") return { state: "Filled", detailedCondition: "inlay" };
	if (upper === "ВН" || upper === "ВИН") {
		return { state: "Filled", detailedCondition: "veneer" };
	}
	if (upper === "ВК" || upper === "КВ") {
		return { state: "Root", detailedCondition: "stump_inlay" };
	}
	if (upper === "Ш" || upper === "ШТ") return { state: "Root", detailedCondition: "post" };
	if (upper === "ВР" || upper === "ТК") {
		return { state: "Planned_Crown", detailedCondition: "temporary_crown" };
	}
	if (upper === "Г" || upper === "ГЕРМ") {
		return { state: "Filled", detailedCondition: "sealant" };
	}
	if (upper === "ДП" || upper === "ДК" || upper === "ПАР") {
		return { state: "Periodontitis", detailedCondition: "parodontosis" };
	}
	if (upper === "AI" || upper === "A1" || upper === "П1") {
		return { state: "Periodontitis", detailedCondition: "mobility_1" };
	}
	if (upper === "AII" || upper === "A2" || upper === "П2") {
		return { state: "Periodontitis", detailedCondition: "mobility_2" };
	}
	if (upper === "AIII" || upper === "A3" || upper === "П3") {
		return { state: "Periodontitis", detailedCondition: "mobility_3" };
	}
	if (upper === "РЕТ") return { state: "Retained", detailedCondition: "impacted" };
	if (upper === "СВ" || upper === "СВК") {
		return { state: "Healthy", detailedCondition: "supernumerary" };
	}
	if (upper === "БР") return { state: "Healthy", detailedCondition: "brace" };
	if (upper === "РЕТН") return { state: "Retained", detailedCondition: "retainer" };
	if (upper === "0" || upper === "З" || upper === "Н" || upper === "ИНТ") {
		return { state: "Healthy" };
	}

	if (STOMX_DEFECT_MAP[upper]) return STOMX_DEFECT_MAP[upper];

	const sharedNormalized = normalizeToothState(trimmed);
	return { state: sharedNormalized === "Healthy" ? "Healthy" : sharedNormalized };
}

export function mapFormulaStateToken(
	rawCode: string | null | undefined,
): CanonicalToothState {
	return parseFormulaStateToken(rawCode).state;
}

/**
 * Phase A: Detect table-level dental notation from a sample of values and metadata.
 */
export function detectTableToothNotation(
	sampleValues: readonly (string | null | undefined)[],
	context?: {
		vendorId?: string | undefined;
		columnName?: string | undefined;
		tableName?: string | undefined;
	},
): TableToothNotationDetection {
	const evidence: string[] = [];
	const vendor = (context?.vendorId ?? "").toLowerCase();
	const colLower = (context?.columnName ?? "").toLowerCase();

	let universalOnlyHits = 0;
	let deciduousLetterHits = 0;
	let palmerHits = 0;
	let fdiHits = 0;
	let dentalProArchHits = 0;
	let stomxArchHits = 0;
	let ruCompactHits = 0;
	let freeTextHits = 0;

	for (const raw of sampleValues) {
		const trimmed = (raw ?? "").trim();
		if (!trimmed) continue;

		if (trimmed in DENTALPRO_ARCH_CODES) dentalProArchHits++;
		if (trimmed.toUpperCase() in STOMX_ARCH_CODES) stomxArchHits++;
		if (PALMER_MARKERS_RE.test(trimmed)) palmerHits++;
		if (
			RU_COMPACT_TOKEN_RE.test(trimmed) ||
			/\b[1-8][1-8]\s*[-–:]\s*[А-ЯЁA-Z]+/i.test(trimmed)
		) {
			ruCompactHits++;
		}
		if (/^[A-T]$/i.test(trimmed)) deciduousLetterHits++;
		if (/^\d{1,2}$/.test(trimmed)) {
			const num = Number(trimmed);
			if (UNIVERSAL_ONLY_NUMBERS.has(num)) universalOnlyHits++;
			if (isValidFdiToothNumber(num)) fdiHits++;
		} else if (/^[1-8]\.[1-8]$/.test(trimmed)) {
			fdiHits++;
		} else if (trimmed.split(/\s+/).length >= 3 && /\b[1-8]\.?[1-8]\b/.test(trimmed)) {
			freeTextHits++;
		}
	}

	if (dentalProArchHits > 0 || (vendor === "dentalpro" && fdiHits > 0)) {
		evidence.push(`dentalpro_markers=${dentalProArchHits},fdi=${fdiHits}`);
		return { notation: "dentalpro_fdi_jaws", confidence: 0.96, evidence };
	}
	if (stomxArchHits > 0 || (vendor === "stomx" && /tooth|defect|formula/.test(colLower))) {
		evidence.push(`stomx_markers=${stomxArchHits}`);
		return { notation: "stomx_id_catalog", confidence: 0.95, evidence };
	}
	if (palmerHits > 0) {
		evidence.push(`palmer_glyphs=${palmerHits}`);
		return { notation: "palmer", confidence: 0.96, evidence };
	}
	if (
		universalOnlyHits > 0 ||
		deciduousLetterHits >= 2 ||
		(universalOnlyHits > 0 && deciduousLetterHits > 0)
	) {
		evidence.push(
			`universal_only=${universalOnlyHits},deciduous=${deciduousLetterHits}`,
		);
		return { notation: "universal_1_32", confidence: 0.97, evidence };
	}
	if (ruCompactHits > 0) {
		evidence.push(`ru_compact=${ruCompactHits}`);
		return { notation: "ru_letter_formula", confidence: 0.94, evidence };
	}
	if (fdiHits > 0) {
		evidence.push(`fdi=${fdiHits}`);
		return { notation: "fdi", confidence: 0.95, evidence };
	}
	if (freeTextHits > 0) {
		evidence.push(`free_text=${freeTextHits}`);
		return { notation: "free_text_extract", confidence: 0.72, evidence };
	}

	return { notation: "fdi", confidence: 0.5, evidence: ["default_fdi_fallback"] };
}

function parsePalmerToken(raw: string): string | null {
	const cleaned = raw.trim().replace(/\s+/g, "");
	if (!cleaned) return null;

	const prefixQuad = /^(UR|UL|LR|LL)([1-8]|IV|III|II|I|V)$/i.exec(cleaned);
	if (prefixQuad) {
		const quadRaw = prefixQuad[1];
		const posRaw = prefixQuad[2];
		if (!quadRaw || !posRaw) return null;
		const quadCode = quadRaw.toUpperCase();
		const posToken = posRaw.toUpperCase();
		const romPos = ROMAN_DECIDUOUS_INDEX[posToken];
		const isDecid = romPos !== undefined;
		const pos = romPos ?? Number(posToken);
		const quadMap: Record<string, number> = isDecid
			? { UR: 5, UL: 6, LL: 7, LR: 8 }
			: { UR: 1, UL: 2, LL: 3, LR: 4 };
		const quadNum = quadMap[quadCode];
		if (!quadNum) return null;
		const fdi = `${quadNum}${pos}`;
		return isValidFdiToothNumber(Number(fdi)) ? fdi : null;
	}

	const parsePos = (tok: string): { pos: number; deciduous: boolean } | null => {
		const up = tok.toUpperCase();
		const romVal = ROMAN_DECIDUOUS_INDEX[up];
		if (romVal !== undefined) {
			return { pos: romVal, deciduous: true };
		}
		if (/^[1-8]$/.test(up)) return { pos: Number(up), deciduous: false };
		return null;
	};

	const rightSym = /^([1-8]|IV|III|II|I|V)([┘⏌┐⏋+-])$/i.exec(cleaned);
	if (rightSym) {
		const posStr = rightSym[1];
		const sym = rightSym[2];
		if (!posStr || !sym) return null;
		const parsed = parsePos(posStr);
		if (!parsed) return null;
		const baseQuad = sym === "┘" || sym === "⏌" || sym === "+" ? 1 : 4;
		const quad = parsed.deciduous ? baseQuad + 4 : baseQuad;
		const fdi = `${quad}${parsed.pos}`;
		return isValidFdiToothNumber(Number(fdi)) ? fdi : null;
	}

	const leftSym = /^([└⎿┌⏋+-])([1-8]|IV|III|II|I|V)$/i.exec(cleaned);
	if (leftSym) {
		const sym = leftSym[1];
		const posStr = leftSym[2];
		if (!sym || !posStr) return null;
		const parsed = parsePos(posStr);
		if (!parsed) return null;
		const baseQuad = sym === "└" || sym === "⎿" || sym === "+" ? 2 : 3;
		const quad = parsed.deciduous ? baseQuad + 4 : baseQuad;
		const fdi = `${quad}${parsed.pos}`;
		return isValidFdiToothNumber(Number(fdi)) ? fdi : null;
	}

	return null;
}

function normalizeToothNumberWithNotation(
	rawToken: string,
	notation: ToothNotationMode,
): {
	toothFdi: string | null;
	archScope?: ArchScopeMarker | undefined;
	usedNotation: ToothNotationMode;
} {
	const cleaned = rawToken.trim().replace(/\s+/g, "");
	if (!cleaned) return { toothFdi: null, usedNotation: notation };

	const upper = cleaned.toUpperCase();
	if (notation === "dentalpro_fdi_jaws" && cleaned in DENTALPRO_ARCH_CODES) {
		return {
			toothFdi: null,
			archScope: DENTALPRO_ARCH_CODES[cleaned],
			usedNotation: "dentalpro_fdi_jaws",
		};
	}
	if (notation === "stomx_id_catalog" && upper in STOMX_ARCH_CODES) {
		return {
			toothFdi: null,
			archScope: STOMX_ARCH_CODES[upper],
			usedNotation: "stomx_id_catalog",
		};
	}
	if (notation === "auto") {
		if (cleaned in DENTALPRO_ARCH_CODES) {
			return {
				toothFdi: null,
				archScope: DENTALPRO_ARCH_CODES[cleaned],
				usedNotation: "dentalpro_fdi_jaws",
			};
		}
		if (upper in STOMX_ARCH_CODES) {
			return {
				toothFdi: null,
				archScope: STOMX_ARCH_CODES[upper],
				usedNotation: "stomx_id_catalog",
			};
		}
	}

	if (notation === "palmer" || (notation === "auto" && PALMER_MARKERS_RE.test(cleaned))) {
		const palmerFdi = parsePalmerToken(cleaned);
		if (palmerFdi) return { toothFdi: palmerFdi, usedNotation: "palmer" };
	}

	if (notation === "universal_1_32") {
		const decidFdi = UNIVERSAL_DECIDUOUS_TO_FDI[upper];
		if (/^[A-T]$/i.test(upper) && decidFdi) {
			return {
				toothFdi: decidFdi,
				usedNotation: "universal_1_32",
			};
		}
		if (/^\d{1,2}$/.test(cleaned)) {
			const num = Number(cleaned);
			const fdi = UNIVERSAL_PERMANENT_TO_FDI[num];
			if (fdi) return { toothFdi: fdi, usedNotation: "universal_1_32" };
		}
		return { toothFdi: null, usedNotation: "universal_1_32" };
	}

	if (notation === "auto") {
		const decidFdi = UNIVERSAL_DECIDUOUS_TO_FDI[upper];
		if (/^[A-T]$/i.test(upper) && decidFdi) {
			return {
				toothFdi: decidFdi,
				usedNotation: "universal_1_32",
			};
		}
		// Single-digit 1..9 is unambiguously non-FDI; 2-digit 19/20/29/30 stay rejected in single-cell auto mode unless table disambiguation confirms Universal.
		if (/^[1-9]$/.test(cleaned)) {
			const num = Number(cleaned);
			const univFdi = UNIVERSAL_PERMANENT_TO_FDI[num];
			if (univFdi) {
				return {
					toothFdi: univFdi,
					usedNotation: "universal_1_32",
				};
			}
		}
	}

	const dotted = /^([1-8])\.([1-8])$/.exec(cleaned);
	if (dotted) {
		const fdi = `${dotted[1]}${dotted[2]}`;
		if (isValidFdiToothNumber(Number(fdi))) {
			return { toothFdi: fdi, usedNotation: notation === "auto" ? "fdi" : notation };
		}
	}

	if (/^\d{2}$/.test(cleaned) && isValidFdiToothNumber(Number(cleaned))) {
		return { toothFdi: cleaned, usedNotation: notation === "auto" ? "fdi" : notation };
	}

	return { toothFdi: null, usedNotation: notation };
}

function extractFreeTextToothRecords(raw: string): CanonicalToothRecord[] {
	const text = raw.trim();
	if (!text) return [];
	const records: CanonicalToothRecord[] = [];
	const lower = text.toLowerCase();

	let inferred: ParsedToothCondition = { state: "Caries" };
	if (/удален|отсутств|экстракц/.test(lower)) inferred = { state: "Missing" };
	else if (/периодонтит/.test(lower)) inferred = { state: "Periodontitis" };
	else if (/пульпит/.test(lower)) inferred = { state: "Pulpitis" };
	else if (/кариес/.test(lower)) inferred = { state: "Caries" };
	else if (/имплант/.test(lower)) inferred = { state: "Implant" };
	else if (/коронк/.test(lower)) inferred = { state: "Crown" };
	else if (/пломб|реставрац/.test(lower)) inferred = { state: "Filled" };
	else if (/корен/.test(lower)) inferred = { state: "Root" };
	else if (/винир/.test(lower)) inferred = { state: "Filled", detailedCondition: "veneer" };
	else if (/вкладк/.test(lower)) inferred = { state: "Filled", detailedCondition: "inlay" };

	const surfaceHits = normalizeCanonicalSurfaces(text);
	const toothMatches = text.match(/\b([1-8]\.?[1-8])\b/g) ?? [];
	const seen = new Set<string>();

	for (const match of toothMatches) {
		const fdi = match.replace(".", "");
		if (!isValidFdiToothNumber(Number(fdi)) || seen.has(fdi)) continue;
		seen.add(fdi);
		records.push({
			toothFdi: fdi,
			state: inferred.state,
			...(inferred.detailedCondition !== undefined
				? { detailedCondition: inferred.detailedCondition }
				: {}),
			surfaceKeys: surfaceHits,
			surfaces: mapSurfaceKeysToNames(surfaceHits),
			sourceNotation: "free_text_extract",
			rawToken: text.slice(0, 240),
			confidence: 0.7,
		});
	}

	return records;
}

/**
 * Phase B: Converts any single tooth value, compact formula string, or free-text note
 * into canonical FDI tooth records using explicit or table-inferred notation.
 */
export function convertToothFormula(
	raw: string | null | undefined,
	options?: {
		notation?: ToothNotationMode | undefined;
		defaultState?: CanonicalToothState | undefined;
		rawStateToken?: string | null | undefined;
		rawSurfaceToken?: string | null | undefined;
		rawIcd10Token?: string | null | undefined;
	},
): ToothFormulaConversionResult {
	const text = (raw ?? "").trim();
	const notation: ToothNotationMode = options?.notation ?? "auto";
	if (!text) {
		return {
			detectedNotation: notation,
			records: [],
			archScopes: [],
			unparsedTokens: [],
		};
	}

	const defaultSurfaceKeys = normalizeCanonicalSurfaces(options?.rawSurfaceToken);
	const defaultIcd = options?.rawIcd10Token
		? normalizeDentalIcd10Code(options.rawIcd10Token) ?? undefined
		: undefined;
	const defaultParsed: ParsedToothCondition = options?.rawStateToken
		? parseFormulaStateToken(options.rawStateToken)
		: { state: options?.defaultState ?? "Healthy" };

	if (notation === "free_text_extract") {
		const extracted = extractFreeTextToothRecords(text);
		return {
			detectedNotation: "free_text_extract",
			records: extracted,
			archScopes: [],
			unparsedTokens: extracted.length === 0 ? [text] : [],
		};
	}

	const tokens = text
		.split(/[\s,;]+/)
		.map((t) => t.trim())
		.filter((t) => t.length > 0);

	const records: CanonicalToothRecord[] = [];
	const archScopes: ToothFormulaConversionResult["archScopes"] = [];
	const unparsedTokens: string[] = [];

	const firstToken = tokens[0];
	if (tokens.length === 1 && firstToken && !RU_COMPACT_TOKEN_RE.test(firstToken)) {
		const single = normalizeToothNumberWithNotation(firstToken, notation);
		if (single.archScope) {
			archScopes.push({
				scope: single.archScope,
				rawToken: firstToken,
				sourceNotation: single.usedNotation,
				state: defaultParsed.state,
				...(defaultParsed.detailedCondition !== undefined
					? { detailedCondition: defaultParsed.detailedCondition }
					: {}),
			});
			return {
				detectedNotation: single.usedNotation,
				records: [],
				archScopes,
				unparsedTokens: [],
			};
		}
		if (single.toothFdi) {
			records.push({
				toothFdi: single.toothFdi,
				state: defaultParsed.state,
				...(defaultParsed.detailedCondition !== undefined
					? { detailedCondition: defaultParsed.detailedCondition }
					: {}),
				surfaceKeys: defaultSurfaceKeys,
				surfaces: mapSurfaceKeysToNames(defaultSurfaceKeys),
				...(defaultIcd !== undefined ? { icd10Code: defaultIcd } : {}),
				sourceNotation: single.usedNotation,
				rawToken: firstToken,
				confidence:
					notation !== "auto"
						? 0.98
						: single.usedNotation === "universal_1_32"
							? 0.6
							: 0.94,
			});
			return {
				detectedNotation: single.usedNotation,
				records,
				archScopes: [],
				unparsedTokens: [],
			};
		}
		const freeRecords = extractFreeTextToothRecords(text);
		if (freeRecords.length > 0) {
			return {
				detectedNotation: "free_text_extract",
				records: freeRecords,
				archScopes: [],
				unparsedTokens: [],
			};
		}
		return {
			detectedNotation: notation,
			records: [],
			archScopes: [],
			unparsedTokens: [text],
		};
	}

	let resolvedNotation: ToothNotationMode = notation;
	for (const token of tokens) {
		const compactMatch = RU_COMPACT_TOKEN_RE.exec(token);
		if (compactMatch) {
			const rawToothPart = compactMatch[1];
			const codePart = compactMatch[2];
			if (!rawToothPart || !codePart) continue;
			const rawTooth = rawToothPart.replace(".", "");
			const surfacePart = compactMatch[3];
			const toothRes = normalizeToothNumberWithNotation(
				rawTooth,
				notation === "ru_letter_formula" ? "fdi" : notation,
			);
			if (toothRes.toothFdi) {
				const parsedCond = parseFormulaStateToken(codePart);
				const surfKeys = surfacePart
					? normalizeCanonicalSurfaces(surfacePart)
					: defaultSurfaceKeys;
				resolvedNotation = notation === "auto" ? "ru_letter_formula" : notation;
				records.push({
					toothFdi: toothRes.toothFdi,
					state: parsedCond.state,
					...(parsedCond.detailedCondition !== undefined
						? { detailedCondition: parsedCond.detailedCondition }
						: {}),
					surfaceKeys: surfKeys,
					surfaces: mapSurfaceKeysToNames(surfKeys),
					...(defaultIcd !== undefined ? { icd10Code: defaultIcd } : {}),
					sourceNotation: resolvedNotation,
					rawToken: token,
					confidence: 0.95,
				});
				continue;
			}
		}

		const direct = normalizeToothNumberWithNotation(token, notation);
		if (direct.archScope) {
			archScopes.push({
				scope: direct.archScope,
				rawToken: token,
				sourceNotation: direct.usedNotation,
				state: defaultParsed.state,
				...(defaultParsed.detailedCondition !== undefined
					? { detailedCondition: defaultParsed.detailedCondition }
					: {}),
			});
			resolvedNotation = direct.usedNotation;
		} else if (direct.toothFdi) {
			resolvedNotation = direct.usedNotation;
			records.push({
				toothFdi: direct.toothFdi,
				state: defaultParsed.state,
				...(defaultParsed.detailedCondition !== undefined
					? { detailedCondition: defaultParsed.detailedCondition }
					: {}),
				surfaceKeys: defaultSurfaceKeys,
				surfaces: mapSurfaceKeysToNames(defaultSurfaceKeys),
				...(defaultIcd !== undefined ? { icd10Code: defaultIcd } : {}),
				sourceNotation: direct.usedNotation,
				rawToken: token,
				confidence: 0.94,
			});
		} else {
			unparsedTokens.push(token);
		}
	}

	if (records.length === 0 && archScopes.length === 0) {
		const freeRecords = extractFreeTextToothRecords(text);
		if (freeRecords.length > 0) {
			return {
				detectedNotation: "free_text_extract",
				records: freeRecords,
				archScopes: [],
				unparsedTokens: [],
			};
		}
	}

	return {
		detectedNotation: resolvedNotation,
		records,
		archScopes,
		unparsedTokens,
	};
}
