import { getCallingCodeForE164, normalizePhone } from "@dental/shared";

/**
 * duplicateFuzzyMetrics.ts — Математика нечеткого сопоставления пациентов,
 * защита от подмены букв (гомоглифы Cyrillic vs Latin), нормализация телефонов и СНИЛС,
 * расстояние Дамерау — Левенштейна и стемминг славянских фамилий.
 *
 * Мандаты: 8b (строго <= 800 строк), 8e (Doctor Autonomy & отсутствие ложных блокировок).
 */

/**
 * Канонизация визуальных латинских гомоглифов в кириллицу (Cyrillic vs Latin spoofing defense).
 * Предотвращает создание дублей с подменой визуально идентичных букв:
 * a->а, b->в, c->с, e->е, h->н, k->к, m->м, o->о, p->р, t->т, x->х, y->у.
 */
export function canonicalizeHomoglyphs(raw: string): string {
	return (raw ?? "").replace(/[a-zA-Z]/g, (char) => {
		switch (char) {
			case "a":
			case "A":
				return "а";
			case "b":
			case "B":
				return "в";
			case "c":
			case "C":
				return "с";
			case "e":
			case "E":
				return "е";
			case "h":
			case "H":
				return "н";
			case "k":
			case "K":
				return "к";
			case "m":
			case "M":
				return "м";
			case "o":
			case "O":
				return "о";
			case "p":
			case "P":
				return "р";
			case "t":
			case "T":
				return "т";
			case "x":
			case "X":
				return "х";
			case "y":
			case "Y":
				return "у";
			default:
				return char;
		}
	});
}

function splitPhoneSegments(raw: string | null | undefined): string[] {
	if (!raw) return [];
	const text = raw.replace(/(?:доб\.?|добавочный|ext\.?|extension|x|#)\s*\d+.*$/i, "").trim();
	if (!text) return [];
	const totalDigits = text.replace(/\D/g, "");
	let delimiter = /[,;]|\s\/\s|\sили\s|\sи\s/i;
	if (totalDigits.length > 11 && text.includes("/")) {
		delimiter = /[,;/]|\sили\s|\sи\s/i;
	}
	return text.split(delimiter).map((s) => s.trim()).filter(Boolean);
}

/**
 * Классифицирует E.164-ключ (цифры без `+`) по коду страны ITU-T и различает
 * Казахстан (`+7 6xx / +7 7xx`) и Россию (`+7 3xx / 4xx / 8xx / 9xx`) внутри `+7`.
 */
export function getPhoneCountryBucket(digitsKey: string): string | null {
	const cc = getCallingCodeForE164(digitsKey);
	if (!cc) return null;
	if (cc === "7" && digitsKey.length === 11) {
		return digitsKey[1] === "6" || digitsKey[1] === "7" ? "7:KZ" : "7:RU";
	}
	return cc;
}

/**
 * Извлекает канонический полный E.164 ключ телефона (цифры без `+`, с сохранением кода страны).
 * Делегирует нормализацию в SSOT `normalizePhone` (`@dental/shared`), никогда не отбрасывает код
 * страны у `+375`/`+49`/`+1`/`+996`/`+995`/`+971`/`+998` и не переписывает `8…` → `+7…` без `RU`/`KZ`.
 */
export function phoneKey(
	raw: string | null,
	defaultCountryCode?: string | null | undefined,
): string | null {
	const segments = splitPhoneSegments(raw);
	const firstSegment = segments[0];
	if (!firstSegment) return null;

	const e164 = normalizePhone(firstSegment, defaultCountryCode);
	if (e164) {
		return e164.slice(1);
	}
	return null;
}

/**
 * Извлекает нормализованную строку цифр для поиска по номеру телефона (включая частичный ввод):
 * - `+998 (90) 123-45-67`, `+375 29 123-45-67`, `+49 170 1234567`, `+84 912 345678` → полный код страны.
 * - `+7 (999) 123-45-67`, `89991234567`, `9991234567` → национальный 10-значный needle (только RU/KZ).
 * - `8 (999) 123`, `+7 701 123`, `8701555` → снимаем RU/KZ префикс только вне чужих `defaultCountryCode`.
 * - последние 4 цифры `4567` → `4567`.
 */
export function extractPhoneSearchNeedle(
	raw: string | null | undefined,
	defaultCountryCode?: string | null | undefined,
): string | null {
	if (!raw) return null;
	const withoutExt = raw.replace(/(?:доб\.?|добавочный|ext\.?|extension|x|#)\s*\d+.*$/i, "").trim();
	if (!withoutExt) return null;
	const digits = withoutExt.replace(/\D/g, "");
	if (digits.length < 4) return null;

	// Явные международные номера не-'+7' и выход '00...' всегда сохраняют код страны целиком.
	if (withoutExt.startsWith("+") && !withoutExt.startsWith("+7")) {
		return digits;
	}
	if (digits.startsWith("00") && digits.length >= 6) {
		return digits.slice(2);
	}

	const normalizedCountry = defaultCountryCode?.trim().toUpperCase() || null;
	const isRuOrKz = normalizedCountry === "RU" || normalizedCountry === "KZ";

	if (withoutExt.startsWith("+7")) {
		return digits.length >= 5 ? digits.slice(1) : digits;
	}

	const fullKey = phoneKey(raw, defaultCountryCode);
	if (fullKey) {
		if (fullKey.startsWith("7") && fullKey.length === 11 && (isRuOrKz || normalizedCountry === null)) {
			return fullKey.slice(1);
		}
		return fullKey;
	}

	const looksLikeLocalRuOrKzPrefix =
		/^[78][\s\-().]/.test(withoutExt) ||
		(digits.length >= 6 && /^[78][346789]/.test(digits));
	if ((isRuOrKz || normalizedCountry === null) && looksLikeLocalRuOrKzPrefix && digits.length >= 5 && digits.length <= 11) {
		return digits.slice(1);
	}
	return digits;
}

/**
 * Извлекает все возможные полные E.164 ключи номеров телефонов из строки (если указано несколько).
 */
export function phoneKeys(
	raw: string | null,
	defaultCountryCode?: string | null | undefined,
): string[] {
	const segments = splitPhoneSegments(raw);
	const keys = new Set<string>();
	for (const seg of segments) {
		const key = phoneKey(seg, defaultCountryCode);
		if (key) keys.add(key);
	}
	return [...keys];
}

/**
 * Нормализация имени: гомоглифы в кириллицу, регистр, «ё», дефис в пробел для составных фамилий,
 * токенизация и сортировка слов (token-sort).
 * Обеспечивает строгую инвариантность к порядку слов и частям двойных фамилий:
 * «Мамин-Сибиряк» === «Мамин Сибиряк» === «Сибиряк-Мамин».
 */
export function nameKey(raw: string): string {
	const canonical = canonicalizeHomoglyphs(raw ?? "");
	return canonical
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/-/g, " ")
		.replace(/[^\p{L}\s]/gu, "")
		.split(/\s+/)
		.filter(Boolean)
		.sort()
		.join(" ");
}

export function surnameOf(fullName: string): string {
	const canonical = canonicalizeHomoglyphs(fullName ?? "");
	const cleaned = canonical
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/[^\p{L}\s-]/gu, "")
		.trim();
	return cleaned.split(/\s+/)[0] ?? "";
}

/**
 * Сравнение фамилий с распознаванием гендерных славянских окончаний
 * (-ов/-ова, -ев/-ева, -ин/-ина, -ский/-ская, -ый/-ая, -ий/-яя, -ой/-ая).
 * Позволяет корректно идентифицировать супругов и родственников с общим номером телефона
 * как `same_phone_and_surname`, а не `same_phone_only`.
 */
export function areSurnamesMatching(surnameA: string, surnameB: string): boolean {
	const a = surnameOf(surnameA);
	const b = surnameOf(surnameB);
	if (!a || !b) return false;
	if (a === b) return true;

	const stemSingle = (s: string): string => {
		const base = s.replace(/ё/g, "е");
		if (base.endsWith("ова") || base.endsWith("ева")) return base.slice(0, -1);
		if (base.endsWith("ина") || base.endsWith("ына")) return base.slice(0, -1);
		if (
			base.endsWith("ский") ||
			base.endsWith("ская") ||
			base.endsWith("ское") ||
			base.endsWith("ские")
		)
			return base.slice(0, -2);
		if (
			base.endsWith("цкий") ||
			base.endsWith("цкая") ||
			base.endsWith("цкое") ||
			base.endsWith("цкие")
		)
			return base.slice(0, -2);
		if (base.endsWith("ая") || base.endsWith("яя")) return base.slice(0, -2);
		if (base.endsWith("ый") || base.endsWith("ий") || base.endsWith("ой"))
			return base.slice(0, -2);
		return base;
	};

	const stem = (s: string): string => {
		return s
			.split("-")
			.map(stemSingle)
			.join("-");
	};

	return stem(a) === stem(b);
}

/**
 * Вычисляет расстояние Дамерау — Левенштейна между двумя строками.
 * Учитывает вставки, удаления, замены и транспозиции двух соседних символов.
 */
export function damerauLevenshteinDistance(a: string, b: string): number {
	const aLen = a.length;
	const bLen = b.length;
	if (aLen === 0) return bLen;
	if (bLen === 0) return aLen;
	if (a === b) return 0;

	const maxDist = aLen + bLen;
	const da = new Map<string, number>();
	const stride = bLen + 2;
	const d = new Int32Array((aLen + 2) * stride);

	const get = (r: number, c: number): number => d[r * stride + c] ?? 0;
	const set = (r: number, c: number, v: number): void => {
		d[r * stride + c] = v;
	};

	set(0, 0, maxDist);
	for (let i = 0; i <= aLen; i += 1) {
		set(i + 1, 0, maxDist);
		set(i + 1, 1, i);
	}
	for (let j = 0; j <= bLen; j += 1) {
		set(0, j + 1, maxDist);
		set(1, j + 1, j);
	}

	for (let i = 1; i <= aLen; i += 1) {
		let dbCol = 0;
		const aChar = a[i - 1] ?? "";
		for (let j = 1; j <= bLen; j += 1) {
			const bChar = b[j - 1] ?? "";
			const k = da.get(bChar) ?? 0;
			const l = dbCol;
			const cost = aChar === bChar ? 0 : 1;
			if (cost === 0) dbCol = j;

			const del = get(i, j + 1) + 1;
			const ins = get(i + 1, j) + 1;
			const sub = get(i, j) + cost;
			const trans = get(k, l) + (i - k - 1) + 1 + (j - l - 1);

			set(i + 1, j + 1, Math.min(del, ins, sub, trans));
		}
		da.set(aChar, i);
	}

	return get(aLen + 1, bLen + 1);
}

/** Сходство строк по Дамерау — Левенштейну (0..1). */
export function stringLevenshteinSimilarity(a: string, b: string): number {
	if (a === b) return 1.0;
	const maxLen = Math.max(a.length, b.length);
	if (maxLen === 0) return 1.0;
	const dist = damerauLevenshteinDistance(a, b);
	return Math.max(0, 1 - dist / maxLen);
}

/** Построение набора триграмм с граничными маркерами. */
export function buildTrigrams(str: string): Set<string> {
	const set = new Set<string>();
	const padded = `  ${str}  `;
	for (let i = 0; i < padded.length - 2; i += 1) {
		set.add(padded.slice(i, i + 3));
	}
	return set;
}

/** Коэффициент Сёренсена — Дайса по триграммам (0..1). */
export function trigramSimilarity(a: string, b: string): number {
	if (a === b) return 1.0;
	if (!a || !b) return 0.0;
	const triA = buildTrigrams(a);
	const triB = buildTrigrams(b);
	let intersection = 0;
	for (const tri of triA) {
		if (triB.has(tri)) intersection += 1;
	}
	const total = triA.size + triB.size;
	return total === 0 ? 1.0 : (2 * intersection) / total;
}

/**
 * Нечеткое сходство ФИО с комбинированием Дамерау — Левенштейна,
 * триграмм, перестановки слов (token-sort) и частичного совпадения (отсутствие отчества).
 */
export function nameFuzzySimilarity(rawA: string, rawB: string): number {
	const normA = nameKey(rawA);
	const normB = nameKey(rawB);
	if (!normA || !normB) return 0.0;
	if (normA === normB) return 1.0;

	// 1. Прямое сходство по Левенштейну
	const levSim = stringLevenshteinSimilarity(normA, normB);
	// 2. Сходство по триграммам
	const triSim = trigramSimilarity(normA, normB);

	// 3. Token-sort: сортировка слов (например «Иван Иванович Иванов» == «Иванов Иван Иванович»)
	const tokensA = normA.split(" ").filter(Boolean);
	const tokensB = normB.split(" ").filter(Boolean);
	const sortedA = [...tokensA].sort().join(" ");
	const sortedB = [...tokensB].sort().join(" ");
	const tokenSortSim =
		sortedA === sortedB ? 1.0 : stringLevenshteinSimilarity(sortedA, sortedB);

	// 4. Частичное совпадение слов (например фамилия + имя совпали, а отчество отсутствует)
	let matchedWords = 0;
	for (const wordA of tokensA) {
		if (
			tokensB.some((wordB) => stringLevenshteinSimilarity(wordA, wordB) >= 0.85)
		) {
			matchedWords += 1;
		}
	}
	const minTokens = Math.min(tokensA.length, tokensB.length);
	const tokenCoverage = minTokens > 0 ? matchedWords / minTokens : 0;
	const tokenOverlapSim =
		tokensA.length !== tokensB.length && tokenCoverage === 1.0 ? 0.85 : 0;

	return Math.max(levSim, triSim, tokenSortSim, tokenOverlapSim);
}

/** Нормализация СНИЛС (11 цифр). */
export function snilsKey(raw: string | null | undefined): string | null {
	const digits = (raw ?? "").replace(/\D/g, "");
	return digits.length === 11 ? digits : null;
}

/** Нормализация номера телефона в формат E.164 через SSOT `normalizePhone` (`@dental/shared`). */
export function normalizePhoneE164(
	raw: string | null | undefined,
	defaultCountryCode?: string | null | undefined,
): string | null {
	return normalizePhone(raw, defaultCountryCode);
}

/** Нормализация даты рождения (DD.MM.YYYY, DD/MM/YYYY, YYYY-MM-DD) в ISO YYYY-MM-DD. */
export function normalizeBirthDateIso(raw: string | null | undefined): string | null {
	const value = (raw ?? "").trim();
	if (!value) return null;
	const isoMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
	if (isoMatch) {
		return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
	}
	const ruMatch = value.match(/^(\d{2})[./](\d{2})[./](\d{4})$/);
	if (ruMatch) {
		return `${ruMatch[3]}-${ruMatch[2]}-${ruMatch[1]}`;
	}
	return null;
}

/** Нормализация серии и номера паспорта РФ (10 цифр). */
export function passportKey(raw: string | null | undefined): string | null {
	const digits = (raw ?? "").replace(/\D/g, "");
	return digits.length === 10 ? digits : null;
}

/** Нормализация номера полиса ОМС (16 цифр). */
export function omsKey(raw: string | null | undefined): string | null {
	const digits = (raw ?? "").replace(/\D/g, "");
	return digits.length === 16 ? digits : null;
}

/** Сходство СНИЛС (1.0 при точном совпадении 11 цифр, 0.85 при опечатке в 1 цифру, иначе 0.0). */
export function snilsFuzzySimilarity(
	snilsA: string | null | undefined,
	snilsB: string | null | undefined,
): number | null {
	const a = snilsKey(snilsA);
	const b = snilsKey(snilsB);
	if (!a || !b) return null;
	if (a === b) return 1.0;
	if (damerauLevenshteinDistance(a, b) === 1) return 0.85;
	return 0.0;
}

/** Сходство телефона по полному E.164 ключу (1.0 — точное совпадение, 0.85 — опечатка в 1 цифру строго внутри одной страны и одного региона `+7` RU vs KZ). */
export function phoneFuzzySimilarity(
	phoneA: string | null | undefined,
	phoneB: string | null | undefined,
	defaultCountryCode?: string | null | undefined,
): number | null {
	const keysA = phoneKeys(phoneA ?? null, defaultCountryCode);
	const keysB = phoneKeys(phoneB ?? null, defaultCountryCode);
	if (keysA.length === 0 || keysB.length === 0) return null;

	// Проверяем точное пересечение среди любых указанных полных E.164 номеров
	for (const a of keysA) {
		for (const b of keysB) {
			if (a === b) return 1.0;
		}
	}

	// Нечёткий матч (опечатка в 1 цифру) разрешён только внутри одной страны (и отдельно KZ vs RU в +7)
	const primaryA = keysA[0];
	const primaryB = keysB[0];
	if (!primaryA || !primaryB || primaryA.length !== primaryB.length) return 0.0;
	const bucketA = getPhoneCountryBucket(primaryA);
	const bucketB = getPhoneCountryBucket(primaryB);
	if (!bucketA || bucketA !== bucketB) return 0.0;
	if (damerauLevenshteinDistance(primaryA, primaryB) === 1) return 0.85;

	return 0.0;
}

/** Сходство даты рождения. */
export function birthDateFuzzySimilarity(
	dobA: string | null | undefined,
	dobB: string | null | undefined,
): number | null {
	const rawA = (dobA ?? "").trim();
	const rawB = (dobB ?? "").trim();
	if (!rawA || !rawB) return null;
	const a = normalizeBirthDateIso(rawA) ?? rawA;
	const b = normalizeBirthDateIso(rawB) ?? rawB;
	if (a === b) return 1.0;
	// День и месяц перепутаны (YYYY-MM-DD vs YYYY-DD-MM)
	const matchA = a.match(/^(\d{4})-(\d{2})-(\d{2})$/);
	const matchB = b.match(/^(\d{4})-(\d{2})-(\d{2})$/);
	if (matchA && matchB) {
		if (
			matchA[1] === matchB[1] &&
			matchA[2] === matchB[3] &&
			matchA[3] === matchB[2]
		) {
			return 0.85;
		}
	}
	if (damerauLevenshteinDistance(a, b) === 1) return 0.8;
	return 0.0;
}

/** Пара идентификаторов в устойчивом порядке — чтобы не считать дважды. */
export function pairKey(left: string, right: string): string {
	return left < right ? `${left}|${right}` : `${right}|${left}`;
}

export const QWERTY_TO_JCUKEN_MAP: Readonly<Record<string, string>> = {
	q: "й", w: "ц", e: "у", r: "к", t: "е", y: "н", u: "г", i: "ш", o: "щ", p: "з",
	"[": "х", "{": "Х", "]": "ъ", "}": "Ъ",
	a: "ф", s: "ы", d: "в", f: "а", g: "п", h: "р", j: "о", k: "л", l: "д",
	";": "ж", ":": "Ж", "'": "э", '"': "Э",
	z: "я", x: "ч", c: "с", v: "м", b: "и", n: "т", m: "ь",
	",": "б", "<": "Б", ".": "ю", ">": "Ю",
	"`": "ё", "~": "Ё",
};

/**
 * Преобразование ошибочного ввода на латинской раскладке клавиатуры в русскую (Qwerty -> Йцукен).
 */
export function convertQwertyMistype(raw: string): string {
	return (raw ?? "").replace(/[a-zA-Z[\]{};':",.<>`~]/g, (char) => {
		const lower = char.toLowerCase();
		const mapped = QWERTY_TO_JCUKEN_MAP[lower];
		if (!mapped) return char;
		return char === char.toUpperCase() && char !== char.toLowerCase()
			? mapped.toUpperCase()
			: mapped;
	});
}

export const LATIN_TO_CYR_RULES: readonly (readonly [RegExp, string])[] = [
	[/shch/gi, "щ"],
	[/yo/gi, "ё"],
	[/zh/gi, "ж"],
	[/ch/gi, "ч"],
	[/sh/gi, "ш"],
	[/yu/gi, "ю"],
	[/ya/gi, "я"],
	[/ts/gi, "ц"],
	[/tc/gi, "ц"],
	[/kh/gi, "х"],
	[/ii\b/gi, "ий"],
	[/iy\b/gi, "ий"],
	[/yy\b/gi, "ый"],
	[/([aeiouаеёиоуыэюя])i\b/gi, "$1й"],
	[/([aeouаеоу])i(?=[b-df-hj-np-tv-zкнгшщзхфвпрлджчсмтб])/gi, "$1й"],
	[/([aeiouyаеёиоуыэюя])y/gi, "$1й"],
	[/y([aeiouаеёиоуыэюя])/gi, "й$1"],
	[/a/gi, "а"], [/b/gi, "б"], [/v/gi, "в"], [/w/gi, "в"],
	[/g/gi, "г"], [/d/gi, "д"], [/e/gi, "е"], [/z/gi, "з"],
	[/i/gi, "и"], [/j/gi, "й"], [/k/gi, "к"], [/l/gi, "л"],
	[/m/gi, "м"], [/n/gi, "н"], [/o/gi, "о"], [/p/gi, "п"],
	[/r/gi, "р"], [/s/gi, "с"], [/t/gi, "т"], [/u/gi, "у"],
	[/f/gi, "ф"], [/h/gi, "х"], [/c/gi, "к"], [/x/gi, "кс"],
	[/y/gi, "ы"],
];

/**
 * Транслитерация латиницы в кириллицу (например, Ivanov -> Иванов).
 */
export function transliterateLatinToCyrillic(raw: string): string {
	let res = raw ?? "";
	for (const [pattern, rep] of LATIN_TO_CYR_RULES) {
		res = res.replace(pattern, (match: string, ...args: unknown[]) => {
			let expanded = rep;
			for (let i = 0; i < args.length - 2; i++) {
				const group = args[i];
				if (typeof group === "string") {
					expanded = expanded.replaceAll(`$${i + 1}`, group);
				}
			}
			const firstChar = match.charAt(0);
			if (firstChar && firstChar === firstChar.toUpperCase()) {
				return expanded.charAt(0).toUpperCase() + expanded.slice(1);
			}
			return expanded;
		});
	}
	return res;
}

