/**
 * @file imagingFilenameParser.ts
 * @description Deterministic, ReDoS-safe parser for extracting patient & study hints
 * from dental imaging filenames, archive names, and immediate parent folder names.
 *
 * Pure module (zero Node.js dependencies) — shared across API, Web, and Electron.
 * Reuses canonical SSOT validators: `isValidStrictFdiToothInput` and `normalizePhoneToE164`.
 */

import { isValidStrictFdiToothInput } from "../clinical/dentalFormulaFdi.js";
import { normalizePhoneToE164 } from "../intl/personAndPhoneFormatters.js";

export type DetectedImagingModality =
	| "CBCT"
	| "OPG"
	| "TRG"
	| "RVG"
	| "STL"
	| "PHOTO"
	| "UNKNOWN";

export interface ImagingFilenameHints {
	readonly rawFileName: string;
	readonly parentFolderName: string | null;
	readonly chartNumber: string | null;
	readonly uuid: string | null;
	readonly birthDate: string | null;
	readonly studyDateHint: string | null;
	readonly phoneE164: string | null;
	readonly phoneLast10: string | null;
	readonly toothCode: string | null;
	readonly detectedModality: DetectedImagingModality;
	readonly nameTokens: readonly string[];
	readonly parsedFullName: string | null;
	readonly hasInitials: boolean;
	readonly isGenericPlaceholderName: boolean;
}

export interface ExtractImagingFilenameHintsOptions {
	readonly parentFolderName?: string | null | undefined;
	readonly referenceDate?: Date | undefined;
	readonly defaultCountryCode?: string | undefined;
}

const MAX_SEGMENT_LENGTH = 512;
const MIN_VALID_YEAR = 1905;
const DAY_MS = 24 * 60 * 60 * 1000;

const KNOWN_EXTENSIONS = new Set([
	"zip",
	"rar",
	"7z",
	"tar",
	"gz",
	"dcm",
	"dicom",
	"ima",
	"img",
	"jpg",
	"jpeg",
	"png",
	"webp",
	"heic",
	"heif",
	"bmp",
	"tif",
	"tiff",
	"stl",
	"ply",
	"obj",
	"xml",
	"tag",
]);

const GENERIC_PLACEHOLDER_WORDS = new Set([
	"patient",
	"patients",
	"pat",
	"пациент",
	"пациентка",
	"новый",
	"новая",
	"new",
	"test",
	"тест",
	"тестовый",
	"noname",
	"no",
	"name",
	"без",
	"имени",
	"безымянный",
	"безымянная",
	"unknown",
	"неизвестный",
	"неизвестная",
	"anon",
	"anonymous",
	"аноним",
	"анонимный",
	"sample",
	"demo",
	"демо",
	"example",
	"пример",
	"archive",
	"архив",
	"dicom",
	"dicomdir",
	"export",
	"экспорт",
	"study",
	"исследование",
	"series",
	"серия",
	"slice",
	"срез",
	"scan",
	"скан",
	"image",
	"img",
	"photo",
	"фото",
	"снимок",
	"снимки",
	"рентген",
	"xray",
	"rvg",
	"рвг",
	"прицел",
	"прицельный",
	"sensor",
	"ezsensor",
	"opg",
	"оптг",
	"pan",
	"pano",
	"panorama",
	"панорама",
	"панорамный",
	"orthophos",
	"trg",
	"трг",
	"ceph",
	"цефал",
	"цефалометрия",
	"cbct",
	"клкт",
	"ct",
	"кт",
	"3d",
	"picasso",
	"ez3d",
	"ezdent",
	"vatech",
	"galileos",
	"sidexis",
	"romexis",
	"planmeca",
	"kavo",
	"carestream",
	"newtom",
	"morita",
	"genoray",
	"triana",
	"papaya",
	"medit",
	"threeshape",
	"upper",
	"lower",
	"maxilla",
	"mandible",
	"jaw",
	"челюсть",
	"верхняя",
	"нижняя",
	"zub",
	"tooth",
	"зуб",
	"card",
	"chart",
	"pid",
	"id",
	"карта",
	"mr",
	"mrs",
	"ms",
	"dr",
	"doctor",
	"врач",
	"copy",
	"копия",
	"file",
	"файл",
	"frame",
	"кадр",
	"data",
	"raw",
	"tmp",
	"temp",
	"final",
	"full",
	"vol",
	"volume",
]);

const GENERIC_PARENT_FOLDERS = new Set([
	...GENERIC_PLACEHOLDER_WORDS,
	"downloads",
	"загрузки",
	"desktop",
	"telegram",
	"uploads",
	"pacs",
	"cache",
	"studies",
	"exports",
	"incoming",
	"inbox",
	"folder",
	"folders",
	"media",
	"usb",
	"cd",
	"dvd",
	"root",
	"home",
	"users",
	"documents",
	"документы",
	"programdata",
	"dentedental",
]);

const UUID_RE =
	/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const DATE_YMD_SEP_RE =
	/(?<!\d)(19\d{2}|20\d{2})[-._/](0[1-9]|1[0-2])[-._/](0[1-9]|[12]\d|3[01])(?!\d)/g;
const DATE_DMY_SEP_RE =
	/(?<!\d)(0[1-9]|[12]\d|3[01])[-._/](0[1-9]|1[0-2])[-._/](19\d{2}|20\d{2})(?!\d)/g;
const DATE_COMPACT_8_RE = /(?<!\d)(\d{8})(?!\d)/g;
const PHONE_CANDIDATE_RE =
	/(?<!\d)(?:\+\d[\d\s\-()]{8,17}\d|8[\d\s\-()]{9,17}\d)(?!\d)/g;
const CHART_PREFIX_RE =
	/(?<![\p{L}\p{N}])(?:(?:card|chart|pat|pid|id|карта)(?:[_\-\s#:]+|(?=\d))|№[_\-\s#:]*)([a-zA-Zа-яА-ЯёЁ0-9][a-zA-Zа-яА-ЯёЁ0-9-]{1,23})(?![\p{L}\p{N}])/iu;
const TOOTH_PREFIX_RE =
	/(?<![\p{L}\p{N}])(?:зуб|tooth|z|t)(?:[_\-\s#]+|(?=\d))(\d{2})(?![\p{L}\p{N}])/iu;

function isLeapYear(year: number): boolean {
	return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/**
 * Strict Gregorian calendar validation without permissive `Date.parse` rollover
 * (rejects `2020-02-31`, `2021-02-29`, month `13`, day `00`; accepts `2020-02-29`).
 */
export function isValidCalendarYmd(
	year: number,
	month: number,
	day: number,
): boolean {
	if (
		!Number.isInteger(year) ||
		!Number.isInteger(month) ||
		!Number.isInteger(day)
	) {
		return false;
	}
	if (year < 1900 || year > 2100) return false;
	if (month < 1 || month > 12) return false;
	if (day < 1) return false;

	const daysInMonth =
		month === 2
			? isLeapYear(year)
				? 29
				: 28
			: month === 4 || month === 6 || month === 9 || month === 11
				? 30
				: 31;
	return day <= daysInMonth;
}

function formatYmd(year: number, month: number, day: number): string {
	return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function ymdToUtcMs(ymd: string): number {
	const year = Number.parseInt(ymd.slice(0, 4), 10);
	const month = Number.parseInt(ymd.slice(5, 7), 10);
	const day = Number.parseInt(ymd.slice(8, 10), 10);
	return Date.UTC(year, month - 1, day);
}

function splitPathSegments(rawPath: string): {
	fileName: string;
	inferredParent: string | null;
} {
	const normalized = rawPath.replace(/\\/g, "/").trim();
	const parts = normalized.split("/").filter((seg) => seg.length > 0);
	if (parts.length === 0) {
		return { fileName: "", inferredParent: null };
	}
	const fileName = (parts[parts.length - 1] ?? "").slice(0, MAX_SEGMENT_LENGTH);
	const inferredParent =
		parts.length >= 2
			? (parts[parts.length - 2] ?? "").slice(0, MAX_SEGMENT_LENGTH)
			: null;
	return { fileName, inferredParent };
}

function stripKnownExtension(fileName: string): {
	stem: string;
	ext: string;
} {
	const lastDot = fileName.lastIndexOf(".");
	if (lastDot <= 0 || lastDot === fileName.length - 1) {
		return { stem: fileName, ext: "" };
	}
	const ext = fileName.slice(lastDot + 1).toLowerCase();
	if (!KNOWN_EXTENSIONS.has(ext)) {
		return { stem: fileName, ext: "" };
	}
	return { stem: fileName.slice(0, lastDot), ext };
}

function isPureDigitsOrSeparators(value: string): boolean {
	return /^[\d\s_\-.,/\\^;|№#()]+$/.test(value);
}

/**
 * Detects empty, numeric-only, or generic placeholder patient names such as
 * `"Patient 1"`, `"Test"`, `"NoName"`, `"Unknown"`, `"Anonymous"`, `"12345"`, `"Пациент"`.
 */
export function isGenericPlaceholderPatientName(
	raw: string | null | undefined,
): boolean {
	if (!raw || typeof raw !== "string") return true;
	const bounded = raw.replace(/\0+$/u, "").trim().slice(0, MAX_SEGMENT_LENGTH);
	if (!bounded || isPureDigitsOrSeparators(bounded)) return true;

	const { stem } = stripKnownExtension(bounded);
	const tokens = stem
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter((t) => t.length > 0);

	if (tokens.length === 0) return true;

	let meaningfulCount = 0;
	for (const tok of tokens) {
		if (/^\d+$/.test(tok)) continue;
		// Handles fused placeholders like "patient1", "noname01", "test123", "пациент2"
		const strippedDigits = tok.replace(/\d+$/u, "");
		if (
			GENERIC_PLACEHOLDER_WORDS.has(tok) ||
			(strippedDigits.length > 0 &&
				GENERIC_PLACEHOLDER_WORDS.has(strippedDigits))
		) {
			continue;
		}
		if (tok.length >= 2) {
			meaningfulCount += 1;
		}
	}

	return meaningfulCount === 0;
}

function detectModalityFromText(
	lowerStem: string,
	ext: string,
): DetectedImagingModality {
	if (ext === "stl" || ext === "ply" || ext === "obj") {
		return "STL";
	}
	const tokens = lowerStem
		.split(/[^\p{L}\p{N}]+/u)
		.filter((t) => t.length > 0);
	const tokenSet = new Set(tokens);

	const hasAny = (list: readonly string[]): boolean =>
		list.some((kw) => tokenSet.has(kw));

	if (
		hasAny([
			"cbct",
			"клкт",
			"3d",
			"ct",
			"кт",
			"picasso",
			"ez3d",
			"galileos",
			"romexis",
		])
	) {
		return "CBCT";
	}
	if (
		hasAny([
			"opg",
			"оптг",
			"pan",
			"pano",
			"panorama",
			"панорама",
			"панорамный",
			"orthophos",
		])
	) {
		return "OPG";
	}
	if (hasAny(["trg", "трг", "ceph", "цефал", "цефалометрия"])) {
		return "TRG";
	}
	if (hasAny(["rvg", "рвг", "прицел", "прицельный", "sensor", "ezsensor"])) {
		return "RVG";
	}
	if (
		ext === "jpg" ||
		ext === "jpeg" ||
		ext === "png" ||
		ext === "webp" ||
		ext === "heic" ||
		ext === "heif" ||
		ext === "bmp"
	) {
		return "PHOTO";
	}
	return "UNKNOWN";
}

function extractDates(
	text: string,
	maxYear: number,
): { dates: string[]; scrubbed: string } {
	const found = new Set<string>();
	let scrubbed = text;

	const replaceMatch = (
		pattern: RegExp,
		parse: (g1: string, g2: string, g3: string) => string | null,
	): void => {
		const re = new RegExp(pattern.source, pattern.flags);
		scrubbed = scrubbed.replace(re, (...args: unknown[]) => {
			const matchText = String(args[0] ?? "");
			const g1 = String(args[1] ?? "");
			const g2 = String(args[2] ?? "");
			const g3 = String(args[3] ?? "");
			const ymd = parse(g1, g2, g3);
			if (!ymd) return matchText;
			found.add(ymd);
			return " ";
		});
	};

	replaceMatch(DATE_YMD_SEP_RE, (g1, g2, g3) => {
		const year = Number.parseInt(g1, 10);
		const month = Number.parseInt(g2, 10);
		const day = Number.parseInt(g3, 10);
		if (year < MIN_VALID_YEAR || year > maxYear) return null;
		return isValidCalendarYmd(year, month, day)
			? formatYmd(year, month, day)
			: null;
	});

	replaceMatch(DATE_DMY_SEP_RE, (g1, g2, g3) => {
		const day = Number.parseInt(g1, 10);
		const month = Number.parseInt(g2, 10);
		const year = Number.parseInt(g3, 10);
		if (year < MIN_VALID_YEAR || year > maxYear) return null;
		return isValidCalendarYmd(year, month, day)
			? formatYmd(year, month, day)
			: null;
	});

	replaceMatch(DATE_COMPACT_8_RE, (g1) => {
		const digits = g1;
		if (digits.length !== 8) return null;
		const yFirst = Number.parseInt(digits.slice(0, 4), 10);
		const mFirst = Number.parseInt(digits.slice(4, 6), 10);
		const dFirst = Number.parseInt(digits.slice(6, 8), 10);
		if (
			yFirst >= MIN_VALID_YEAR &&
			yFirst <= maxYear &&
			isValidCalendarYmd(yFirst, mFirst, dFirst)
		) {
			return formatYmd(yFirst, mFirst, dFirst);
		}
		const dAlt = Number.parseInt(digits.slice(0, 2), 10);
		const mAlt = Number.parseInt(digits.slice(2, 4), 10);
		const yAlt = Number.parseInt(digits.slice(4, 8), 10);
		if (
			yAlt >= MIN_VALID_YEAR &&
			yAlt <= maxYear &&
			isValidCalendarYmd(yAlt, mAlt, dAlt)
		) {
			return formatYmd(yAlt, mAlt, dAlt);
		}
		return null;
	});

	return {
		dates: Array.from(found).sort(),
		scrubbed,
	};
}

function classifyDates(
	dates: readonly string[],
	referenceDate: Date,
): { birthDate: string | null; studyDateHint: string | null } {
	if (dates.length === 0) {
		return { birthDate: null, studyDateHint: null };
	}

	const refUtcMs = Date.UTC(
		referenceDate.getUTCFullYear(),
		referenceDate.getUTCMonth(),
		referenceDate.getUTCDate(),
	);
	const tomorrowMs = refUtcMs + DAY_MS;
	const oneYearAgoMs = refUtcMs - 365 * DAY_MS;
	const twoYearsAgoMs = refUtcMs - 730 * DAY_MS;

	const plausible = dates.filter((ymd) => ymdToUtcMs(ymd) <= tomorrowMs);
	if (plausible.length === 0) {
		return { birthDate: null, studyDateHint: null };
	}

	if (plausible.length === 1) {
		const single = plausible[0] ?? null;
		if (!single) return { birthDate: null, studyDateHint: null };
		const ms = ymdToUtcMs(single);
		if (ms >= oneYearAgoMs) {
			return { birthDate: null, studyDateHint: single };
		}
		return { birthDate: single, studyDateHint: null };
	}

	const earliest = plausible[0] ?? null;
	const latest = plausible[plausible.length - 1] ?? null;
	const birthDate =
		earliest && ymdToUtcMs(earliest) <= twoYearsAgoMs ? earliest : null;
	const studyDateHint =
		latest && latest !== birthDate ? latest : null;
	return { birthDate, studyDateHint };
}

interface ParsedSegmentResult {
	chartNumber: string | null;
	uuid: string | null;
	birthDate: string | null;
	studyDateHint: string | null;
	phoneE164: string | null;
	phoneLast10: string | null;
	toothCode: string | null;
	detectedModality: DetectedImagingModality;
	nameTokens: string[];
	hasInitials: boolean;
}

function parseSingleSegment(
	rawSegment: string,
	isFileSegment: boolean,
	referenceDate: Date,
	defaultCountryCode: string,
): ParsedSegmentResult {
	const bounded = rawSegment.trim().slice(0, MAX_SEGMENT_LENGTH);
	const { stem, ext } = isFileSegment
		? stripKnownExtension(bounded)
		: { stem: bounded, ext: "" };
	const detectedModality = detectModalityFromText(stem.toLowerCase(), ext);

	let work = stem;

	// 1. UUID (extract and remove before phone/date scans)
	let uuid: string | null = null;
	const uuidMatch = UUID_RE.exec(work);
	if (uuidMatch && uuidMatch[0]) {
		uuid = uuidMatch[0].toLowerCase();
		work = work.replace(uuidMatch[0], " ");
	}

	// 2. Phone number (extract and remove before date/chart scans)
	let phoneE164: string | null = null;
	let phoneLast10: string | null = null;
	const phoneRe = new RegExp(PHONE_CANDIDATE_RE.source, PHONE_CANDIDATE_RE.flags);
	work = work.replace(phoneRe, (matchText) => {
		if (phoneE164) return matchText;
		const normalized = normalizePhoneToE164(matchText, defaultCountryCode);
		if (!normalized) return matchText;
		const digits = normalized.replace(/\D/g, "");
		if (digits.length < 10 || digits.length > 15) return matchText;
		phoneE164 = normalized;
		phoneLast10 = digits.slice(-10);
		return " ";
	});

	// 3. Dates (strict Gregorian validation, then birthDate vs studyDateHint)
	const maxYear = referenceDate.getUTCFullYear() + 1;
	const { dates, scrubbed: afterDates } = extractDates(work, maxYear);
	work = afterDates;
	const { birthDate, studyDateHint } = classifyDates(dates, referenceDate);

	// 4. Explicit chart / patient ID prefix (reject pure-digit placeholder "12345" without prefix)
	let chartNumber: string | null = null;
	const chartMatch = CHART_PREFIX_RE.exec(work);
	if (chartMatch && chartMatch[1]) {
		const candidate = chartMatch[1].trim();
		const lowerCand = candidate.toLowerCase();
		if (
			candidate.length >= 2 &&
			!GENERIC_PLACEHOLDER_WORDS.has(lowerCand)
		) {
			chartNumber = candidate;
			work = work.replace(chartMatch[0], " ");
		}
	}

	// 5. Explicit FDI tooth code (11..48 | 51..85 only)
	let toothCode: string | null = null;
	const toothMatch = TOOTH_PREFIX_RE.exec(work);
	if (toothMatch && toothMatch[1]) {
		const num = Number.parseInt(toothMatch[1], 10);
		if (isValidStrictFdiToothInput(num)) {
			toothCode = String(num);
			work = work.replace(toothMatch[0], " ");
		}
	}

	// 6. Remaining Cyrillic / Latin name tokens (up to 3 words / initials)
	const rawTokens = work
		.split(/[^\p{L}\p{N}-]+/u)
		.map((t) => t.replace(/^-+|-+$/g, ""))
		.filter((t) => t.length > 0);

	const nameTokens: string[] = [];
	let hasInitials = false;
	for (const tok of rawTokens) {
		if (/^\d+$/.test(tok)) continue;
		const lower = tok.toLowerCase();
		const strippedDigits = lower.replace(/\d+$/u, "");
		if (
			GENERIC_PLACEHOLDER_WORDS.has(lower) ||
			(strippedDigits.length > 0 &&
				GENERIC_PLACEHOLDER_WORDS.has(strippedDigits) &&
				/\d/.test(tok))
		) {
			continue;
		}
		if (!/[\p{L}]/u.test(tok)) continue;
		if (/^[\p{L}]{1,2}$/u.test(tok)) {
			// Accept initials only when paired with at least one surname word (>=3 chars)
			// or uppercase short token like "МА", "ИИ", "I"
			if (tok === tok.toUpperCase() || tok.length === 1) {
				hasInitials = true;
				nameTokens.push(tok);
			}
			continue;
		}
		if (nameTokens.length < 3) {
			nameTokens.push(tok);
		}
	}

	// If only initials remain without any full word (>= 3 chars), discard them as noise
	const hasSurnameWord = nameTokens.some((tok) => tok.length >= 3);
	const cleanNameTokens = hasSurnameWord ? nameTokens.slice(0, 3) : [];
	if (!hasSurnameWord) {
		hasInitials = false;
	}

	return {
		chartNumber,
		uuid,
		birthDate,
		studyDateHint,
		phoneE164,
		phoneLast10,
		toothCode,
		detectedModality,
		nameTokens: cleanNameTokens,
		hasInitials,
	};
}

function isUsableParentFolder(folderName: string | null): folderName is string {
	if (!folderName) return false;
	const trimmed = folderName.trim();
	if (!trimmed || trimmed.length > MAX_SEGMENT_LENGTH) return false;
	const lower = trimmed.toLowerCase();
	if (GENERIC_PARENT_FOLDERS.has(lower)) return false;
	// Ignore Windows drive root like "C:"
	if (/^[a-z]:$/i.test(trimmed)) return false;
	return true;
}

/**
 * Extracts structured patient and study hints from a radiology filename/path
 * (and optionally its immediate parent folder when filename metadata is incomplete).
 */
export function extractImagingFilenameHints(
	filePathOrName: string,
	options?: ExtractImagingFilenameHintsOptions,
): ImagingFilenameHints {
	const referenceDate = options?.referenceDate ?? new Date();
	const defaultCountryCode = options?.defaultCountryCode ?? "RU";
	const { fileName, inferredParent } = splitPathSegments(filePathOrName);
	const explicitParent =
		options?.parentFolderName !== undefined
			? options.parentFolderName
			: inferredParent;
	const parentFolderName = explicitParent
		? explicitParent.trim().slice(0, MAX_SEGMENT_LENGTH) || null
		: null;

	const fileParsed = parseSingleSegment(
		fileName,
		true,
		referenceDate,
		defaultCountryCode,
	);

	const parentParsed = isUsableParentFolder(parentFolderName)
		? parseSingleSegment(
				parentFolderName,
				false,
				referenceDate,
				defaultCountryCode,
			)
		: null;

	const useParentName =
		fileParsed.nameTokens.length === 0 &&
		(parentParsed?.nameTokens.length ?? 0) > 0;
	const nameTokens = useParentName
		? (parentParsed?.nameTokens ?? [])
		: fileParsed.nameTokens;
	const hasInitials = useParentName
		? (parentParsed?.hasInitials ?? false)
		: fileParsed.hasInitials;

	const parsedFullName =
		nameTokens.length > 0 ? nameTokens.join(" ") : null;

	const isGenericPlaceholderName =
		!parsedFullName || isGenericPlaceholderPatientName(parsedFullName);

	return {
		rawFileName: fileName,
		parentFolderName,
		chartNumber: fileParsed.chartNumber ?? parentParsed?.chartNumber ?? null,
		uuid: fileParsed.uuid ?? parentParsed?.uuid ?? null,
		birthDate: fileParsed.birthDate ?? parentParsed?.birthDate ?? null,
		studyDateHint:
			fileParsed.studyDateHint ?? parentParsed?.studyDateHint ?? null,
		phoneE164: fileParsed.phoneE164 ?? parentParsed?.phoneE164 ?? null,
		phoneLast10: fileParsed.phoneLast10 ?? parentParsed?.phoneLast10 ?? null,
		toothCode: fileParsed.toothCode ?? parentParsed?.toothCode ?? null,
		detectedModality:
			fileParsed.detectedModality !== "UNKNOWN"
				? fileParsed.detectedModality
				: (parentParsed?.detectedModality ?? "UNKNOWN"),
		nameTokens,
		parsedFullName: isGenericPlaceholderName ? null : parsedFullName,
		hasInitials: isGenericPlaceholderName ? false : hasInitials,
		isGenericPlaceholderName,
	};
}
