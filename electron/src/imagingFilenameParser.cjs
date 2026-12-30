/**
 * @file imagingFilenameParser.cjs
 * @description CommonJS mirror of packages/shared/src/imaging/imagingFilenameParser.ts
 * for packaged Electron desktop runtime safety (ESM/CJS + extraResources isolation).
 *
 * Parity is enforced by electron/__tests__/batch83SoapCtParityAnalyticsWcag6G.test.mjs
 * against @dental/shared extractImagingFilenameHints, isValidCalendarYmd, and
 * isGenericPlaceholderPatientName.
 *
 * Zero Node.js dependencies; strictly ReDoS-bounded (MAX_SEGMENT_LENGTH = 512).
 */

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

// Synchronized with packages/shared/src/clinical/dentalFormulaFdi.ts (52 strict ISO 3950 FDI teeth)
const ALL_STRICT_FDI_TEETH = new Set([
	18, 17, 16, 15, 14, 13, 12, 11,
	21, 22, 23, 24, 25, 26, 27, 28,
	31, 32, 33, 34, 35, 36, 37, 38,
	48, 47, 46, 45, 44, 43, 42, 41,
	55, 54, 53, 52, 51,
	61, 62, 63, 64, 65,
	71, 72, 73, 74, 75,
	85, 84, 83, 82, 81,
]);

// Synchronized with packages/shared/src/intl/personAndPhoneFormatters.ts
const ITU_CALLING_RULES = [
	{ callingDigits: "998", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "996", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "995", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "994", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "993", minNsnLength: 8, maxNsnLength: 8, trunkPrefix: "8" },
	{ callingDigits: "992", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "974", minNsnLength: 8, maxNsnLength: 8 },
	{ callingDigits: "973", minNsnLength: 8, maxNsnLength: 8 },
	{ callingDigits: "972", minNsnLength: 8, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "971", minNsnLength: 8, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "968", minNsnLength: 8, maxNsnLength: 8 },
	{ callingDigits: "966", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "965", minNsnLength: 8, maxNsnLength: 8 },
	{ callingDigits: "375", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "8" },
	{ callingDigits: "374", minNsnLength: 8, maxNsnLength: 8, trunkPrefix: "0" },
	{ callingDigits: "373", minNsnLength: 8, maxNsnLength: 8, trunkPrefix: "0" },
	{ callingDigits: "372", minNsnLength: 7, maxNsnLength: 8 },
	{ callingDigits: "371", minNsnLength: 8, maxNsnLength: 8 },
	{ callingDigits: "370", minNsnLength: 8, maxNsnLength: 8, trunkPrefix: "8" },
	{ callingDigits: "420", minNsnLength: 9, maxNsnLength: 9 },
	{ callingDigits: "421", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "380", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "351", minNsnLength: 9, maxNsnLength: 9 },
	{ callingDigits: "90", minNsnLength: 10, maxNsnLength: 10, trunkPrefix: "0" },
	{ callingDigits: "82", minNsnLength: 9, maxNsnLength: 10, trunkPrefix: "0" },
	{ callingDigits: "81", minNsnLength: 9, maxNsnLength: 10, trunkPrefix: "0" },
	{ callingDigits: "65", minNsnLength: 8, maxNsnLength: 8 },
	{ callingDigits: "61", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "49", minNsnLength: 7, maxNsnLength: 12, trunkPrefix: "0" },
	{ callingDigits: "48", minNsnLength: 9, maxNsnLength: 9 },
	{ callingDigits: "44", minNsnLength: 9, maxNsnLength: 10, trunkPrefix: "0" },
	{ callingDigits: "43", minNsnLength: 7, maxNsnLength: 13, trunkPrefix: "0" },
	{ callingDigits: "41", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "39", minNsnLength: 8, maxNsnLength: 11 },
	{ callingDigits: "34", minNsnLength: 9, maxNsnLength: 9 },
	{ callingDigits: "33", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "31", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	{ callingDigits: "7", minNsnLength: 10, maxNsnLength: 10, trunkPrefix: "8" },
	{ callingDigits: "1", minNsnLength: 10, maxNsnLength: 10 },
];

const COUNTRY_DEFAULT_CALLING_RULE = {
	RU: { callingDigits: "7", minNsnLength: 10, maxNsnLength: 10, trunkPrefix: "8" },
	KZ: { callingDigits: "7", minNsnLength: 10, maxNsnLength: 10, trunkPrefix: "8" },
	UZ: { callingDigits: "998", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	BY: { callingDigits: "375", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "8" },
	AM: { callingDigits: "374", minNsnLength: 8, maxNsnLength: 8, trunkPrefix: "0" },
	GE: { callingDigits: "995", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	AZ: { callingDigits: "994", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	DE: { callingDigits: "49", minNsnLength: 7, maxNsnLength: 12, trunkPrefix: "0" },
	GB: { callingDigits: "44", minNsnLength: 9, maxNsnLength: 10, trunkPrefix: "0" },
	FR: { callingDigits: "33", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	ES: { callingDigits: "34", minNsnLength: 9, maxNsnLength: 9 },
	TR: { callingDigits: "90", minNsnLength: 10, maxNsnLength: 10, trunkPrefix: "0" },
	AE: { callingDigits: "971", minNsnLength: 8, maxNsnLength: 9, trunkPrefix: "0" },
	SA: { callingDigits: "966", minNsnLength: 9, maxNsnLength: 9, trunkPrefix: "0" },
	KW: { callingDigits: "965", minNsnLength: 8, maxNsnLength: 8 },
	BH: { callingDigits: "973", minNsnLength: 8, maxNsnLength: 8 },
	OM: { callingDigits: "968", minNsnLength: 8, maxNsnLength: 8 },
	IL: { callingDigits: "972", minNsnLength: 8, maxNsnLength: 9, trunkPrefix: "0" },
	US: { callingDigits: "1", minNsnLength: 10, maxNsnLength: 10 },
	CA: { callingDigits: "1", minNsnLength: 10, maxNsnLength: 10 },
	JP: { callingDigits: "81", minNsnLength: 9, maxNsnLength: 10, trunkPrefix: "0" },
};

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const DATE_YMD_SEP_RE = /(?<!\d)(19\d{2}|20\d{2})[-._/](0[1-9]|1[0-2])[-._/](0[1-9]|[12]\d|3[01])(?!\d)/g;
const DATE_DMY_SEP_RE = /(?<!\d)(0[1-9]|[12]\d|3[01])[-._/](0[1-9]|1[0-2])[-._/](19\d{2}|20\d{2})(?!\d)/g;
const DATE_COMPACT_8_RE = /(?<!\d)(\d{8})(?!\d)/g;
const PHONE_CANDIDATE_RE = /(?<!\d)(?:\+\d[\d\s\-()]{8,17}\d|8[\d\s\-()]{9,17}\d)(?!\d)/g;
const CHART_PREFIX_RE = /(?<![\p{L}\p{N}])(?:(?:card|chart|pat|pid|id|карта)(?:[_\-\s#:]+|(?=\d))|№[_\-\s#:]*)([a-zA-Zа-яА-ЯёЁ0-9][a-zA-Zа-яА-ЯёЁ0-9-]{1,23})(?![\p{L}\p{N}])/iu;
const TOOTH_PREFIX_RE = /(?<![\p{L}\p{N}])(?:зуб|tooth|z|t)(?:[_\-\s#]+|(?=\d))(\d{2})(?![\p{L}\p{N}])/iu;

function isValidStrictFdiToothInput(value) {
	if (typeof value === "number") return Number.isInteger(value) && ALL_STRICT_FDI_TEETH.has(value);
	if (typeof value === "string") {
		const trimmed = value.trim();
		return /^\d+$/.test(trimmed) && ALL_STRICT_FDI_TEETH.has(Number(trimmed));
	}
	return false;
}

function findItuRuleForInternationalDigits(digits) {
	for (const rule of ITU_CALLING_RULES) {
		if (digits.startsWith(rule.callingDigits)) return rule;
	}
	return null;
}

function validateInternationalDigits(digits) {
	if (!/^[1-9]\d{6,14}$/.test(digits)) return null;
	const rule = findItuRuleForInternationalDigits(digits);
	if (!rule) return `+${digits}`;
	const nsn = digits.slice(rule.callingDigits.length);
	if (nsn.length < rule.minNsnLength || nsn.length > rule.maxNsnLength) return null;
	return `+${digits}`;
}

function normalizePhoneToE164(raw, defaultCountryCode = "RU") {
	if (!raw || typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed || !/^\+?[\d\s().\-]+$/.test(trimmed) || trimmed.indexOf("+", 1) !== -1) {
		return null;
	}
	const hasPlus = trimmed.startsWith("+");
	const digits = trimmed.replace(/\D/g, "");
	if (!digits) return null;
	if (hasPlus) return validateInternationalDigits(digits);
	if (digits.startsWith("00") && digits.length >= 9) {
		const validated = validateInternationalDigits(digits.slice(2));
		if (validated) return validated;
	}
	const normCountry = String(defaultCountryCode || "RU").trim().toUpperCase();
	const country = Object.prototype.hasOwnProperty.call(COUNTRY_DEFAULT_CALLING_RULE, normCountry)
		? normCountry
		: "RU";
	const rule = COUNTRY_DEFAULT_CALLING_RULE[country];
	if ((country === "RU" || country === "KZ") && digits.length === 11 && digits.startsWith("8")) {
		return validateInternationalDigits(`7${digits.slice(1)}`);
	}
	if (country === "BY" && digits.length === 11 && digits.startsWith("80")) {
		return validateInternationalDigits(`375${digits.slice(2)}`);
	}
	if (digits.startsWith(rule.callingDigits)) {
		const withoutCcLength = digits.length - rule.callingDigits.length;
		if (withoutCcLength >= rule.minNsnLength && withoutCcLength <= rule.maxNsnLength) {
			return validateInternationalDigits(digits);
		}
	}
	let nationalDigits = digits;
	if (rule.trunkPrefix === "0" && nationalDigits.startsWith("0")) {
		nationalDigits = nationalDigits.slice(1);
	}
	if (nationalDigits.length >= rule.minNsnLength && nationalDigits.length <= rule.maxNsnLength) {
		return validateInternationalDigits(`${rule.callingDigits}${nationalDigits}`);
	}
	return null;
}

function isLeapYear(year) {
	return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function isValidCalendarYmd(year, month, day) {
	if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
	if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
	const daysInMonth =
		month === 2
			? isLeapYear(year) ? 29 : 28
			: month === 4 || month === 6 || month === 9 || month === 11
				? 30
				: 31;
	return day <= daysInMonth;
}

function formatYmd(year, month, day) {
	return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function ymdToUtcMs(ymd) {
	return Date.UTC(
		Number.parseInt(ymd.slice(0, 4), 10),
		Number.parseInt(ymd.slice(5, 7), 10) - 1,
		Number.parseInt(ymd.slice(8, 10), 10),
	);
}

function splitPathSegments(rawPath) {
	const normalized = rawPath.replace(/\\/g, "/").trim();
	const parts = normalized.split("/").filter((seg) => seg.length > 0);
	if (parts.length === 0) return { fileName: "", inferredParent: null };
	const fileName = (parts[parts.length - 1] ?? "").slice(0, MAX_SEGMENT_LENGTH);
	const inferredParent = parts.length >= 2 ? (parts[parts.length - 2] ?? "").slice(0, MAX_SEGMENT_LENGTH) : null;
	return { fileName, inferredParent };
}

function stripKnownExtension(fileName) {
	const lastDot = fileName.lastIndexOf(".");
	if (lastDot <= 0 || lastDot === fileName.length - 1) return { stem: fileName, ext: "" };
	const ext = fileName.slice(lastDot + 1).toLowerCase();
	if (!KNOWN_EXTENSIONS.has(ext)) return { stem: fileName, ext: "" };
	return { stem: fileName.slice(0, lastDot), ext };
}

function isPureDigitsOrSeparators(value) {
	return /^[\d\s_\-.,/\\^;|№#()]+$/.test(value);
}

function isGenericPlaceholderPatientName(raw) {
	if (!raw || typeof raw !== "string") return true;
	const bounded = raw.replace(/\0+$/u, "").trim().slice(0, MAX_SEGMENT_LENGTH);
	if (!bounded || isPureDigitsOrSeparators(bounded)) return true;
	const { stem } = stripKnownExtension(bounded);
	const tokens = stem.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 0);
	if (tokens.length === 0) return true;
	let meaningfulCount = 0;
	for (const tok of tokens) {
		if (/^\d+$/.test(tok)) continue;
		const strippedDigits = tok.replace(/\d+$/u, "");
		if (GENERIC_PLACEHOLDER_WORDS.has(tok) || (strippedDigits.length > 0 && GENERIC_PLACEHOLDER_WORDS.has(strippedDigits))) {
			continue;
		}
		if (tok.length >= 2) meaningfulCount += 1;
	}
	return meaningfulCount === 0;
}

function detectModalityFromText(lowerStem, ext) {
	if (ext === "stl" || ext === "ply" || ext === "obj") return "STL";
	const tokenSet = new Set(lowerStem.split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 0));
	const hasAny = (list) => list.some((kw) => tokenSet.has(kw));
	if (hasAny(["cbct", "клкт", "3d", "ct", "кт", "picasso", "ez3d", "galileos", "romexis"])) return "CBCT";
	if (hasAny(["opg", "оптг", "pan", "pano", "panorama", "панорама", "панорамный", "orthophos"])) return "OPG";
	if (hasAny(["trg", "трг", "ceph", "цефал", "цефалометрия"])) return "TRG";
	if (hasAny(["rvg", "рвг", "прицел", "прицельный", "sensor", "ezsensor"])) return "RVG";
	if (ext === "jpg" || ext === "jpeg" || ext === "png" || ext === "webp" || ext === "heic" || ext === "heif" || ext === "bmp") return "PHOTO";
	return "UNKNOWN";
}

function extractDates(text, maxYear) {
	const found = new Set();
	let scrubbed = text;
	const replaceMatch = (pattern, parse) => {
		const re = new RegExp(pattern.source, pattern.flags);
		scrubbed = scrubbed.replace(re, (...args) => {
			const matchText = String(args[0] ?? "");
			const ymd = parse(String(args[1] ?? ""), String(args[2] ?? ""), String(args[3] ?? ""));
			if (!ymd) return matchText;
			found.add(ymd);
			return " ";
		});
	};
	replaceMatch(DATE_YMD_SEP_RE, (g1, g2, g3) => {
		const year = Number.parseInt(g1, 10);
		const month = Number.parseInt(g2, 10);
		const day = Number.parseInt(g3, 10);
		return year >= MIN_VALID_YEAR && year <= maxYear && isValidCalendarYmd(year, month, day) ? formatYmd(year, month, day) : null;
	});
	replaceMatch(DATE_DMY_SEP_RE, (g1, g2, g3) => {
		const day = Number.parseInt(g1, 10);
		const month = Number.parseInt(g2, 10);
		const year = Number.parseInt(g3, 10);
		return year >= MIN_VALID_YEAR && year <= maxYear && isValidCalendarYmd(year, month, day) ? formatYmd(year, month, day) : null;
	});
	replaceMatch(DATE_COMPACT_8_RE, (g1) => {
		if (g1.length !== 8) return null;
		const yFirst = Number.parseInt(g1.slice(0, 4), 10);
		const mFirst = Number.parseInt(g1.slice(4, 6), 10);
		const dFirst = Number.parseInt(g1.slice(6, 8), 10);
		if (yFirst >= MIN_VALID_YEAR && yFirst <= maxYear && isValidCalendarYmd(yFirst, mFirst, dFirst)) {
			return formatYmd(yFirst, mFirst, dFirst);
		}
		const dAlt = Number.parseInt(g1.slice(0, 2), 10);
		const mAlt = Number.parseInt(g1.slice(2, 4), 10);
		const yAlt = Number.parseInt(g1.slice(4, 8), 10);
		if (yAlt >= MIN_VALID_YEAR && yAlt <= maxYear && isValidCalendarYmd(yAlt, mAlt, dAlt)) {
			return formatYmd(yAlt, mAlt, dAlt);
		}
		return null;
	});
	return { dates: Array.from(found).sort(), scrubbed };
}

function classifyDates(dates, referenceDate) {
	if (dates.length === 0) return { birthDate: null, studyDateHint: null };
	const refUtcMs = Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate());
	const tomorrowMs = refUtcMs + DAY_MS;
	const oneYearAgoMs = refUtcMs - 365 * DAY_MS;
	const twoYearsAgoMs = refUtcMs - 730 * DAY_MS;
	const plausible = dates.filter((ymd) => ymdToUtcMs(ymd) <= tomorrowMs);
	if (plausible.length === 0) return { birthDate: null, studyDateHint: null };
	if (plausible.length === 1) {
		const single = plausible[0] ?? null;
		if (!single) return { birthDate: null, studyDateHint: null };
		return ymdToUtcMs(single) >= oneYearAgoMs
			? { birthDate: null, studyDateHint: single }
			: { birthDate: single, studyDateHint: null };
	}
	const earliest = plausible[0] ?? null;
	const latest = plausible[plausible.length - 1] ?? null;
	const birthDate = earliest && ymdToUtcMs(earliest) <= twoYearsAgoMs ? earliest : null;
	const studyDateHint = latest && latest !== birthDate ? latest : null;
	return { birthDate, studyDateHint };
}

function parseSingleSegment(rawSegment, isFileSegment, referenceDate, defaultCountryCode) {
	const bounded = rawSegment.trim().slice(0, MAX_SEGMENT_LENGTH);
	const { stem, ext } = isFileSegment ? stripKnownExtension(bounded) : { stem: bounded, ext: "" };
	const detectedModality = detectModalityFromText(stem.toLowerCase(), ext);
	let work = stem;

	let uuid = null;
	const uuidMatch = UUID_RE.exec(work);
	if (uuidMatch && uuidMatch[0]) {
		uuid = uuidMatch[0].toLowerCase();
		work = work.replace(uuidMatch[0], " ");
	}

	let phoneE164 = null;
	let phoneLast10 = null;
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

	const { dates, scrubbed: afterDates } = extractDates(work, referenceDate.getUTCFullYear() + 1);
	work = afterDates;
	const { birthDate, studyDateHint } = classifyDates(dates, referenceDate);

	let chartNumber = null;
	const chartMatch = CHART_PREFIX_RE.exec(work);
	if (chartMatch && chartMatch[1]) {
		const candidate = chartMatch[1].trim();
		if (candidate.length >= 2 && !GENERIC_PLACEHOLDER_WORDS.has(candidate.toLowerCase())) {
			chartNumber = candidate;
			work = work.replace(chartMatch[0], " ");
		}
	}

	let toothCode = null;
	const toothMatch = TOOTH_PREFIX_RE.exec(work);
	if (toothMatch && toothMatch[1]) {
		const num = Number.parseInt(toothMatch[1], 10);
		if (isValidStrictFdiToothInput(num)) {
			toothCode = String(num);
			work = work.replace(toothMatch[0], " ");
		}
	}

	const rawTokens = work.split(/[^\p{L}\p{N}-]+/u).map((t) => t.replace(/^-+|-+$/g, "")).filter((t) => t.length > 0);
	const nameTokens = [];
	let hasInitials = false;
	for (const tok of rawTokens) {
		if (/^\d+$/.test(tok)) continue;
		const lower = tok.toLowerCase();
		const strippedDigits = lower.replace(/\d+$/u, "");
		if (
			GENERIC_PLACEHOLDER_WORDS.has(lower) ||
			(strippedDigits.length > 0 && GENERIC_PLACEHOLDER_WORDS.has(strippedDigits) && /\d/.test(tok))
		) {
			continue;
		}
		if (!/[\p{L}]/u.test(tok)) continue;
		if (/^[\p{L}]{1,2}$/u.test(tok)) {
			if (tok === tok.toUpperCase() || tok.length === 1) {
				hasInitials = true;
				nameTokens.push(tok);
			}
			continue;
		}
		if (nameTokens.length < 3) nameTokens.push(tok);
	}

	const hasSurnameWord = nameTokens.some((tok) => tok.length >= 3);
	const cleanNameTokens = hasSurnameWord ? nameTokens.slice(0, 3) : [];
	if (!hasSurnameWord) hasInitials = false;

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

function isUsableParentFolder(folderName) {
	if (!folderName) return false;
	const trimmed = folderName.trim();
	if (!trimmed || trimmed.length > MAX_SEGMENT_LENGTH) return false;
	if (GENERIC_PARENT_FOLDERS.has(trimmed.toLowerCase())) return false;
	if (/^[a-z]:$/i.test(trimmed)) return false;
	return true;
}

function extractImagingFilenameHints(filePathOrName, options) {
	const safeInput = typeof filePathOrName === "string" ? filePathOrName : "";
	const referenceDate = options?.referenceDate ?? new Date();
	const defaultCountryCode = options?.defaultCountryCode ?? "RU";
	const { fileName, inferredParent } = splitPathSegments(safeInput);
	const explicitParent = options?.parentFolderName !== undefined ? options.parentFolderName : inferredParent;
	const parentFolderName = explicitParent ? String(explicitParent).trim().slice(0, MAX_SEGMENT_LENGTH) || null : null;

	const fileParsed = parseSingleSegment(fileName, true, referenceDate, defaultCountryCode);
	const parentParsed = isUsableParentFolder(parentFolderName)
		? parseSingleSegment(parentFolderName, false, referenceDate, defaultCountryCode)
		: null;

	const useParentName = fileParsed.nameTokens.length === 0 && (parentParsed?.nameTokens.length ?? 0) > 0;
	const nameTokens = useParentName ? (parentParsed?.nameTokens ?? []) : fileParsed.nameTokens;
	const hasInitials = useParentName ? (parentParsed?.hasInitials ?? false) : fileParsed.hasInitials;
	const parsedFullName = nameTokens.length > 0 ? nameTokens.join(" ") : null;
	const isGenericPlaceholderName = !parsedFullName || isGenericPlaceholderPatientName(parsedFullName);

	return {
		rawFileName: fileName,
		parentFolderName,
		chartNumber: fileParsed.chartNumber ?? parentParsed?.chartNumber ?? null,
		uuid: fileParsed.uuid ?? parentParsed?.uuid ?? null,
		birthDate: fileParsed.birthDate ?? parentParsed?.birthDate ?? null,
		studyDateHint: fileParsed.studyDateHint ?? parentParsed?.studyDateHint ?? null,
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

module.exports = {
	extractImagingFilenameHints,
	isGenericPlaceholderPatientName,
	isValidCalendarYmd,
	isValidStrictFdiToothInput,
	normalizePhoneToE164,
};
