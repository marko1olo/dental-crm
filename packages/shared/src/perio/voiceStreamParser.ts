/**
 * packages/shared/src/perio/voiceStreamParser.ts
 *
 * Zero-LLM deterministic streaming voice command & 6-point probing parser
 * for SEPA / WHO full-arch periodontal charting.
 */

import { z } from "zod";
import type { PerioSiteKey } from "./typesSites.js";
import type { PerioToothRecord } from "./typesTeeth.js";

export type PerioProbeTargetKind = "natural_tooth" | "implant_sulcus";

export interface SepaProbingCursorStep {
	readonly index: number;
	readonly toothNumber: number;
	readonly aspect: "buccal" | "lingual";
	readonly siteKeys: readonly [PerioSiteKey, PerioSiteKey, PerioSiteKey];
	readonly targetKind: PerioProbeTargetKind;
}

export const SEPA_UPPER_BUCCAL_ORDER: readonly number[] = [
	18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28,
];
export const SEPA_UPPER_LINGUAL_ORDER: readonly number[] = [
	28, 27, 26, 25, 24, 23, 22, 21, 11, 12, 13, 14, 15, 16, 17, 18,
];
export const SEPA_LOWER_BUCCAL_ORDER: readonly number[] = [
	38, 37, 36, 35, 34, 33, 32, 31, 41, 42, 43, 44, 45, 46, 47, 48,
];
export const SEPA_LOWER_LINGUAL_ORDER: readonly number[] = [
	48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38,
];

const PERMANENT_FDI_SET = new Set<number>([
	...SEPA_UPPER_BUCCAL_ORDER,
	...SEPA_LOWER_BUCCAL_ORDER,
]);

export interface PerioVoiceToothAvailability {
	readonly toothNumber: number;
	readonly isMissing?: boolean | undefined;
	readonly isPontic?: boolean | undefined;
	readonly isImplant?: boolean | undefined;
}

/**
 * Builds the canonical SEPA/WHO 4-segment probing route:
 * 1) 18->11->21->28 buccal
 * 2) 28->21->11->18 lingual/palatal
 * 3) 38->31->41->48 buccal
 * 4) 48->41->31->38 lingual
 *
 * Missing teeth and pontics are skipped automatically; implants are NEVER skipped
 * and are explicitly flagged as `implant_sulcus`.
 */
export function buildSepaProbingRoute(
	teethAvailability: readonly PerioVoiceToothAvailability[],
): readonly SepaProbingCursorStep[] {
	const byTooth = new Map<number, PerioVoiceToothAvailability>();
	for (const entry of teethAvailability) {
		byTooth.set(entry.toothNumber, entry);
	}

	const segments: ReadonlyArray<{
		readonly order: readonly number[];
		readonly aspect: "buccal" | "lingual";
		readonly siteKeys: readonly [PerioSiteKey, PerioSiteKey, PerioSiteKey];
	}> = [
		{
			order: SEPA_UPPER_BUCCAL_ORDER,
			aspect: "buccal",
			siteKeys: ["distoBuccal", "midBuccal", "mesioBuccal"],
		},
		{
			order: SEPA_UPPER_LINGUAL_ORDER,
			aspect: "lingual",
			siteKeys: ["mesioLingual", "midLingual", "distoLingual"],
		},
		{
			order: SEPA_LOWER_BUCCAL_ORDER,
			aspect: "buccal",
			siteKeys: ["distoBuccal", "midBuccal", "mesioBuccal"],
		},
		{
			order: SEPA_LOWER_LINGUAL_ORDER,
			aspect: "lingual",
			siteKeys: ["mesioLingual", "midLingual", "distoLingual"],
		},
	];

	const steps: SepaProbingCursorStep[] = [];
	for (const segment of segments) {
		for (const toothNumber of segment.order) {
			const meta = byTooth.get(toothNumber);
			const isAbsent = Boolean(meta?.isMissing) || Boolean(meta?.isPontic);
			// Critical clinical invariant: implants are NEVER skipped during perio charting
			if (isAbsent && !meta?.isImplant) {
				continue;
			}
			const isUpperLeftOrLowerRight =
				(toothNumber >= 21 && toothNumber <= 28) ||
				(toothNumber >= 41 && toothNumber <= 48);
			const directedSites: readonly [PerioSiteKey, PerioSiteKey, PerioSiteKey] =
				segment.aspect === "buccal"
					? isUpperLeftOrLowerRight
						? ["mesioBuccal", "midBuccal", "distoBuccal"]
						: ["distoBuccal", "midBuccal", "mesioBuccal"]
					: isUpperLeftOrLowerRight
						? ["distoLingual", "midLingual", "mesioLingual"]
						: ["mesioLingual", "midLingual", "distoLingual"];

			steps.push({
				index: steps.length,
				toothNumber,
				aspect: segment.aspect,
				siteKeys: directedSites,
				targetKind: meta?.isImplant ? "implant_sulcus" : "natural_tooth",
			});
		}
	}
	return steps;
}

const RUSSIAN_NUMBER_WORDS: Readonly<Record<string, number>> = {
	ноль: 0,
	нуль: 0,
	один: 1,
	одна: 1,
	единица: 1,
	раз: 1,
	два: 2,
	две: 2,
	двойка: 2,
	три: 3,
	тройка: 3,
	четыре: 4,
	четвёрка: 4,
	четверка: 4,
	пять: 5,
	пятёрка: 5,
	пятерка: 5,
	шесть: 6,
	шестёрка: 6,
	шестерка: 6,
	семь: 7,
	семёрка: 7,
	семерка: 7,
	восемь: 8,
	восьмёрка: 8,
	восьмерка: 8,
	девять: 9,
	девятка: 9,
	десять: 10,
	одиннадцать: 11,
	двенадцать: 12,
	тринадцать: 13,
	четырнадцать: 14,
	пятнадцать: 15,
};

export type PerioVoiceCommand =
	| { readonly type: "set_triplet_depths"; readonly depths: readonly [number, number, number] }
	| { readonly type: "set_bop"; readonly value: boolean }
	| { readonly type: "set_suppuration"; readonly value: boolean }
	| { readonly type: "set_plaque"; readonly value: boolean }
	| { readonly type: "set_calculus"; readonly value: boolean }
	| { readonly type: "set_recession"; readonly recessionMm: number }
	| { readonly type: "set_mobility"; readonly grade: 0 | 1 | 2 | 3 }
	| { readonly type: "set_furcation"; readonly grade: 0 | 1 | 2 | 3 | 4 }
	| { readonly type: "jump_tooth"; readonly toothNumber: number }
	| { readonly type: "switch_aspect"; readonly aspect: "buccal" | "lingual" }
	| { readonly type: "next_tooth" }
	| { readonly type: "prev_step" }
	| { readonly type: "undo_last" }
	| { readonly type: "mark_missing" }
	| { readonly type: "mark_implant" }
	| { readonly type: "fill_empty_norm" };

function clampDepth(n: number): number {
	return Math.max(0, Math.min(20, Math.round(n)));
}

function tokenizeNormalizedWords(rawTranscript: string): string[] {
	return rawTranscript
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/[-–—/|,.;:!?]+/g, " ")
		.trim()
		.split(/\s+/)
		.filter((token) => token.length > 0);
}

function parseSingleDepthToken(token: string): number | null {
	if (/^\d{1,2}$/.test(token)) {
		const parsed = Number.parseInt(token, 10);
		return parsed >= 0 && parsed <= 20 ? parsed : null;
	}
	const mapped = RUSSIAN_NUMBER_WORDS[token];
	return mapped !== undefined ? mapped : null;
}

/**
 * Deterministic Russian voice command parser (`0` external LLM tokens).
 * Supports continuous STT chunks, hyphenated/space triplets (`три-два-четыре`),
 * glued STT strings (`324 -> [3, 2, 4]`), site pathology flags, cursor control,
 * and `fill_empty_only` physiological norm batching.
 */
export function parsePerioVoiceChunk(rawTranscript: string): readonly PerioVoiceCommand[] {
	const cleaned = rawTranscript.trim();
	if (!cleaned) return [];
	const tokens = tokenizeNormalizedWords(cleaned);
	if (tokens.length === 0) return [];

	const commands: PerioVoiceCommand[] = [];
	const pendingDepths: number[] = [];

	const flushDepthTriplets = () => {
		while (pendingDepths.length >= 3) {
			const d1 = pendingDepths.shift();
			const d2 = pendingDepths.shift();
			const d3 = pendingDepths.shift();
			if (d1 !== undefined && d2 !== undefined && d3 !== undefined) {
				commands.push({
					type: "set_triplet_depths",
					depths: [clampDepth(d1), clampDepth(d2), clampDepth(d3)],
				});
			}
		}
	};

	for (let i = 0; i < tokens.length; i += 1) {
		const tok = tokens[i] ?? "";
		const next = tokens[i + 1] ?? "";

		if (tok === "зуб" || tok === "сегмент" || tok === "позиция") {
			flushDepthTriplets();
			pendingDepths.length = 0;
			if (/^\d{2}$/.test(next)) {
				const candidate = Number.parseInt(next, 10);
				if (PERMANENT_FDI_SET.has(candidate)) {
					commands.push({ type: "jump_tooth", toothNumber: candidate });
					i += 1;
					continue;
				}
			}
			const nextTwo = tokens[i + 2] ?? "";
			const dA = parseSingleDepthToken(next);
			const dB = parseSingleDepthToken(nextTwo);
			if (dA !== null && dB !== null && dA >= 1 && dA <= 4 && dB >= 1 && dB <= 8) {
				const candidate = dA * 10 + dB;
				if (PERMANENT_FDI_SET.has(candidate)) {
					commands.push({ type: "jump_tooth", toothNumber: candidate });
					i += 2;
					continue;
				}
			}
			continue;
		}

		if (
			tok === "норма" ||
			tok === "интактные" ||
			(tok === "все" && next === "норма") ||
			(tok === "заполнить" && next.startsWith("норм"))
		) {
			flushDepthTriplets();
			pendingDepths.length = 0;
			commands.push({ type: "fill_empty_norm" });
			if (tok === "все" || tok === "заполнить") i += 1;
			continue;
		}

		if (tok.startsWith("вест") || tok.startsWith("щеч") || tok === "снаружи" || tok.startsWith("буккал")) {
			commands.push({ type: "switch_aspect", aspect: "buccal" });
			continue;
		}
		if (
			tok.startsWith("неб") ||
			tok.startsWith("языч") ||
			tok.startsWith("лингв") ||
			tok.startsWith("орал") ||
			tok === "изнутри"
		) {
			commands.push({ type: "switch_aspect", aspect: "lingual" });
			continue;
		}

		if (tok === "дальше" || tok === "следующий" || tok === "далее" || tok === "пропустить") {
			flushDepthTriplets();
			commands.push({ type: "next_tooth" });
			continue;
		}
		if (tok === "назад" || tok === "обратно" || tok === "предыдущий") {
			pendingDepths.length = 0;
			commands.push({ type: "prev_step" });
			continue;
		}
		if (tok === "исправь" || tok === "отмена" || tok === "стереть" || tok === "сброс") {
			pendingDepths.length = 0;
			commands.push({ type: "undo_last" });
			continue;
		}

		if (tok.startsWith("удал") || tok.startsWith("отсутств") || (tok === "нет" && next.startsWith("зуб"))) {
			pendingDepths.length = 0;
			commands.push({ type: "mark_missing" });
			if (tok === "нет") i += 1;
			continue;
		}
		if (tok.startsWith("имплант")) {
			commands.push({ type: "mark_implant" });
			continue;
		}

		if (tok.startsWith("кров") || tok === "кровит" || tok === "боп" || tok === "bop") {
			commands.push({ type: "set_bop", value: true });
			continue;
		}
		if (tok.startsWith("гно") || tok.startsWith("экссудат")) {
			commands.push({ type: "set_suppuration", value: true });
			continue;
		}
		if (tok.startsWith("налет")) {
			commands.push({ type: "set_plaque", value: true });
			continue;
		}
		if (tok.startsWith("камен") || tok.startsWith("камн")) {
			commands.push({ type: "set_calculus", value: true });
			continue;
		}

		if (tok.startsWith("рецесс")) {
			const val = parseSingleDepthToken(next);
			if (val !== null) {
				commands.push({ type: "set_recession", recessionMm: Math.min(15, Math.abs(val)) });
				i += 1;
			}
			continue;
		}
		if (tok.startsWith("подвиж")) {
			const val = parseSingleDepthToken(next);
			if (val !== null && val >= 0 && val <= 3) {
				const grade = val === 0 || val === 1 || val === 2 || val === 3 ? val : 0;
				commands.push({ type: "set_mobility", grade });
				i += 1;
			}
			continue;
		}
		if (tok.startsWith("фуркац")) {
			const val = parseSingleDepthToken(next);
			if (val !== null && val >= 0 && val <= 4) {
				const grade = val === 0 || val === 1 || val === 2 || val === 3 || val === 4 ? val : 0;
				commands.push({ type: "set_furcation", grade });
				i += 1;
			}
			continue;
		}

		// Glued 3-digit STT output: "324" -> [3, 2, 4]
		if (/^\d{3}$/.test(tok)) {
			const d1 = Number.parseInt(tok[0] ?? "0", 10);
			const d2 = Number.parseInt(tok[1] ?? "0", 10);
			const d3 = Number.parseInt(tok[2] ?? "0", 10);
			commands.push({
				type: "set_triplet_depths",
				depths: [clampDepth(d1), clampDepth(d2), clampDepth(d3)],
			});
			continue;
		}

		const depthVal = parseSingleDepthToken(tok);
		if (depthVal !== null) {
			pendingDepths.push(depthVal);
			flushDepthTriplets();
		}
	}

	return commands;
}

/**
 * Applies a non-destructive physiological norm batch (`fill_empty_only`).
 * Only teeth where ALL 6 sites still have `probingDepthMm === 0 && !bleedingOnProbing && !suppuration`
 * receive default norm values (2 mm probing depth, 0 mm recession), preserving already charted pathology.
 */
export function applyFillEmptyPerioNorm(
	teeth: readonly PerioToothRecord[],
): readonly PerioToothRecord[] {
	return teeth.map((tooth) => {
		if (tooth.isMissing) return tooth;
		const sites = [
			tooth.distoBuccal,
			tooth.midBuccal,
			tooth.mesioBuccal,
			tooth.distoLingual,
			tooth.midLingual,
			tooth.mesioLingual,
		];
		const isUntouched = sites.every(
			(s) =>
				s.probingDepthMm === 0 &&
				s.gingivalMarginMm === 0 &&
				!s.bleedingOnProbing &&
				!s.suppuration,
		);
		if (!isUntouched) return tooth;

		const normSite = (s: PerioToothRecord["midBuccal"]) => ({
			...s,
			probingDepthMm: 2,
			gingivalMarginMm: 0,
			bleedingOnProbing: false,
		});
		return {
			...tooth,
			distoBuccal: normSite(tooth.distoBuccal),
			midBuccal: normSite(tooth.midBuccal),
			mesioBuccal: normSite(tooth.mesioBuccal),
			distoLingual: normSite(tooth.distoLingual),
			midLingual: normSite(tooth.midLingual),
			mesioLingual: normSite(tooth.mesioLingual),
		};
	});
}

export const scheduleSptRecallBodySchema = z
	.object({
		snapshotId: z.string().uuid().optional(),
		intervalMonths: z.number().int().min(1).max(12).default(3),
		preferredChannel: z.enum(["telegram", "whatsapp", "sms", "portal"]).optional(),
		note: z.string().trim().max(400).optional(),
	})
	.strict();
export type ScheduleSptRecallBody = z.infer<typeof scheduleSptRecallBodySchema>;
