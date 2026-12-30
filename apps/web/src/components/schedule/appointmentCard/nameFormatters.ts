import type { Appointment } from "@dental/shared";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";

function readCardApptProp(obj: unknown, key: string): unknown {
	return isPlainRecord(obj) ? obj[key] : undefined;
}

export type ExtendedAppointmentTeeth = Omit<Partial<Appointment>, "toothNumber"> & {
	teeth?: unknown;
	toothNumber?: unknown;
	tooth?: unknown;
	comment?: string | null | undefined;
};

const FDI_SINGLE_RE = /^(?:[1-4][1-8]|[5-8][1-5])$/;
const FDI_RANGE_RE = /^([1-4][1-8]|[5-8][1-5])\s*[–—-]\s*([1-4][1-8]|[5-8][1-5])$/;

function normalizeFdiToken(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	if (FDI_SINGLE_RE.test(trimmed)) return trimmed;
	const dotted = trimmed.match(/^([1-4]\.[1-8]|[5-8]\.[1-5])$/);
	if (dotted?.[1]) return dotted[1].replace(".", "");
	const rangeMatch = trimmed.match(FDI_RANGE_RE);
	if (rangeMatch?.[1] && rangeMatch[2]) {
		return `${rangeMatch[1]}–${rangeMatch[2]}`;
	}
	return null;
}

function pushUniqueTooth(target: string[], seen: Set<string>, token: string | null): void {
	if (!token) return;
	if (FDI_SINGLE_RE.test(token)) {
		const alreadyCoveredByRange = target.some((item) => {
			const rm = item.match(FDI_RANGE_RE);
			return rm ? rm[1] === token || rm[2] === token : false;
		});
		if (alreadyCoveredByRange) return;
	}
	if (!seen.has(token)) {
		seen.add(token);
		target.push(token);
	}
}

/**
 * Parses explicit user input like "16, 17, 26", "11-21", "зубы 24 25" into normalized FDI tokens.
 */
export function parseTeethInput(raw: string | null | undefined): string[] {
	if (!raw || typeof raw !== "string") return [];
	const out: string[] = [];
	const seen = new Set<string>();
	const cleaned = raw
		.replace(/(?<![\p{L}\p{N}_])(?:зуб(?:ы|а|у|ов|ах|ам|ами)?|fdi)(?![\p{L}\p{N}_])/giu, " ")
		.replace(/[#№:]/g, " ");
	const parts = cleaned.split(/[,;+/\\\s]+(?![–—-])|\s+и\s+/i);
	for (const part of parts) {
		const normalized = normalizeFdiToken(part);
		if (normalized) {
			pushUniqueTooth(out, seen, normalized);
		}
	}
	return out;
}

const NON_DENTAL_PREFIX_RE = /(?:каб(?:инет)?\.?|кресл[оа]|этап|шаг|№|дом|кв\.?|тел\.?|через|от|до|корп(?:ус)?|стр(?:оение)?|офис)\s*$/i;
const NON_DENTAL_DOTTED_PREFIX_RE = /(?:рн|ph|p\.?h\.?|верси[яию]|в\.|v\.?|п\.|раздел|гл\.|табл\.|рис\.|торк|ш[ии]р(?:ин\p{L}*)?\.?|дл(?:ин\p{L}*)?\.?|диам(?:етр\p{L}*)?\.?|темп(?:ератур\p{L}*)?\.?|р-р|р\/р|раствор|шприц|файл|бор|имплант\p{L}*|т\.|ø)\s*$/iu;
const NON_DENTAL_SUFFIX_RE = /^\s*(?:[-–—]?\s*(?:шв(?:а|ов|о)?|дн(?:я|ей)?|сут(?:ок)?|нед(?:ел[иья])?|мес(?:яц(?:а|ев)?)?|год(?:а|ов)?|лет|мин(?:ут)?|ч(?:ас(?:а|ов)?)?|сек(?:унд)?|мкм|н·см|н\*см|нсм|бар|атм|град|°|мм|см|мл|мг|кг|шт|ед|%|₽|руб\.?|[гмлсчр](?=$|[\s,;.)\u0021?\-–—])|раз(?:а)?|этап)|[xх×]\s*\d|[:.]\d)/i;

function extractTeethFromClinicalText(text: string, allowStandalone: boolean): string[] {
	if (!text || !text.trim()) return [];
	const out: string[] = [];
	const seen = new Set<string>();

	// 1. Explicit dental phrases:
	//    - prefix form: "зуб 16", "зубы 16, 17, 26", "зуба 26 и 27", "зубы 11-21", "FDI 46", "#36"
	//    - suffix form: "36 зуба", "16, 17 зубов", "11-21 зубы"
	const explicitListRe = /(?:^|[^\p{L}\d])(?:зуб(?:а|у|ов|ы|ах|ам|ами)?|fdi|#)\s*:?\s*((?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?(?:\s*(?:,|;|и|\/|\+)\s*(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?)*)/giu;
	let match: RegExpExecArray | null;
	while ((match = explicitListRe.exec(text)) !== null) {
		const rawChunk = match[1];
		if (!rawChunk) continue;
		for (const item of parseTeethInput(rawChunk)) {
			pushUniqueTooth(out, seen, item);
		}
	}

	const suffixExplicitListRe = /(?<![\d.,:+\-])((?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?(?:\s*(?:,|;|и|\/|\+)\s*(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?)*)\s+зуб(?:а|у|ов|ы|ах|ам|ами)?(?![\p{L}])/giu;
	while ((match = suffixExplicitListRe.exec(text)) !== null) {
		const rawChunk = match[1];
		if (!rawChunk) continue;
		for (const item of parseTeethInput(rawChunk)) {
			pushUniqueTooth(out, seen, item);
		}
	}

	if (!allowStandalone) {
		return out;
	}

	// 2. Standalone FDI numbers, dotted FDI (e.g. "2.4"), ranges, or comma/semicolon lists in reason/serviceTitle
	//    (guarded against decimals like "4.1" after implant, "3,14", "12,5", "14,15 мм", sizes "16×10", times "14:30", and phones)
	const fdiTokenSrc = "(?:[1-4][1-8]|[5-8][1-5]|[1-4]\\.[1-8]|[5-8]\\.[1-5])(?:\\s*[–—-]\\s*(?:[1-4][1-8]|[5-8][1-5]|[1-4]\\.[1-8]|[5-8]\\.[1-5]))?";
	const standaloneRe = new RegExp(
		`(?<![\\d.,:+\\-])(${fdiTokenSrc}(?:\\s*[,;]\\s*${fdiTokenSrc})*)(?![\\d.:+\\-хx×]|,\\d)`,
		"g",
	);
	const chunkTokenRe = new RegExp(fdiTokenSrc, "g");
	while ((match = standaloneRe.exec(text)) !== null) {
		const chunk = match[1];
		if (!chunk) continue;
		const chunkBefore = text.slice(Math.max(0, match.index - 24), match.index);
		const chunkAfter = text.slice(match.index + match[0].length, match.index + match[0].length + 24);
		if (NON_DENTAL_PREFIX_RE.test(chunkBefore)) {
			continue;
		}
		if (
			/,\d/.test(chunk) &&
			(NON_DENTAL_DOTTED_PREFIX_RE.test(chunkBefore) || NON_DENTAL_SUFFIX_RE.test(chunkAfter))
		) {
			continue;
		}
		chunkTokenRe.lastIndex = 0;
		let tokenMatch: RegExpExecArray | null;
		while ((tokenMatch = chunkTokenRe.exec(chunk)) !== null) {
			const candidate = tokenMatch[0];
			const tokenStart = match.index + tokenMatch.index;
			const tokenEnd = tokenStart + candidate.length;
			const before = text.slice(Math.max(0, tokenStart - 24), tokenStart);
			const after = text.slice(tokenEnd, tokenEnd + 24);
			if (
				(candidate.includes(".") && NON_DENTAL_DOTTED_PREFIX_RE.test(before)) ||
				NON_DENTAL_SUFFIX_RE.test(after)
			) {
				continue;
			}
			const normalized = normalizeFdiToken(candidate);
			if (normalized) {
				pushUniqueTooth(out, seen, normalized);
			}
		}
	}

	return out;
}

/**
 * Extracts teeth numbers & ranges from appointment (FDI 11-48, 51-85).
 * Merges explicit fields (`teeth`, `toothNumber`, `labOrder.toothFdi`) with clinical mentions in `reason`/`comment`,
 * while rejecting non-dental numbers like "12 швов", "14 дней", "16×10", "15 мин".
 */
export function extractTeethList(appointment?: Partial<Appointment> | ExtendedAppointmentTeeth | null): string[] {
	if (!appointment) return [];
	const out: string[] = [];
	const seen = new Set<string>();

	const explicitTeeth = readCardApptProp(appointment, "teeth");
	if (Array.isArray(explicitTeeth) && explicitTeeth.length > 0) {
		for (const item of explicitTeeth) {
			const normalized = normalizeFdiToken(String(item));
			if (normalized) pushUniqueTooth(out, seen, normalized);
		}
	} else if (typeof explicitTeeth === "string" && explicitTeeth.trim()) {
		for (const item of parseTeethInput(explicitTeeth)) {
			pushUniqueTooth(out, seen, item);
		}
	}

	const reasonText = typeof appointment.reason === "string" ? appointment.reason : "";
	const serviceTitle = readOptionalStringProp(appointment, "serviceTitle") || "";
	const commentText = readOptionalStringProp(appointment, "comment") || "";

	// Scan reason/serviceTitle before adding single toothNumber so ranges ("11-21") aren't shadowed by toothNumber=11
	for (const item of extractTeethFromClinicalText(`${reasonText} ${serviceTitle}`.trim(), true)) {
		pushUniqueTooth(out, seen, item);
	}
	for (const item of extractTeethFromClinicalText(commentText, false)) {
		pushUniqueTooth(out, seen, item);
	}

	const singleTooth = readCardApptProp(appointment, "toothNumber") ?? readCardApptProp(appointment, "tooth");
	if (singleTooth !== undefined && singleTooth !== null && singleTooth !== "") {
		const normalized = normalizeFdiToken(String(singleTooth));
		if (normalized) pushUniqueTooth(out, seen, normalized);
	}

	const labOrder = readCardApptProp(appointment, "labOrder");
	const labTooth = readCardApptProp(labOrder, "toothFdi") ?? readCardApptProp(labOrder, "toothNumber");
	if (labTooth !== undefined && labTooth !== null && labTooth !== "") {
		const normalized = normalizeFdiToken(String(labTooth));
		if (normalized) pushUniqueTooth(out, seen, normalized);
	}

	return out;
}

/**
 * Formats 1, multiple, or range FDI teeth into one compact label:
 * - ["16"] -> "Зуб 16"
 * - ["11–21"] -> "Зубы 11–21"
 * - ["16", "17", "26"] -> "Зубы 16, 17, 26"
 * - ["16", "17", "26", "27"] -> "Зубы 16, 17, 26 +1"
 */
export function formatTeethCompactLabel(teethList: readonly (string | number)[]): string {
	const items = teethList.map((t) => String(t).trim()).filter(Boolean);
	const single = items[0];
	if (items.length === 0 || single === undefined) return "";
	if (items.length === 1) {
		if (/[–—-]/.test(single)) {
			return `Зубы ${single}`;
		}
		return `Зуб ${single}`;
	}
	if (items.length <= 3) {
		return `Зубы ${items.join(", ")}`;
	}
	return `Зубы ${items.slice(0, 3).join(", ")} +${items.length - 3}`;
}

export function formatTeethTooltip(teethList: readonly (string | number)[]): string {
	const items = teethList.map((t) => String(t).trim()).filter(Boolean);
	const first = items[0];
	if (items.length === 0 || first === undefined) return "";
	if (items.length === 1 && !/[–—-]/.test(first)) {
		return `Зуб по формуле FDI: ${first}`;
	}
	return `Зубы по формуле FDI: ${items.join(", ")}`;
}

/**
 * Compact numeric-only tooth label for dense schedule grid chips (`36`, `16, 17`, `16, 17, 26 +1`).
 * Full clinical wording remains in tooltip / aria-label via `formatTeethTooltip`.
 */
export function formatTeethNumericChipLabel(teethList: readonly (string | number)[]): string {
	const items = teethList.map((t) => String(t).trim()).filter(Boolean);
	if (items.length === 0) return "";
	if (items.length <= 3) {
		return items.join(", ");
	}
	return `${items.slice(0, 3).join(", ")} +${items.length - 3}`;
}

const COMPACT_PROCEDURE_PREFIX_RULES: ReadonlyArray<readonly [RegExp, string]> = [
	[/^лечение\s+глубокого\s+кариеса(?=$|[\s,.;:()–—-])/iu, "Глубокий кариес"],
	[/^лечение\s+среднего\s+кариеса(?=$|[\s,.;:()–—-])/iu, "Средний кариес"],
	[/^лечение\s+кариеса(?=$|[\s,.;:()–—-])/iu, "Кариес"],
	[/^лечение\s+пульпита(?=$|[\s,.;:()–—-])/iu, "Пульпит"],
	[/^лечение\s+периодонтита(?=$|[\s,.;:()–—-])/iu, "Периодонтит"],
	[/^восстановление\s+зуба\s+пломбой.*/iu, "Пломба"],
	[/^восстановление\s+зуба\s+коронкой.*/iu, "Коронка"],
	[/^снятие\s+пигментированного\s+зубного\s+нал[её]та.*/iu, "Гигиена"],
	[/^комплексная\s+профгигиена.*/iu, "Профгигиена"],
	[/^примерка\s+циркониевой\s+коронки.*/iu, "Примерка коронки"],
	[/^эстетическая\s+реставрация\s+и\s+эндодонтия.*/iu, "Реставрация"],
	[/^профессиональная\s+гигиена\s+полости\s+рта(?:\s+и\s+зубов)?(?=$|[\s,.;:()–—-])/iu, "Гигиена"],
	[/^профессиональная\s+гигиена(?=$|[\s,.;:()–—-])/iu, "Гигиена"],
	[/^профессиональная\s+чистка\s+зубов(?=$|[\s,.;:()–—-])/iu, "Чистка"],
	[/^первичная\s+консультация(?=$|[\s,.;:()–—-])/iu, "Консультация"],
	[/^повторный\s+осмотр(?=$|[\s,.;:()–—-])/iu, "Осмотр"],
	[/^атипичное\s+удаление(?=$|[\s,.;:()–—-])/iu, "Сложное удаление"],
	[/^удаление\s+зуба(?=$|[\s,.;:()–—-])/iu, "Удаление"],
];

/**
 * Display-only shortening for dense schedule grid cards.
 * Never mutates stored DB reason; callers keep original reason in `title` tooltip.
 */
export function formatCompactProcedureLabel(rawLabel: string | null | undefined): string {
	const trimmed = (rawLabel ?? "").trim();
	if (!trimmed) return "";
	for (const [pattern, replacement] of COMPACT_PROCEDURE_PREFIX_RULES) {
		if (pattern.test(trimmed)) {
			const next = trimmed.replace(pattern, replacement).trim();
			return next.replace(/^[:;,·\s-]+/, "").trim() || replacement;
		}
	}
	return trimmed;
}

export interface FormattedProcedureAndTeeth {
	procedureLabel: string;
	teethList: string[];
	nonDuplicateTeeth: string[];
	compactTeethBadge: string;
	fullTeethTitle: string;
}

function stripTrailingOrStandaloneTeeth(raw: string): string {
	let cleaned = raw.trim();
	if (!cleaned) return "";
	cleaned = cleaned.replace(
		/\s*\(\s*(?:(?:зуб(?:а|у|ов|ы|ах|ам|ами)?|fdi|#)\s*:?\s*)?(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?(?:\s*(?:,|;|и|\/|\+)\s*(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?)*(?:\s+зуб(?:а|у|ов|ы|ах|ам|ами)?)?\s*\)/giu,
		"",
	);
	cleaned = cleaned.replace(
		/\s*(?:[,;·]\s*)?(?:(?:зуб(?:а|у|ов|ы|ах|ам|ами)?|fdi|#)\s*(?:№\s*)?)(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?(?:\s*(?:,|;|и|\/|\+)\s*(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?)*\s*$/iu,
		"",
	);
	cleaned = cleaned.replace(
		/\s*(?:[,;·]\s*)?(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?(?:\s*(?:,|;|и|\/|\+)\s*(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?)*\s+зуб(?:а|у|ов|ы|ах|ам|ами)?\s*$/iu,
		"",
	);
	const trailingMatch = cleaned.match(
		/\s*(?:,\s*)?((?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5]))?(?:\s*(?:,|;|и|\/|\+)\s*(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5]))?)*)\s*$/iu,
	);
	if (trailingMatch && trailingMatch.index !== undefined) {
		const prefix = cleaned.slice(0, trailingMatch.index);
		const rawMatched = trailingMatch[1] ?? "";
		if (
			!NON_DENTAL_PREFIX_RE.test(prefix) &&
			!(rawMatched.includes(".") && NON_DENTAL_DOTTED_PREFIX_RE.test(prefix))
		) {
			cleaned = prefix;
		}
	}
	// Mid-text explicit tooth phrases ("...каналов зуба 46, временная пломба"):
	// зуб уходит в пилюлю (compactTeethBadge), из текста процедуры убираем
	// только явные «зуб/fdi/# N»-фразы — standalone-числа не трогаем.
	cleaned = cleaned
		.replace(
			/\s*(?:зуб(?:а|у|ов|ы|ах|ам|ами)?|fdi|#)\s*:?\s*(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?(?:\s*(?:,|;|и|\/|\+)\s*(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?)*/giu,
			"",
		)
		.replace(
			/\s*(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?(?:\s*(?:,|;|и|\/|\+)\s*(?:[1-4][1-8]|[5-8][1-5]|[1-4]\.[1-8]|[5-8]\.[1-5])(?:\s*[–—-]\s*(?:[1-4][1-8]|[5-8][1-5]))?)*\s+зуб(?:а|у|ов|ы|ах|ам|ами)?(?![\p{L}])/giu,
			"",
		)
		.replace(/\s+([,;])/g, "$1")
		.replace(/([,;])\s*([,;])/g, "$1")
		.replace(/\s{2,}/g, " ");
	return cleaned.replace(/[\s,;·-]+$/g, "").trim();
}

/**
 * Formats procedure text & teeth badge for all schedule cards without inventing fake fallback labels when reason is empty.
 */
export function formatProcedureAndTeethDisplay(
	appointment?: Partial<Appointment> | ExtendedAppointmentTeeth | null,
	opts?: {
		sanitizeFn?: ((s?: string | null) => string) | undefined;
		fallbackLabel?: string | undefined;
	},
): FormattedProcedureAndTeeth {
	const rawSource =
		(typeof appointment?.reason === "string" ? appointment.reason : "") ||
		readOptionalStringProp(appointment, "serviceTitle") ||
		"";
	const sanitized = opts?.sanitizeFn ? opts.sanitizeFn(rawSource) : rawSource.trim();
	const teethList = extractTeethList(appointment);

	let procedureLabel = sanitized;
	if (teethList.length > 0 && sanitized) {
		procedureLabel = stripTrailingOrStandaloneTeeth(sanitized);
	}
	if (!procedureLabel && teethList.length === 0 && opts?.fallbackLabel) {
		procedureLabel = opts.fallbackLabel;
	}

	const nonDuplicateTeeth = teethList.filter((tooth) => {
		if (!procedureLabel) return true;
		const escaped = String(tooth).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		return !new RegExp(`(^|[^\\d])${escaped}([^\\d]|$)`, "u").test(procedureLabel);
	});

	return {
		procedureLabel,
		teethList,
		nonDuplicateTeeth,
		compactTeethBadge: formatTeethCompactLabel(nonDuplicateTeeth),
		fullTeethTitle: formatTeethTooltip(nonDuplicateTeeth),
	};
}

/**
 * Merges optional reason text with optional multi-tooth input without polluting .strict() schema payloads.
 */
export function mergeReasonAndTeethForPayload(
	reason: string,
	teethInput?: string | null,
): {
	effectiveReason: string | null;
	toothNumber: number | null;
	teethList: string[];
} {
	const trimmedReason = reason.trim();
	const parsedExplicitTeeth = parseTeethInput(teethInput);
	const mergedTeeth: string[] = [...parsedExplicitTeeth];
	const seen = new Set(mergedTeeth);

	if (trimmedReason) {
		for (const fromReason of extractTeethFromClinicalText(trimmedReason, true)) {
			pushUniqueTooth(mergedTeeth, seen, fromReason);
		}
	}

	let effectiveReason: string | null = trimmedReason || null;
	if (parsedExplicitTeeth.length > 0) {
		const missingFromReason = parsedExplicitTeeth.filter((t) => {
			if (!trimmedReason) return true;
			const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			return !new RegExp(`(^|[^\\d])${escaped}([^\\d]|$)`, "u").test(trimmedReason);
		});
		const firstMissing = missingFromReason[0];
		if (missingFromReason.length > 0 && firstMissing !== undefined) {
			const label =
				missingFromReason.length === 1 && !/[–—-]/.test(firstMissing)
					? `зуб ${firstMissing}`
					: `зубы ${missingFromReason.join(", ")}`;
			effectiveReason = trimmedReason
				? `${trimmedReason} ${label}`
				: `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
		}
	}

	const firstMerged = mergedTeeth[0];
	const singleNumericTooth =
		mergedTeeth.length === 1 && firstMerged !== undefined && FDI_SINGLE_RE.test(firstMerged)
			? Number(firstMerged)
			: null;

	return {
		effectiveReason,
		toothNumber: singleNumericTooth,
		teethList: mergedTeeth,
	};
}

/**
 * Formats full patient FIO into a readable, non-truncated medical card string:
 * "Кузнецов Петр Сергеевич" -> "Кузнецов Петр С."
 * "Иванов Иван" -> "Иванов Иван"
 */
export function formatPatientDisplayFio(name: string | null | undefined): string {
	if (!name || !name.trim()) return "Пациент";
	const parts = name.trim().split(/\s+/);
	if (parts.length >= 3) {
		const lastName = parts[0];
		const firstName = parts[1];
		const middleInitial = parts[2]?.charAt(0);
		return `${lastName} ${firstName} ${middleInitial ? `${middleInitial}.` : ""}`.trim();
	}
	return name.trim();
}

/**
 * Formats doctor full name to short display (e.g. "Смирнов А. В.")
 */
export function formatDoctorShortName(fullName?: string | null): string {
	if (!fullName) return "";
	const cleaned = fullName.trim();
	const parts = cleaned.split(/\s+/);
	const firstPart = parts[0];
	const nameParts =
		parts.length > 1 && firstPart && /^(д-р|доктор|врач)\.?$/i.test(firstPart)
			? parts.slice(1)
			: parts;
	if (nameParts.length === 0) return cleaned || "";
	const surname = nameParts[0] || "";
	if (!surname) return cleaned;
	if (nameParts.length === 1) return surname;

	const initials = nameParts
		.slice(1)
		.map((p) => {
			if (!p) return "";
			const matched = p.match(/[a-zA-Zа-яА-ЯёЁ]/g);
			if (!matched || matched.length === 0) return "";
			if (p.includes(".")) {
				return matched.map((l) => `${l.toUpperCase()}.`).join("");
			}
			const firstLetter = matched[0];
			return firstLetter ? `${firstLetter.toUpperCase()}.` : "";
		})
		.join("");

	return initials ? `${surname} ${initials}` : surname;
}
