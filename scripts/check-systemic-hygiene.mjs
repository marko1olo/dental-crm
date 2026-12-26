#!/usr/bin/env node
/**
 * scripts/check-systemic-hygiene.mjs — W74 / H-75 Unified Systemic Hygiene Ratchet Gate.
 *
 * Единый сквозной машинный гейт с храповиком (baseline только вниз — по правилам И по файлам)
 * по всему монорепозиторию (`apps/web/src`, `apps/api/src`, `packages/shared/src`).
 * Объединяет два домена в 1 скрипт (+ 1 JSON baseline) ради соблюдения бюджета `scripts/`.
 *
 * Домен 1 (`--clinic-time`):
 *   - `utc_date_slice`                  — `.toISOString().slice(0, 10)` / `.substring(0, 10)` /
 *                                         `.substr(0, 10)` / `.split("T")[0]`
 *                                         (пропускает чистые UTC-якоря `Date.UTC(...)` / `T00:00:00Z` / `setUTC*`).
 *   - `local_date_year_or_parts`        — `new Date().getFullYear()` / `.getMonth()` / `.getDate()`
 *                                         и обход `const now = new Date(); now.getFullYear()`.
 *   - `hardcoded_year_array_or_default` — массивы `[2024, 2025, 2026]` / `[2025, 2026, 2027]` и дефолты
 *                                         `taxYear = 2026` / `|| 2026` / `useState(2026)` / `2027`.
 *
 * Домен 2 (`--fake-requisites`):
 *   - `fake_russian_inn_kpp_ogrn_snils` — "7701234567", "7701234560", "7701987654", "770101001",
 *                                         "7704123456", "7728412345", "123-456-789 01", "123-456-789 00",
 *                                         "0000000000", "00000000000", "ЛО-77-01-019842", "7A4K-9M2N".
 *   - `fake_clinic_address_or_phone`    — "ул. Тверская", "ул. Клиническая", "ул. Долгоруковская",
 *                                         "+7 (495) 789-", "+7 (495) 123-45-67", "+7 (999) 000-00-00",
 *                                         "+7 (999) 111-22-33", "Арт-Дент Лаб"
 *                                         (вне `placeholder=` и строго `isDemoShowcaseMode()`).
 *   - `phantom_nil_uuid_fallback`       — `||` / `??` на нулевой/фантомный UUID
 *                                         (пропускает sentinel-сравнения `=== NIL_UUID` / `!== NIL_UUID`).
 *   - `raw_navigator_clipboard`         — `navigator.clipboard.writeText(` вне SSOT `CopyableValue.tsx`.
 *
 * Режимы:
 *   node scripts/check-systemic-hygiene.mjs --clinic-time       # Проверка домена clinic-time
 *   node scripts/check-systemic-hygiene.mjs --fake-requisites   # Проверка домена fake-requisites
 *   node scripts/check-systemic-hygiene.mjs --all               # Оба домена за один проход (по умолчанию)
 *   node scripts/check-systemic-hygiene.mjs --list [rule]       # Координаты [ФАЙЛ:СТРОКА] + топ-10 папок
 *   node scripts/check-systemic-hygiene.mjs --no-tighten        # Только проверка без модификации baseline JSON
 *   node scripts/check-systemic-hygiene.mjs --update-baseline   # Явная перезапись baseline JSON
 *   node scripts/check-systemic-hygiene.mjs --strict            # Строгий режим: 0 нарушений по всем правилам
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_REPO_ROOT = resolve(__dirname, "..");
const DEFAULT_BASELINE_PATH = join(__dirname, "config", "systemic-hygiene-baseline.json");

export const CLINIC_TIME_RULES = [
	"utc_date_slice",
	"indirect_utc_date_slice",
	"local_date_year_or_parts",
	"hardcoded_year_array_or_default",
];

export const FAKE_REQUISITES_RULES = [
	"fake_russian_inn_kpp_ogrn_snils",
	"fake_clinic_address_or_phone",
	"fake_phone_495_zeros",
	"phantom_nil_uuid_fallback",
	"raw_navigator_clipboard",
];

/**
 * Глубокие дополнительные правила v2.0 (замеряются и печатаются в `--all` / `--deep` / `--list`,
 * в `--strict` дают EXIT 1; не ломают существующий `systemic-hygiene-baseline.json` молча).
 */
export const ADVISORY_RULES = [
	"local_time_hours_or_day",
	"locale_date_missing_timezone",
];

export const ALL_HYGIENE_RULES = [...CLINIC_TIME_RULES, ...FAKE_REQUISITES_RULES];

export const RULE_TO_DOMAIN = {
	utc_date_slice: "clinicTime",
	indirect_utc_date_slice: "clinicTime",
	local_date_year_or_parts: "clinicTime",
	hardcoded_year_array_or_default: "clinicTime",
	fake_russian_inn_kpp_ogrn_snils: "fakeRequisites",
	fake_clinic_address_or_phone: "fakeRequisites",
	fake_phone_495_zeros: "fakeRequisites",
	phantom_nil_uuid_fallback: "fakeRequisites",
	raw_navigator_clipboard: "fakeRequisites",
	local_time_hours_or_day: "advisory",
	locale_date_missing_timezone: "advisory",
};

export const HYGIENE_DIAGNOSTICS = {
	utc_date_slice: {
		title: "UTC-дрейф календарной даты через `.toISOString().slice(0, 10)`",
		clinicalDanger:
			"В клиниках РФ (Калининград UTC+2 .. Камчатка UTC+12 — Москва +3, Новосибирск +7, Владивосток +10) " +
			"после локальной полуночи или на утреннем приёме `.toISOString().slice(0, 10)` возвращает ВЧЕРАШНЮЮ дату по UTC! " +
			"Ночная/утренняя запись, кассовая смена, Z-отчёт, журнал СанПиН и договор улетают в чужой день.",
		ssotFix:
			"Используй SSOT `@dental/shared/time/clinicTime`: `getClinicTodayYmd(clinicTimezone)` для сегодняшней даты " +
			"или `formatDateIsoInTimeZone(instant, clinicTimezone)` / `formatInClinicTz(instant, clinicTimezone, \"YYYY-MM-DD\")`.",
		antiBypass:
			"Не меняй `.slice(0, 10)` на `.substring(0, 10)` и не выноси `toISOString()` в переменную — передавай `clinicTimezone`!",
	},
	local_date_year_or_parts: {
		title: "Локальные часы ОС/браузера `new Date().getFullYear() / .getMonth() / .getDate()`",
		clinicalDanger:
			"На сервере в Docker/Cloud стоит UTC, а на планшете врача часовой пояс может отличаться от клиники. На границе полуночи, " +
			"конца месяца или 31 декабря / 1 января локальные `getFullYear()`/`getMonth()`/`getDate()` расходятся с `clinicTimezone`: " +
			"справки НДФЛ, номера договоров, отчёты ФНС и расписание смен получают неверный год/месяц/день.",
		ssotFix:
			"Используй SSOT `@dental/shared/time/clinicTime`: `getClinicWallClockParts(now, clinicTimezone)` " +
			"(`parts.year`, `parts.month`, `parts.day`) или `getClinicTodayYmd(clinicTimezone)` (с дефолтом `DEFAULT_CLINIC_TIMEZONE`).",
		antiBypass:
			"Не выноси `const now = new Date(); now.getFullYear()` в отдельную строку — гейт ловит и это! Бери части даты из `getClinicWallClockParts`.",
	},
	hardcoded_year_array_or_default: {
		title: "Замороженный список годов (`[2024, 2025, 2026]`) или хардкод-дефолт года (`= 2026` / `|| 2026` / `useState(2026)`)",
		clinicalDanger:
			"1 января следующего года вся клиника упрётся в «замороженный 2026»: пациенты не смогут получить справку НДФЛ " +
			"за новый год, расписание смен и фильтры отчётов будут молча откатываться на старый год без явной ошибки.",
		ssotFix:
			"Вычисляй текущий год динамически через `getClinicWallClockParts(new Date(), clinicTimezone).year` из `@dental/shared/time/clinicTime` " +
			"и строй диапазон годов от него (например, `[currentYear - 2, currentYear - 1, currentYear]`).",
		antiBypass:
			"Запрещено просто дописывать `2027` в хардкодный массив или менять `2026` на `2027` — год обязан вычисляться от `clinicTimezone`!",
	},
	fake_russian_inn_kpp_ogrn_snils: {
		title: "Захардкоженные фейковые реквизиты РФ (ИНН/КПП/ОГРН/СНИЛС/лицензия)",
		clinicalDanger:
			"Если у реальной клиники в настройках не заполнено поле или сеть мигнула, в печатный договор, справку ФНС НДФЛ, " +
			"РЭМД/ЕГИСЗ или кассовый чек молча подставляются чужие московские ИНН `7701234567`, СНИЛС `123-456-789 01` " +
			"или нули `0000000000`. Это юридический брак документа и штраф налоговой/Росздравнадзора.",
		ssotFix:
			"Читай реальные реквизиты из таблицы `organizations` / профиля клиники, а при отсутствии оставляй честную пустую строку `\"\"` " +
			"с понятным Empty State. Демо-реквизиты допустимы строго за `isDemoShowcaseMode()`.",
		antiBypass:
			"Не прячь ИНН/КПП в дефолт пропсов/хуков и не маскируй конкатенацией — в боевом коде не должно быть выдуманных реквизитов.",
	},
	fake_clinic_address_or_phone: {
		title: "Захардкоженный вымышленный адрес или телефон клиники",
		clinicalDanger:
			"Реальная клиника в Екатеринбурге, Казани или Краснодаре отправляет пациенту напоминание, договор или паспорт импланта " +
			"с чужим адресом «ул. Тверская» / «ул. Долгоруковская» и московским номером `+7 (495) 789-...`! Пациент звонит незнакомцам.",
		ssotFix:
			"Бери адрес и телефон строго из реквизитов `organizations` / профиля клиники, а при отсутствии показывай пустое поле. " +
			"Для примеров в полях ввода используй JSX `placeholder=\"...\"`, для демо — `isDemoShowcaseMode()`.",
		antiBypass:
			"Не подставляй фейковый адрес в `useState(...)` или `|| \"ул. Тверская...\"` — в бою допустимы только данные БД.",
	},
	phantom_nil_uuid_fallback: {
		title: "Фантомный фолбэк `||` / `??` на нулевой UUID (`00000000-0000-...-000000000000/1`)",
		clinicalDanger:
			"Подмена отсутствующего `userId` / `patientId` / `organizationId` на нулевой UUID проталкивает запись в БД с битым " +
			"аудитом, рвёт внешние ключи (FK violation 23503) или смешивает чужие сущности под одним фантомным идентификатором.",
		ssotFix:
			"Проверяй наличие ID явным guard-clause (`if (!id) throw ...` / `400`/`401` / честный `null` в nullable-колонке). " +
			"Нулевой UUID допустим только для явных sentinel-сравнений (`id === NIL_UUID` / `id !== NIL_UUID`).",
		antiBypass:
			"Не переписывай `|| \"00000000-...\"` на `?? \"00000000-...\"` или многострочный перенос — гейт ловит оба варианта.",
	},
	raw_navigator_clipboard: {
		title: "Прямой вызов `navigator.clipboard.writeText(...)` или `document.execCommand(\"copy\")` в обход SSOT `copyToClinicClipboard`",
		clinicalDanger:
			"В локальных HTTP LAN-клиниках (`http://192.168.x.x`), во встроенных WebView и при отказе прав браузера " +
			"`navigator.clipboard.writeText()` падает с `NotAllowedError` / `TypeError`, а рядом показывается ложный зелёный тост «Скопировано»!",
		ssotFix:
			"Используй единый SSOT `copyToClinicClipboard(text)` из `@/components/ui/CopyableValue` " +
			"(с fallback и честным возвратом `Promise<boolean>`) и показывай success-тост ТОЛЬКО когда `ok === true`.",
		antiBypass:
			"Запрещено звать `navigator.clipboard.writeText` напрямую, через деструктуризацию `const { clipboard } = navigator`, `navigator[\"clipboard\"]` или `document.execCommand(\"copy\")`.",
	},
	indirect_utc_date_slice: {
		title: "Косвенный UTC-срез даты через промежуточную переменную (`const iso = d.toISOString(); iso.slice(0, 10)`)",
		clinicalDanger:
			"Эквивалент `.toISOString().slice(0, 10)`: на стыке суток в РФ (+2..+12) дата съезжает на вчерашний день.",
		ssotFix: "Используй `getClinicTodayYmd(clinicTimezone)` / `formatDateIsoInTimeZone(instant, clinicTimezone)`.",
		antiBypass: "Не выноси `.toISOString()` в переменную перед `.slice(0, 10)` / `.split(\"T\")[0]`.",
	},
	local_time_hours_or_day: {
		title: "Локальные часы ОС/браузера `.getHours() / .getDay() / .setHours(...)`",
		clinicalDanger:
			"На UTC-сервере и планшете вне пояса клиники `getHours()`/`getDay()`/`setHours()` ломают дедлайны, смены и расписание.",
		ssotFix: "Используй `getClinicWallClockParts(now, clinicTimezone)` (`hour`, `weekday`) и `getClinicDayBoundsUtc`.",
		antiBypass: "Не прячь `new Date()` в `const now = new Date(); now.getHours()`.",
	},
	locale_date_missing_timezone: {
		title: "`toLocaleDateString` / `toLocaleTimeString` / `Intl.DateTimeFormat` без явного `timeZone`",
		clinicalDanger:
			"Без `timeZone` форматирование даты/времени зависит от часового пояса ОС пользователя или UTC-контейнера.",
		ssotFix: "Передавай `{ timeZone: clinicTimezone }` или используй `formatInClinicTz` из `@dental/shared/time/clinicTime`.",
		antiBypass: "Не опускай `timeZone` в `Intl.DateTimeFormat` / `toLocaleDateString` / `toLocaleTimeString`.",
	},
	fake_phone_495_zeros: {
		title: "Фолбэк-телефон `+7 (495) 000-00-00` вне `placeholder=` и `isDemoShowcaseMode()`",
		clinicalDanger: "Клиника отправляет пациентам несуществующий московский номер вместо пустого поля/своего телефона.",
		ssotFix: "Бери телефон из профиля клиники в БД; при отсутствии оставляй `\"\"`.",
		antiBypass: "Используй `placeholder=\"+7 (495) 000-00-00\"` только в подсказке поля ввода.",
	},
};

const SCAN_ROOTS = ["apps/web/src", "apps/api/src", "packages/shared/src"];
const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);
const SKIP_DIR_NAMES = new Set([
	"node_modules",
	"dist",
	".vite",
	"__tests__",
	"tests",
	"fixtures",
	"sampleData",
	"demo",
	"demoModeModules",
	"eval",
	"scratch",
	"test-utils",
	"seeds",
	"migrations",
]);

function isIdentStartCode(code) {
	return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36;
}

function isIdentPartCode(code) {
	return isIdentStartCode(code) || (code >= 48 && code <= 57);
}

const REGEX_PREV_KEYWORDS = new Set([
	"return",
	"throw",
	"case",
	"in",
	"of",
	"typeof",
	"void",
	"delete",
	"new",
	"yield",
	"await",
	"else",
	"do",
]);

/**
 * Быстрый однопроходный лексер (без regex на символ): вырезает `//` и `/* ... * /`, сохраняя точные номера строк.
 * Возвращает одновременно:
 *   - `codeNoComments` (строки сохранены, комментарии заменены пробелами)
 *   - `codeNoStrings`  (комментарии и содержимое строковых/шаблонных литералов заменены пробелами; `${...}` сохранено)
 *   - `quotedSpans`    (точные `{ start, value }` всех строковых/шаблонных литералов)
 */
export function lexSourcePreservingLines(source) {
	const n = source.length;
	const noComments = new Array(n);
	const noStrings = new Array(n);
	const quotedSpans = [];
	let i = 0;
	let lastNonWs = "";
	let lastIdent = "";
	const templateBraceStack = [];

	const canStartRegex = () => {
		if (!lastNonWs) return true;
		if ("([{:;,=!?&|+-*%^~<>".includes(lastNonWs)) return true;
		if (REGEX_PREV_KEYWORDS.has(lastIdent)) return true;
		return false;
	};

	const scanTemplateBody = (spanStart) => {
		while (i < n) {
			const c = source[i];
			if (c === "\\") {
				noComments[i] = c;
				noStrings[i] = " ";
				i++;
				if (i < n) {
					const esc = source[i];
					noComments[i] = esc;
					noStrings[i] = esc === "\n" || esc === "\r" ? esc : " ";
					i++;
				}
				continue;
			}
			if (c === "$" && i + 1 < n && source[i + 1] === "{") {
				quotedSpans.push({ start: spanStart, value: source.slice(spanStart, i) });
				noComments[i] = "$";
				noComments[i + 1] = "{";
				noStrings[i] = "$";
				noStrings[i + 1] = "{";
				i += 2;
				templateBraceStack.push(1);
				lastNonWs = "{";
				lastIdent = "";
				return;
			}
			if (c === "`") {
				noComments[i] = c;
				noStrings[i] = c;
				i++;
				quotedSpans.push({ start: spanStart, value: source.slice(spanStart, i) });
				lastNonWs = "`";
				lastIdent = "";
				return;
			}
			noComments[i] = c;
			noStrings[i] = c === "\n" || c === "\r" ? c : " ";
			i++;
		}
		quotedSpans.push({ start: spanStart, value: source.slice(spanStart, i) });
	};

	while (i < n) {
		const ch = source[i];
		const next = i + 1 < n ? source[i + 1] : "";

		// Line comment //
		if (ch === "/" && next === "/") {
			noComments[i] = " ";
			noComments[i + 1] = " ";
			noStrings[i] = " ";
			noStrings[i + 1] = " ";
			i += 2;
			while (i < n && source[i] !== "\n") {
				const sp = source[i] === "\r" ? "\r" : " ";
				noComments[i] = sp;
				noStrings[i] = sp;
				i++;
			}
			continue;
		}

		// Block comment /* ... */
		if (ch === "/" && next === "*") {
			noComments[i] = " ";
			noComments[i + 1] = " ";
			noStrings[i] = " ";
			noStrings[i + 1] = " ";
			i += 2;
			while (i < n) {
				if (source[i] === "*" && i + 1 < n && source[i + 1] === "/") {
					noComments[i] = " ";
					noComments[i + 1] = " ";
					noStrings[i] = " ";
					noStrings[i + 1] = " ";
					i += 2;
					break;
				}
				const sp = source[i] === "\n" || source[i] === "\r" ? source[i] : " ";
				noComments[i] = sp;
				noStrings[i] = sp;
				i++;
			}
			continue;
		}

		// Single or double quoted string
		if (ch === '"' || ch === "'") {
			const quote = ch;
			const spanStart = i;
			noComments[i] = ch;
			noStrings[i] = ch;
			i++;
			while (i < n) {
				const c = source[i];
				if (c === "\\") {
					noComments[i] = c;
					noStrings[i] = " ";
					i++;
					if (i < n) {
						const esc = source[i];
						noComments[i] = esc;
						noStrings[i] = esc === "\n" || esc === "\r" ? esc : " ";
						i++;
					}
					continue;
				}
				if (c === quote) {
					noComments[i] = c;
					noStrings[i] = c;
					i++;
					break;
				}
				noComments[i] = c;
				noStrings[i] = c === "\n" || c === "\r" ? c : " ";
				i++;
			}
			quotedSpans.push({ start: spanStart, value: source.slice(spanStart, i) });
			lastNonWs = quote;
			lastIdent = "";
			continue;
		}

		// Template literal `...`
		if (ch === "`") {
			const spanStart = i;
			noComments[i] = ch;
			noStrings[i] = ch;
			i++;
			scanTemplateBody(spanStart);
			continue;
		}

		// Closing brace inside `${ ... }` resumes template literal
		if (ch === "}" && templateBraceStack.length > 0) {
			const top = templateBraceStack[templateBraceStack.length - 1] - 1;
			if (top === 0) {
				templateBraceStack.pop();
				noComments[i] = "}";
				noStrings[i] = "}";
				i++;
				scanTemplateBody(i);
				continue;
			}
			templateBraceStack[templateBraceStack.length - 1] = top;
			noComments[i] = ch;
			noStrings[i] = ch;
			lastNonWs = ch;
			lastIdent = "";
			i++;
			continue;
		}

		if (ch === "{" && templateBraceStack.length > 0) {
			templateBraceStack[templateBraceStack.length - 1]++;
			noComments[i] = ch;
			noStrings[i] = ch;
			lastNonWs = ch;
			lastIdent = "";
			i++;
			continue;
		}

		// Regex literal /.../
		if (ch === "/" && next !== "/" && next !== "*" && canStartRegex()) {
			noComments[i] = ch;
			noStrings[i] = ch;
			i++;
			let inCharClass = false;
			while (i < n) {
				const c = source[i];
				if (c === "\n" || c === "\r") {
					noComments[i] = c;
					noStrings[i] = c;
					i++;
					break;
				}
				if (c === "\\") {
					noComments[i] = c;
					noStrings[i] = " ";
					i++;
					if (i < n) {
						noComments[i] = source[i];
						noStrings[i] = " ";
						i++;
					}
					continue;
				}
				if (c === "[") inCharClass = true;
				else if (c === "]") inCharClass = false;
				else if (c === "/" && !inCharClass) {
					noComments[i] = c;
					noStrings[i] = c;
					i++;
					while (i < n) {
						const fc = source.charCodeAt(i);
						if ((fc >= 65 && fc <= 90) || (fc >= 97 && fc <= 122)) {
							noComments[i] = source[i];
							noStrings[i] = source[i];
							i++;
						} else {
							break;
						}
					}
					break;
				}
				noComments[i] = c;
				noStrings[i] = " ";
				i++;
			}
			lastNonWs = "/";
			lastIdent = "";
			continue;
		}

		// Identifier
		const code = source.charCodeAt(i);
		if (isIdentStartCode(code)) {
			const start = i;
			while (i < n && isIdentPartCode(source.charCodeAt(i))) {
				noComments[i] = source[i];
				noStrings[i] = source[i];
				i++;
			}
			lastIdent = source.slice(start, i);
			lastNonWs = source[i - 1];
			continue;
		}

		noComments[i] = ch;
		noStrings[i] = ch;
		if (code > 32) {
			lastNonWs = ch;
			lastIdent = "";
		}
		i++;
	}

	return {
		codeNoComments: noComments.join(""),
		codeNoStrings: noStrings.join(""),
		quotedSpans,
	};
}

function buildLineStarts(text) {
	const starts = [0];
	for (let i = 0; i < text.length; i++) {
		if (text.charCodeAt(i) === 10) starts.push(i + 1);
	}
	return starts;
}

function indexToLine(lineStarts, index) {
	let lo = 0;
	let hi = lineStarts.length - 1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (lineStarts[mid] <= index) lo = mid + 1;
		else hi = mid - 1;
	}
	return hi + 1;
}

function getLineSnippet(rawLines, lineNum) {
	const raw = rawLines[lineNum - 1] ?? "";
	const trimmed = raw.trim();
	return trimmed.length > 140 ? `${trimmed.slice(0, 137)}...` : trimmed;
}

export function shouldSkipPathForDomain(relPath, domain) {
	const norm = relPath.replace(/\\/g, "/");
	const parts = norm.split("/");
	const file = parts[parts.length - 1] || "";

	if (file.endsWith(".d.ts")) return true;
	if (/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(file)) return true;

	if (domain === "clinicTime" && norm === "packages/shared/src/time/clinicTime.ts") {
		return true;
	}

	for (let i = 0; i < parts.length - 1; i++) {
		const seg = parts[i];
		if (SKIP_DIR_NAMES.has(seg)) return true;
		if (domain === "clinicTime" && /^demo/i.test(seg)) return true;
		if (domain === "fakeRequisites" && /demo/i.test(seg)) return true;
	}
	if (domain === "clinicTime" && /^demo/i.test(file)) return true;
	if (domain === "fakeRequisites" && (/^demo/i.test(file) || /^test.*fixture/i.test(file))) return true;
	return false;
}

/* ==================== DOMAIN 1: CLINIC TIME ==================== */

const UTC_ANCHOR_DECLARATION_RE =
	/\bDate\.UTC\s*\(|T(?:00:00:00(?:\.000)?|12:00:00(?:\.000)?)Z|\.setUTC(?:Date|Month|FullYear|Hours)\s*\(/;

function isSafeUtcDateAnchor(rawLines, codeNoComments, matchIndex, lineNum) {
	const before220 = codeNoComments.slice(Math.max(0, matchIndex - 220), matchIndex);
	if (/new\s+Date\s*\(\s*Date\.UTC\s*\([^)]*\)\s*[^)]*\)\s*$/.test(before220)) return true;
	if (/new\s+Date\s*\([^)]*T(?:00:00:00(?:\.000)?|12:00:00(?:\.000)?)Z[^)]*\)\s*$/.test(before220)) return true;
	if (/new\s+Date\s*\(\s*\)\s*$/.test(before220)) return false;

	const recvMatch = /([A-Za-z_$][\w$]*)\s*$/.exec(before220);
	if (recvMatch) {
		const ident = recvMatch[1];
		const lookbackStart = Math.max(0, lineNum - 18);
		const prevBlock = rawLines.slice(lookbackStart, lineNum).join("\n");
		const initRe = new RegExp(
			`(?:\\b(?:const|let|var)\\s+${ident}\\b[^;\\n]*=|\\b${ident}\\s*\\.(?:setUTCDate|setUTCMonth|setUTCFullYear|setUTCHours)\\s*\\()`,
		);
		if (initRe.test(prevBlock) && UTC_ANCHOR_DECLARATION_RE.test(prevBlock)) {
			const plainNowRe = new RegExp(`\\b(?:const|let|var)\\s+${ident}\\s*=\\s*new\\s+Date\\s*\\(\\s*\\)`);
			if (!plainNowRe.test(prevBlock)) return true;
		}
	}
	return false;
}

const UTC_SLICE_RE =
	/\.\s*(?:toISOString|toJSON)\s*\(\s*\)\s*\.\s*(?:(?:slice|substring|substr)\s*\(\s*0\s*,\s*(?:7|10)\s*\)|split\s*\(\s*["'`]T["'`]\s*(?:,\s*\d+\s*)?\)\s*(?:\[\s*0\s*\]|\.\s*(?:shift\s*\(\s*\)|at\s*\(\s*0\s*\))))/g;
const INDIRECT_ISO_DECL_RE =
	/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;\n]*\.\s*(?:toISOString|toJSON)\s*\(\s*\)/g;
const DIRECT_LOCAL_HOURS_DAY_RE =
	/\bnew\s+Date\s*\(\s*\)\s*\.\s*(?:getHours|getDay|setHours)\s*\(/g;
const DIRECT_LOCAL_GET_DAY_WITH_ARG_RE =
	/\bnew\s+Date\s*\(([^)\n]{1,120})\)\s*\.\s*getDay\s*\(/g;
const TO_LOCALE_DATE_TIME_RE = /\.toLocale(?:Date|Time)String\s*\(([^)]{0,220})\)/g;
const INTL_DATE_TIME_FORMAT_RE = /\bnew\s+Intl\.DateTimeFormat\s*\(([^)]{0,260})\)/g;
const DIRECT_LOCAL_DATE_PARTS_RE =
	/\bnew\s+Date\s*\(\s*\)\s*\.\s*(?:getFullYear|getMonth|getDate)\s*\(\s*\)/g;
const LOCAL_NOW_DECL_RE =
	/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*Date\s*)?=\s*new\s+Date\s*\(\s*\)/g;
const HARDCODED_YEAR_ARRAY_RE =
	/\[\s*(?:["']?202[0-9]["']?\s*,\s*){2,}["']?202[0-9]["']?\s*,?\s*\]/g;
const YEAR_VALUE_TOKEN = `(?:["']202[4-9]["']|202[4-9](?![0-9.-]))`;
const HARDCODED_YEAR_DEFAULT_RE = new RegExp(
	`(?:\\b(?:taxYear|reportYear|fiscalYear|currentYear|selectedYear|activeYear|billingYear|calendarYear)\\s*(?::\\s*(?:number|string)\\s*)?(?<![=!<>])=(?!=)\\s*${YEAR_VALUE_TOKEN}|\\buseState\\s*(?:<[^>]+>)?\\s*\\(\\s*(?:\\(\\s*\\)\\s*=>\\s*)?${YEAR_VALUE_TOKEN}\\s*\\)|(?:\\|\\||\\?\\?)\\s*${YEAR_VALUE_TOKEN})`,
	"g",
);

/* ==================== DOMAIN 2: FAKE REQUISITES ==================== */

/**
 * Признаёт демо-защиту СТРОГО по реальному `isDemoShowcaseMode()` (никаких `// demo` или `const isDemo = false`!).
 * Для однострочного тернарника `isDemoShowcaseMode() ? A : B` защищает ТОЛЬКО ветку A (до `:`), но НЕ прод-ветку B!
 */
function isGuardedByDemoMode(rawLines, lineStarts, lineNum, matchIndex) {
	const current = rawLines[lineNum - 1] ?? "";
	const lineStart = lineStarts[lineNum - 1] ?? 0;
	const col = Math.max(0, matchIndex - lineStart);

	const inlineDemoMatch = /\bisDemoShowcaseMode\s*\(\s*\)/.exec(current);
	if (inlineDemoMatch) {
		const afterDemo = current.slice(inlineDemoMatch.index + inlineDemoMatch[0].length);
		const qPos = afterDemo.indexOf("?");
		if (qPos >= 0) {
			const qAbs = inlineDemoMatch.index + inlineDemoMatch[0].length + qPos;
			const colonPos = current.indexOf(":", qAbs + 1);
			// Protected ONLY if match sits strictly inside the true branch (between `?` and `:`)
			if (col > qAbs && (colonPos < 0 || col < colonPos)) {
				return true;
			}
			// If match is in the false/prod branch after `:`, it is NOT protected!
			if (colonPos >= 0 && col > colonPos) {
				return false;
			}
		} else if (/\bif\s*\(\s*isDemoShowcaseMode\s*\(\s*\)\s*\)/.test(current) && col > inlineDemoMatch.index) {
			return true;
		}
	}

	const start = Math.max(0, lineNum - 19);
	let braceDepth = 0;
	let parenDepth = 0;
	for (let i = lineNum - 2; i >= start; i--) {
		const line = rawLines[i] ?? "";
		for (let k = line.length - 1; k >= 0; k--) {
			const ch = line[k];
			if (ch === "}") braceDepth++;
			else if (ch === "{") braceDepth--;
			else if (ch === ")") parenDepth++;
			else if (ch === "(") parenDepth--;
		}
		if (braceDepth < 0 && /\bif\s*\(\s*isDemoShowcaseMode\s*\(\s*\)\s*\)/.test(line)) {
			// Ensure we are NOT in an `} else {` block
			const between = rawLines.slice(i, lineNum).join("\n");
			if (!/\}\s*else\b/.test(between)) {
				return true;
			}
		}
		if (braceDepth <= 0 && parenDepth <= 0 && /\bisDemoShowcaseMode\s*\(\s*\)\s*\?/.test(line)) {
			const between = rawLines.slice(i, lineNum).join("\n");
			const qIdx = between.indexOf("?");
			if (qIdx >= 0) {
				const tail = between.slice(qIdx + 1);
				// Only treat as an open multiline true-branch if neither `:` nor `;` closed it before the current line
				if (!/[:;]/.test(tail)) {
					return true;
				}
			}
		}
	}
	return false;
}

function isPlaceholderContext(rawLines, lineStarts, lineNum, matchIndex) {
	const line = rawLines[lineNum - 1] ?? "";
	const lineStart = lineStarts[lineNum - 1] ?? 0;
	const col = Math.max(0, matchIndex - lineStart);
	// Check whether the match actually sits inside a `placeholder=...` attribute span on this line
	// (so `<input placeholder="ИНН" defaultValue="7701234567" />` is NOT bypassed!).
	const attrRe = /\bplaceholder\s*(?:=|:)\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`|\{([^}]*)\})/g;
	for (let am = attrRe.exec(line); am !== null; am = attrRe.exec(line)) {
		const attrStart = am.index;
		const attrEnd = am.index + am[0].length;
		if (col >= attrStart && col < attrEnd) {
			return true;
		}
	}
	const prev = rawLines.slice(Math.max(0, lineNum - 6), lineNum).join("\n");
	if (/\b(?:const|function)\s+\w*[Pp]laceholder\w*\b/.test(prev)) return true;
	if (/\bplaceholder\s*=\s*\{[^}]*$/.test(rawLines[lineNum - 2] ?? "")) return true;
	return false;
}

/**
 * Склеивает соседние строковые литералы, разбитые через `+` (в одну или несколько строк),
 * чтобы блокировать обфускацию `"77012" + "34567"` / `"ул. " + "Тверская"` / `"00000000-..." + "..."`.
 * Возвращает ТОЛЬКО склеенные цепочки из >=2 частей с координатами начала и конца в `codeNoComments`.
 */
function extractConcatenatedStringSpans(codeNoComments) {
	const spans = [];
	const pieceRe = /(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\$])*`)(?:\s*\+\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\$])*`))+/g;
	const singleRe = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|`((?:\\.|[^`\\$])*)`/g;
	for (let m = pieceRe.exec(codeNoComments); m !== null; m = pieceRe.exec(codeNoComments)) {
		let value = "";
		singleRe.lastIndex = 0;
		for (let pm = singleRe.exec(m[0]); pm !== null; pm = singleRe.exec(m[0])) {
			value += pm[1] ?? pm[2] ?? pm[3] ?? "";
		}
		spans.push({ start: m.index, end: m.index + m[0].length, value });
	}
	return spans;
}

function isAntiFakeValidatorBlocklist(rawLines, lineNum) {
	const prev = rawLines.slice(Math.max(0, lineNum - 12), lineNum).join("\n");
	return /\b(?:FAKE|PLACEHOLDER|BLOCKED|BANNED|INVALID|FORBIDDEN|DEMO)_(?:INN|INNS|KPP|OGRN|SNILS|REQUISITES|ADDRESSES|PHONES)\b/.test(
		prev,
	);
}

function isSentinelEqualityComparison(codeNoComments, spanStart, spanLength) {
	const before = codeNoComments.slice(Math.max(0, spanStart - 16), spanStart);
	const after = codeNoComments.slice(spanStart + spanLength, spanStart + spanLength + 16);
	return /(?:===|!==|==|!=)\s*$/.test(before) || /^\s*(?:===|!==|==|!=)/.test(after);
}

const FAKE_REQUISITE_IN_STRING_RE =
	/(?:(?<![0-9])(?:7701234567|7701234560|7701987654|770101001|7704123456|7728412345|1157746123456)(?![0-9])|123-456-789\s+0[01]|ЛО-77-01-019842|\b7A4K-9M2N\b|(?<![А-Яа-яЁё0-9])К-4821(?![0-9])|(?<![0-9.-])0{10,11}(?![0-9.-]))/g;
const PDF_XREF_FREE_ENTRY_RE = /0000000000\s+65535\s+f/;
const VALIDATION_EXAMPLE_HINT_RE = /\(например,\s*(?:770101001|7701234567|7701234560)\)/i;

const FAKE_ADDRESS_OR_PHONE_RE =
	/(?:ул\.\s*(?:Тверская|Клиническая|Долгоруковская|Примерная|Большая\s+Полянка)|Большая\s+Полянка|\+7\s*\(495\)\s*789-|\+7\s*\(495\)\s*123-45-67|\+7\s*\(999\)\s*000-00-00|\+7\s*\(999\)\s*111-22-33|8[-\s]?\(?800\)?[-\s]?555[-\s]?35[-\s]?35|Арт-Дент\s+Лаб)/gi;

const FAKE_PHONE_495_ZEROS_RE = /\+7\s*\(495\)\s*000-00-00/g;

const PHANTOM_NIL_UUID_FALLBACK_RE =
	/(?:\|\||\?\?)\s*\(?\s*["'`]00000000-0000-(?:0000|4000)-(?:0000|8000)-00000000000[01]["'`]/g;
const NIL_UUID_VALUE_RE = /^00000000-0000-(?:0000|4000)-(?:0000|8000)-00000000000[01]$/;

const RAW_NAVIGATOR_CLIPBOARD_RE =
	/\bnavigator\s*\??\.\s*(?:clipboard|\[\s*["'`]clipboard["'`]\s*\])\s*\??\.\s*writeText\s*\(|\bnavigator\s*\[\s*["'`]clipboard["'`]\s*\]\s*\??\.\s*writeText\s*\(/g;
const DESTRUCTURED_CLIPBOARD_RE =
	/\{\s*(?:[^}]*\b)?clipboard(?:\s*:\s*([A-Za-z_$][\w$]*))?(?:\s*,|[^}]*)\}\s*=\s*(?:(?:window|globalThis)\s*\??\.\s*)?navigator\b/g;
const RAW_EXEC_COMMAND_COPY_RE = /\bdocument\s*\??\.\s*execCommand\s*\(\s*["'`]copy["'`]\s*\)/g;

// Lossless superset prefilters: skip full lexical pass on files that cannot match any rule (~5-8x speedup on 4GB/HDD hosts).
const CLINIC_TIME_PREFILTER_RE = /toISOString|toJSON|getFullYear|getMonth|getDate|202[0-9]/;
const FAKE_REQ_PREFILTER_RE =
	/7701(?:234567|234560|987654|01001)|7704123456|7728412345|1157746123456|123-456-789|ЛО-77-01-019842|7A4K-9M2N|К-4821|0000000000|Тверская|Клиническая|Долгоруковская|Примерная|Большая\s+Полянка|555[-\s]?35[-\s]?35|Арт-Дент\s+Лаб|\+7\s*\((?:495|999)\)|00000000-0000-|writeText|clipboard|execCommand|["'`]\s*\+\s*["'`]/i;
const ADVISORY_PREFILTER_RE = /getHours|getDay|setHours|toLocaleDateString|toLocaleTimeString|DateTimeFormat/;

export function scanFileForHygiene(relPath, content, domains = { clinicTime: true, fakeRequisites: true, advisory: false }) {
	const normPath = relPath.replace(/\\/g, "/");
	const checkClinicTime =
		Boolean(domains.clinicTime) &&
		!shouldSkipPathForDomain(normPath, "clinicTime") &&
		CLINIC_TIME_PREFILTER_RE.test(content);
	const checkFakeReq =
		Boolean(domains.fakeRequisites) &&
		!shouldSkipPathForDomain(normPath, "fakeRequisites") &&
		FAKE_REQ_PREFILTER_RE.test(content);
	const checkAdvisory =
		Boolean(domains.advisory) &&
		(!shouldSkipPathForDomain(normPath, "clinicTime") || !shouldSkipPathForDomain(normPath, "fakeRequisites")) &&
		ADVISORY_PREFILTER_RE.test(content);
	if (!checkClinicTime && !checkFakeReq && !checkAdvisory) return [];

	const { codeNoComments, codeNoStrings, quotedSpans } = lexSourcePreservingLines(content);
	const lineStarts = buildLineStarts(content);
	const rawLines = content.split(/\r?\n/);

	const findings = [];
	const seenKeys = new Set();
	const pushFinding = (rule, index, detail) => {
		const line = indexToLine(lineStarts, index);
		const key = `${rule}:${line}`;
		if (seenKeys.has(key)) return;
		seenKeys.add(key);
		findings.push({
			domain: RULE_TO_DOMAIN[rule],
			rule,
			file: normPath,
			line,
			snippet: getLineSnippet(rawLines, line),
			detail,
		});
	};

	if (checkClinicTime) {
		// 1. utc_date_slice (slice/substring/substr/split("T")[0] — run on codeNoComments, verify real code via codeNoStrings)
		UTC_SLICE_RE.lastIndex = 0;
		for (let m = UTC_SLICE_RE.exec(codeNoComments); m !== null; m = UTC_SLICE_RE.exec(codeNoComments)) {
			if (codeNoStrings.slice(m.index, m.index + 12).trim().length === 0) continue;
			const line = indexToLine(lineStarts, m.index);
			if (isSafeUtcDateAnchor(rawLines, codeNoComments, m.index, line)) continue;
			pushFinding("utc_date_slice", m.index, m[0].replace(/\s+/g, " "));
		}

		// 1b. indirect_utc_date_slice (`const iso = d.toISOString(); iso.slice(0, 10)`)
		INDIRECT_ISO_DECL_RE.lastIndex = 0;
		for (
			let m = INDIRECT_ISO_DECL_RE.exec(codeNoStrings);
			m !== null;
			m = INDIRECT_ISO_DECL_RE.exec(codeNoStrings)
		) {
			const ident = m[1];
			const tail = codeNoComments.slice(m.index + m[0].length, m.index + m[0].length + 400);
			const re = new RegExp(
				`\\b${ident}\\s*\\.\\s*(?:(?:slice|substring|substr)\\s*\\(\\s*0\\s*,\\s*(?:7|10)\\s*\\)|split\\s*\\(\\s*["'\`]T["'\`]\\s*(?:,\\s*\\d+\\s*)?\\)\\s*(?:\\[\\s*0\\s*\\]|\\.\\s*(?:shift\\s*\\(\\s*\\)|at\\s*\\(\\s*0\\s*\\))))`,
			);
			const hm = re.exec(tail);
			if (hm) {
				const absIdx = m.index + m[0].length + hm.index;
				const line = indexToLine(lineStarts, absIdx);
				const methodOffset = m[0].search(/\.\s*(?:toISOString|toJSON)\s*\(\s*\)/);
				const anchorIdx = methodOffset >= 0 ? m.index + methodOffset : m.index;
				if (!isSafeUtcDateAnchor(rawLines, codeNoComments, anchorIdx, line)) {
					pushFinding("indirect_utc_date_slice", absIdx, hm[0].replace(/\s+/g, " "));
				}
			}
		}

		// 2a. direct new Date().getFullYear() / .getMonth() / .getDate()
		DIRECT_LOCAL_DATE_PARTS_RE.lastIndex = 0;
		for (
			let m = DIRECT_LOCAL_DATE_PARTS_RE.exec(codeNoStrings);
			m !== null;
			m = DIRECT_LOCAL_DATE_PARTS_RE.exec(codeNoStrings)
		) {
			pushFinding("local_date_year_or_parts", m.index, m[0].replace(/\s+/g, " "));
		}

		// 2b. indirect `const now = new Date(); ... now.getFullYear()` within 25 lines
		LOCAL_NOW_DECL_RE.lastIndex = 0;
		for (
			let m = LOCAL_NOW_DECL_RE.exec(codeNoStrings);
			m !== null;
			m = LOCAL_NOW_DECL_RE.exec(codeNoStrings)
		) {
			const ident = m[1];
			const declLine = indexToLine(lineStarts, m.index);
			const windowEndLine = Math.min(lineStarts.length, declLine + 25);
			const windowStartIdx = m.index + m[0].length;
			const windowEndIdx =
				windowEndLine < lineStarts.length ? lineStarts[windowEndLine] : codeNoStrings.length;
			const slice = codeNoStrings.slice(windowStartIdx, windowEndIdx);
			const callRe = new RegExp(`\\b${ident}\\s*\\.\\s*(?:getFullYear|getMonth|getDate)\\s*\\(\\s*\\)`, "g");
			for (let cm = callRe.exec(slice); cm !== null; cm = callRe.exec(slice)) {
				pushFinding("local_date_year_or_parts", windowStartIdx + cm.index, cm[0].replace(/\s+/g, " "));
			}
		}

		// 3a. hardcoded year arrays `[2024, 2025, 2026]`
		HARDCODED_YEAR_ARRAY_RE.lastIndex = 0;
		for (
			let m = HARDCODED_YEAR_ARRAY_RE.exec(codeNoComments);
			m !== null;
			m = HARDCODED_YEAR_ARRAY_RE.exec(codeNoComments)
		) {
			if (codeNoStrings[m.index] !== "[") continue;
			pushFinding("hardcoded_year_array_or_default", m.index, m[0].replace(/\s+/g, " "));
		}

		// 3b. hardcoded year defaults (`taxYear = 2026`, `|| 2026`, `useState(2026)`)
		HARDCODED_YEAR_DEFAULT_RE.lastIndex = 0;
		for (
			let m = HARDCODED_YEAR_DEFAULT_RE.exec(codeNoComments);
			m !== null;
			m = HARDCODED_YEAR_DEFAULT_RE.exec(codeNoComments)
		) {
			if (codeNoStrings.slice(m.index, m.index + 2).trim().length === 0) continue;
			pushFinding("hardcoded_year_array_or_default", m.index, m[0].replace(/\s+/g, " "));
		}
	}

	if (checkFakeReq) {
		const concatSpans = /["'`]\s*\+\s*["'`]/.test(codeNoComments)
			? extractConcatenatedStringSpans(codeNoComments)
			: [];

		// 1. fake_russian_inn_kpp_ogrn_snils
		for (const span of quotedSpans) {
			if (PDF_XREF_FREE_ENTRY_RE.test(span.value)) continue;
			if (VALIDATION_EXAMPLE_HINT_RE.test(span.value)) continue;
			FAKE_REQUISITE_IN_STRING_RE.lastIndex = 0;
			for (
				let m = FAKE_REQUISITE_IN_STRING_RE.exec(span.value);
				m !== null;
				m = FAKE_REQUISITE_IN_STRING_RE.exec(span.value)
			) {
				if (isSentinelEqualityComparison(codeNoComments, span.start, span.value.length)) continue;
				const absIndex = span.start + m.index;
				const line = indexToLine(lineStarts, absIndex);
				if (isGuardedByDemoMode(rawLines, lineStarts, line, absIndex)) continue;
				if (isPlaceholderContext(rawLines, lineStarts, line, absIndex)) continue;
				if (isAntiFakeValidatorBlocklist(rawLines, line)) continue;
				pushFinding("fake_russian_inn_kpp_ogrn_snils", absIndex, m[0]);
			}
		}

		// 1b. Concatenated string obfuscation (`"77012" + "34567"`, `"ул. " + "Тверская"`, `|| "00000000-0000-" + "0000-..."`)
		for (const cs of concatSpans) {
			const line = indexToLine(lineStarts, cs.start);
			if (isGuardedByDemoMode(rawLines, lineStarts, line, cs.start)) continue;
			if (isPlaceholderContext(rawLines, lineStarts, line, cs.start)) continue;
			if (isAntiFakeValidatorBlocklist(rawLines, line)) continue;
			if (!PDF_XREF_FREE_ENTRY_RE.test(cs.value) && !VALIDATION_EXAMPLE_HINT_RE.test(cs.value)) {
				FAKE_REQUISITE_IN_STRING_RE.lastIndex = 0;
				const rm = FAKE_REQUISITE_IN_STRING_RE.exec(cs.value);
				if (rm && !isSentinelEqualityComparison(codeNoComments, cs.start, cs.end - cs.start)) {
					pushFinding("fake_russian_inn_kpp_ogrn_snils", cs.start, `concat:${rm[0]}`);
				}
			}
			FAKE_ADDRESS_OR_PHONE_RE.lastIndex = 0;
			const am = FAKE_ADDRESS_OR_PHONE_RE.exec(cs.value);
			if (am) {
				pushFinding("fake_clinic_address_or_phone", cs.start, `concat:${am[0]}`);
			}
			FAKE_PHONE_495_ZEROS_RE.lastIndex = 0;
			const zm = FAKE_PHONE_495_ZEROS_RE.exec(cs.value);
			if (zm) {
				pushFinding("fake_phone_495_zeros", cs.start, `concat:${zm[0]}`);
			}
			if (NIL_UUID_VALUE_RE.test(cs.value)) {
				const before = codeNoComments.slice(Math.max(0, cs.start - 16), cs.start);
				if (/(?:\|\||\?\?)\s*\(?\s*$/.test(before)) {
					pushFinding("phantom_nil_uuid_fallback", cs.start, `concat:${cs.value}`);
				}
			}
		}

		// 2. fake_clinic_address_or_phone
		FAKE_ADDRESS_OR_PHONE_RE.lastIndex = 0;
		for (
			let m = FAKE_ADDRESS_OR_PHONE_RE.exec(codeNoComments);
			m !== null;
			m = FAKE_ADDRESS_OR_PHONE_RE.exec(codeNoComments)
		) {
			const line = indexToLine(lineStarts, m.index);
			if (isGuardedByDemoMode(rawLines, lineStarts, line, m.index)) continue;
			if (isPlaceholderContext(rawLines, lineStarts, line, m.index)) continue;
			if (isAntiFakeValidatorBlocklist(rawLines, line)) continue;
			pushFinding("fake_clinic_address_or_phone", m.index, m[0]);
		}

		// 2b. fake_phone_495_zeros (`+7 (495) 000-00-00` outside placeholder & isDemoShowcaseMode)
		FAKE_PHONE_495_ZEROS_RE.lastIndex = 0;
		for (
			let m = FAKE_PHONE_495_ZEROS_RE.exec(codeNoComments);
			m !== null;
			m = FAKE_PHONE_495_ZEROS_RE.exec(codeNoComments)
		) {
			const line = indexToLine(lineStarts, m.index);
			if (isGuardedByDemoMode(rawLines, lineStarts, line, m.index)) continue;
			if (isPlaceholderContext(rawLines, lineStarts, line, m.index)) continue;
			if (isAntiFakeValidatorBlocklist(rawLines, line)) continue;
			pushFinding("fake_phone_495_zeros", m.index, m[0]);
		}

		// 3. phantom_nil_uuid_fallback
		PHANTOM_NIL_UUID_FALLBACK_RE.lastIndex = 0;
		for (
			let m = PHANTOM_NIL_UUID_FALLBACK_RE.exec(codeNoComments);
			m !== null;
			m = PHANTOM_NIL_UUID_FALLBACK_RE.exec(codeNoComments)
		) {
			if (codeNoStrings.slice(m.index, m.index + 2).trim().length === 0) continue;
			const line = indexToLine(lineStarts, m.index);
			if (isGuardedByDemoMode(rawLines, lineStarts, line, m.index)) continue;
			pushFinding("phantom_nil_uuid_fallback", m.index, m[0].replace(/\s+/g, " "));
		}

		// 4. raw_navigator_clipboard (outside SSOT CopyableValue.tsx)
		if (!normPath.endsWith("apps/web/src/components/ui/CopyableValue.tsx")) {
			RAW_NAVIGATOR_CLIPBOARD_RE.lastIndex = 0;
			for (
				let m = RAW_NAVIGATOR_CLIPBOARD_RE.exec(codeNoComments);
				m !== null;
				m = RAW_NAVIGATOR_CLIPBOARD_RE.exec(codeNoComments)
			) {
				if (codeNoStrings.slice(m.index, m.index + 9).trim().length === 0) continue;
				pushFinding("raw_navigator_clipboard", m.index, m[0].replace(/\s+/g, " "));
			}

			// 4b. Destructured clipboard bypass: `const { clipboard } = navigator; clipboard.writeText(...)`
			DESTRUCTURED_CLIPBOARD_RE.lastIndex = 0;
			for (
				let m = DESTRUCTURED_CLIPBOARD_RE.exec(codeNoStrings);
				m !== null;
				m = DESTRUCTURED_CLIPBOARD_RE.exec(codeNoStrings)
			) {
				const alias = m[1] || "clipboard";
				const declLine = indexToLine(lineStarts, m.index);
				const windowEndLine = Math.min(lineStarts.length, declLine + 30);
				const windowStartIdx = m.index + m[0].length;
				const windowEndIdx =
					windowEndLine < lineStarts.length ? lineStarts[windowEndLine] : codeNoStrings.length;
				const tail = codeNoStrings.slice(windowStartIdx, windowEndIdx);
				const callRe = new RegExp(`\\b${alias}\\s*\\??\\.\\s*writeText\\s*\\(`, "g");
				for (let cm = callRe.exec(tail); cm !== null; cm = callRe.exec(tail)) {
					pushFinding("raw_navigator_clipboard", windowStartIdx + cm.index, cm[0].replace(/\s+/g, " "));
				}
			}

			// 4c. Direct document.execCommand("copy") outside CopyableValue.tsx
			RAW_EXEC_COMMAND_COPY_RE.lastIndex = 0;
			for (
				let m = RAW_EXEC_COMMAND_COPY_RE.exec(codeNoComments);
				m !== null;
				m = RAW_EXEC_COMMAND_COPY_RE.exec(codeNoComments)
			) {
				if (codeNoStrings.slice(m.index, m.index + 8).trim().length === 0) continue;
				pushFinding("raw_navigator_clipboard", m.index, m[0].replace(/\s+/g, " "));
			}
		}
	}

	if (checkAdvisory) {
		if (!shouldSkipPathForDomain(normPath, "clinicTime")) {
			// A1. local_time_hours_or_day (direct & indirect getHours / getDay / setHours)
			DIRECT_LOCAL_HOURS_DAY_RE.lastIndex = 0;
			for (
				let m = DIRECT_LOCAL_HOURS_DAY_RE.exec(codeNoStrings);
				m !== null;
				m = DIRECT_LOCAL_HOURS_DAY_RE.exec(codeNoStrings)
			) {
				pushFinding("local_time_hours_or_day", m.index, m[0].replace(/\s+/g, " "));
			}
			DIRECT_LOCAL_GET_DAY_WITH_ARG_RE.lastIndex = 0;
			for (
				let m = DIRECT_LOCAL_GET_DAY_WITH_ARG_RE.exec(codeNoComments);
				m !== null;
				m = DIRECT_LOCAL_GET_DAY_WITH_ARG_RE.exec(codeNoComments)
			) {
				if (codeNoStrings.slice(m.index, m.index + 8).trim().length === 0) continue;
				const innerArg = m[1] ?? "";
				if (/(?:Date\.UTC|T(?:00|12):00:00Z|Z["'`]\s*$)/i.test(innerArg)) continue;
				pushFinding("local_time_hours_or_day", m.index, m[0].replace(/\s+/g, " "));
			}
			LOCAL_NOW_DECL_RE.lastIndex = 0;
			for (
				let m = LOCAL_NOW_DECL_RE.exec(codeNoStrings);
				m !== null;
				m = LOCAL_NOW_DECL_RE.exec(codeNoStrings)
			) {
				const ident = m[1];
				const declLine = indexToLine(lineStarts, m.index);
				const windowEndLine = Math.min(lineStarts.length, declLine + 25);
				const windowStartIdx = m.index + m[0].length;
				const windowEndIdx =
					windowEndLine < lineStarts.length ? lineStarts[windowEndLine] : codeNoStrings.length;
				const tail = codeNoStrings.slice(windowStartIdx, windowEndIdx);
				const callRe = new RegExp(`\\b${ident}\\s*\\.\\s*(?:getHours|getDay|setHours)\\s*\\(`, "g");
				for (let cm = callRe.exec(tail); cm !== null; cm = callRe.exec(tail)) {
					pushFinding("local_time_hours_or_day", windowStartIdx + cm.index, cm[0].replace(/\s+/g, " "));
				}
			}

			// A3. locale_date_missing_timezone (toLocaleDateString / toLocaleTimeString / Intl.DateTimeFormat without timeZone)
			TO_LOCALE_DATE_TIME_RE.lastIndex = 0;
			for (
				let m = TO_LOCALE_DATE_TIME_RE.exec(codeNoComments);
				m !== null;
				m = TO_LOCALE_DATE_TIME_RE.exec(codeNoComments)
			) {
				if (codeNoStrings.slice(m.index + 1, m.index + 10).trim().length === 0) continue;
				if (!/timeZone/.test(m[1])) {
					pushFinding("locale_date_missing_timezone", m.index, m[0].replace(/\s+/g, " ").slice(0, 80));
				}
			}
			INTL_DATE_TIME_FORMAT_RE.lastIndex = 0;
			for (
				let m = INTL_DATE_TIME_FORMAT_RE.exec(codeNoComments);
				m !== null;
				m = INTL_DATE_TIME_FORMAT_RE.exec(codeNoComments)
			) {
				if (codeNoStrings.slice(m.index, m.index + 8).trim().length === 0) continue;
				if (!/timeZone/.test(m[1])) {
					pushFinding("locale_date_missing_timezone", m.index, m[0].replace(/\s+/g, " ").slice(0, 80));
				}
			}
		}
	}

	return findings;
}

function collectCandidateFiles(dir, baseRoot, out = []) {
	if (!existsSync(dir)) return out;
	const entries = readdirSync(dir, { withFileTypes: true });
	for (const entry of entries) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (SKIP_DIR_NAMES.has(entry.name)) continue;
			collectCandidateFiles(full, baseRoot, out);
		} else if (entry.isFile()) {
			if (!CODE_EXTENSIONS.has(extname(entry.name))) continue;
			if (entry.name.endsWith(".d.ts") || /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(entry.name)) continue;
			const rel = relative(baseRoot, full).replace(/\\/g, "/");
			out.push({ full, rel });
		}
	}
	return out;
}

export function scanSystemicHygieneTree(
	repoRoot = DEFAULT_REPO_ROOT,
	domains = { clinicTime: true, fakeRequisites: true },
) {
	const files = [];
	for (const sub of SCAN_ROOTS) {
		collectCandidateFiles(join(repoRoot, sub), repoRoot, files);
	}
	files.sort((a, b) => a.rel.localeCompare(b.rel));

	const createDomainBucket = (rules) => ({
		scannedFiles: 0,
		totals: Object.fromEntries(rules.map((r) => [r, 0])),
		byFile: {},
		findings: [],
	});

	const result = {
		totalFilesWalked: files.length,
		clinicTime: createDomainBucket(CLINIC_TIME_RULES),
		fakeRequisites: createDomainBucket(FAKE_REQUISITES_RULES),
		advisory: createDomainBucket(ADVISORY_RULES),
	};

	for (const { full, rel } of files) {
		const wantCT = Boolean(domains.clinicTime) && !shouldSkipPathForDomain(rel, "clinicTime");
		const wantFR = Boolean(domains.fakeRequisites) && !shouldSkipPathForDomain(rel, "fakeRequisites");
		const wantAdv = Boolean(domains.advisory) && (wantCT || wantFR || !shouldSkipPathForDomain(rel, "clinicTime"));
		if (!wantCT && !wantFR && !wantAdv) continue;

		if (wantCT) result.clinicTime.scannedFiles++;
		if (wantFR) result.fakeRequisites.scannedFiles++;
		if (wantAdv) result.advisory.scannedFiles++;

		const content = readFileSync(full, "utf8");
		const hits = scanFileForHygiene(rel, content, {
			clinicTime: wantCT,
			fakeRequisites: wantFR,
			advisory: wantAdv,
		});
		for (const f of hits) {
			const bucket = result[f.domain];
			bucket.findings.push(f);
			bucket.totals[f.rule] = (bucket.totals[f.rule] || 0) + 1;
			if (!bucket.byFile[rel]) bucket.byFile[rel] = {};
			bucket.byFile[rel][f.rule] = (bucket.byFile[rel][f.rule] || 0) + 1;
		}
	}

	return result;
}

export function computeTopFolders(findings, limit = 10) {
	const map = new Map();
	for (const f of findings) {
		const parts = f.file.split("/");
		const folder =
			parts.length >= 5
				? parts.slice(0, 5).join("/")
				: parts.slice(0, Math.max(1, parts.length - 1)).join("/");
		const cur = map.get(folder) || { folder, total: 0, byRule: {} };
		cur.total += 1;
		cur.byRule[f.rule] = (cur.byRule[f.rule] || 0) + 1;
		map.set(folder, cur);
	}
	return [...map.values()]
		.sort((a, b) => b.total - a.total || a.folder.localeCompare(b.folder))
		.slice(0, limit);
}

export function evaluateDomainRatchet(domainScan, domainBaseline, rules, options = {}) {
	const isStrict = Boolean(options.isStrict);
	const noTighten = Boolean(options.noTighten);
	const baseTotals = domainBaseline?.totals || {};
	const baseFiles = domainBaseline?.files || {};

	const totalRegressions = [];
	const fileRegressions = [];
	const tightenedTotals = [];
	const tightenedFiles = [];

	const nextTotals = Object.fromEntries(rules.map((r) => [r, baseTotals[r] ?? 0]));
	const nextFiles = {};
	for (const [file, ruleCounts] of Object.entries(baseFiles)) {
		nextFiles[file] = { ...ruleCounts };
	}

	for (const rule of rules) {
		const actual = domainScan.totals[rule] || 0;
		const limit = isStrict ? 0 : (baseTotals[rule] ?? 0);
		if (actual > limit) {
			totalRegressions.push({ rule, actual, limit });
		} else if (!isStrict && actual < limit && !noTighten) {
			nextTotals[rule] = actual;
			tightenedTotals.push({ rule, prev: limit, actual });
		}
	}

	const allFiles = new Set([...Object.keys(baseFiles), ...Object.keys(domainScan.byFile)]);
	for (const file of [...allFiles].sort()) {
		const actualMap = domainScan.byFile[file] || {};
		const limitMap = baseFiles[file] || {};
		for (const rule of rules) {
			const actual = actualMap[rule] || 0;
			const limit = isStrict ? 0 : (limitMap[rule] ?? 0);
			if (actual > limit) {
				fileRegressions.push({ file, rule, actual, limit });
			} else if (!isStrict && actual < limit && !noTighten) {
				if (!nextFiles[file]) nextFiles[file] = {};
				if (actual === 0) {
					delete nextFiles[file][rule];
				} else {
					nextFiles[file][rule] = actual;
				}
				tightenedFiles.push({ file, rule, prev: limit, actual });
			}
		}
		if (nextFiles[file] && Object.keys(nextFiles[file]).length === 0) {
			delete nextFiles[file];
		}
	}

	const sortedNextFiles = {};
	for (const key of Object.keys(nextFiles).sort()) {
		sortedNextFiles[key] = nextFiles[key];
	}

	return {
		ok: totalRegressions.length === 0 && fileRegressions.length === 0,
		totalRegressions,
		fileRegressions,
		tightenedTotals,
		tightenedFiles,
		nextDomainBaseline: {
			totals: nextTotals,
			files: sortedNextFiles,
		},
	};
}

/**
 * Встроенная самопроверка на синтетических примерах (запускается при каждом CLI-прогоне).
 * Гарантирует отсутствие «слепоты» детектора и отсутствие ложных срабатываний на безопасных конструкциях.
 */
export function runSystemicHygieneSelfTest() {
	const mustCatch = [
		{
			name: "direct UTC slice",
			file: "apps/web/src/components/x/DateBad.ts",
			code: `const d = new Date().toISOString().slice(0, 10);`,
			rule: "utc_date_slice",
		},
		{
			name: "multiline UTC substring",
			file: "apps/api/src/routes/x/dateBad.ts",
			code: `const d = createdAt\n  .toISOString()\n  .substring(0, 10);`,
			rule: "utc_date_slice",
		},
		{
			name: "direct local getFullYear",
			file: "apps/api/src/routes/x/yearBad.ts",
			code: `const y = new Date().getFullYear();`,
			rule: "local_date_year_or_parts",
		},
		{
			name: "indirect local now.getMonth bypass",
			file: "apps/web/src/components/x/NowBad.ts",
			code: `const now = new Date();\nconst m = now.getMonth() + 1;`,
			rule: "local_date_year_or_parts",
		},
		{
			name: "hardcoded year array",
			file: "apps/web/src/components/x/YearsBad.ts",
			code: `const years = [2024, 2025, 2026];`,
			rule: "hardcoded_year_array_or_default",
		},
		{
			name: "hardcoded taxYear default and useState",
			file: "apps/web/src/components/x/StateBad.tsx",
			code: `function F(taxYear = 2026) { return useState<number>(2026); }`,
			rule: "hardcoded_year_array_or_default",
		},
		{
			name: "hardcoded fallback || 2026",
			file: "apps/web/src/components/x/FallbackBad.ts",
			code: `const y = parts[0] || 2026;`,
			rule: "hardcoded_year_array_or_default",
		},
		{
			name: "fake INN in double quotes",
			file: "apps/web/src/components/settings/FakeInn.tsx",
			code: `const inn = "7701234567";`,
			rule: "fake_russian_inn_kpp_ogrn_snils",
		},
		{
			name: "fake SNILS in template literal",
			file: "apps/api/src/documents/fakeSnils.ts",
			code: "const snils = `123-456-789 01`;",
			rule: "fake_russian_inn_kpp_ogrn_snils",
		},
		{
			name: "fake zero INN string",
			file: "apps/api/src/documents/fakeZero.ts",
			code: `const inn = org?.inn || '0000000000';`,
			rule: "fake_russian_inn_kpp_ogrn_snils",
		},
		{
			name: "fake Tverskaya address",
			file: "apps/web/src/components/print/Header.tsx",
			code: `const addr = "г. Москва, ул. Тверская, д. 12";`,
			rule: "fake_clinic_address_or_phone",
		},
		{
			name: "fake phone default",
			file: "apps/web/src/components/print/Phone.tsx",
			code: `const phone = '+7 (495) 789-45-60';`,
			rule: "fake_clinic_address_or_phone",
		},
		{
			name: "multiline phantom nil UUID fallback",
			file: "apps/api/src/routes/example.ts",
			code: `const uid = identity.userId\n  ?? "00000000-0000-0000-0000-000000000000";`,
			rule: "phantom_nil_uuid_fallback",
		},
		{
			name: "UTC split('T')[0] bypass",
			file: "apps/api/src/routes/x/splitBad.ts",
			code: `const d = new Date().toISOString().split("T")[0];`,
			rule: "utc_date_slice",
		},
		{
			name: "UTC substr(0, 10) bypass",
			file: "apps/api/src/routes/x/substrBad.ts",
			code: `const d = new Date().toISOString().substr(0, 10);`,
			rule: "utc_date_slice",
		},
		{
			name: "UTC monthly slice(0, 7) bypass",
			file: "apps/api/src/routes/x/monthBad.ts",
			code: `const ym = new Date().toISOString().slice(0, 7);`,
			rule: "utc_date_slice",
		},
		{
			name: "UTC monthly substring(0, 7) bypass",
			file: "apps/web/src/components/x/monthSubBad.ts",
			code: `const ym = now.toISOString().substring(0, 7);`,
			rule: "utc_date_slice",
		},
		{
			name: "fake isDemo=false bypass rejected",
			file: "apps/web/src/components/x/FakeDemoBypass.tsx",
			code: `const isDemo = false;\nconst inn = isDemo ? "7701234567" : "7704123456";`,
			rule: "fake_russian_inn_kpp_ogrn_snils",
		},
		{
			name: "window.navigator.clipboard?.writeText bypass",
			file: "apps/web/src/components/other/WinCopyBtn.tsx",
			code: `await window.navigator.clipboard?.writeText(value);`,
			rule: "raw_navigator_clipboard",
		},
		{
			name: "multiline raw navigator.clipboard.writeText outside SSOT",
			file: "apps/web/src/components/other/CopyBtn.tsx",
			code: `await navigator?.clipboard\n  ?.writeText(value);`,
			rule: "raw_navigator_clipboard",
		},
		{
			name: "toJSON().slice(0, 10) bypass",
			file: "apps/web/src/components/x/ToJsonBad.ts",
			code: `const d = new Date().toJSON().slice(0, 10);`,
			rule: "utc_date_slice",
		},
		{
			name: "toISOString().split('T').shift() bypass",
			file: "apps/api/src/routes/x/shiftBad.ts",
			code: `const d = new Date().toISOString().split("T").shift();`,
			rule: "utc_date_slice",
		},
		{
			name: "destructured clipboard bypass",
			file: "apps/web/src/components/other/DestrCopy.tsx",
			code: `const { clipboard } = navigator;\nawait clipboard.writeText(value);`,
			rule: "raw_navigator_clipboard",
		},
		{
			name: "aliased destructured clipboard bypass",
			file: "apps/web/src/components/other/AliasCopy.tsx",
			code: `const { clipboard: clip } = window.navigator;\nawait clip.writeText(value);`,
			rule: "raw_navigator_clipboard",
		},
		{
			name: "bracket navigator['clipboard'].writeText bypass",
			file: "apps/web/src/components/other/BracketCopy.tsx",
			code: `await navigator["clipboard"].writeText(value);`,
			rule: "raw_navigator_clipboard",
		},
		{
			name: "document.execCommand('copy') outside SSOT",
			file: "apps/web/src/components/other/ExecCopy.tsx",
			code: `document.execCommand("copy");`,
			rule: "raw_navigator_clipboard",
		},
		{
			name: "fake 8-800-555-35-35 phone",
			file: "apps/web/src/components/other/Fake8800.tsx",
			code: `const phone = "8 (800) 555-35-35";`,
			rule: "fake_clinic_address_or_phone",
		},
		{
			name: "fake ул. Примерная address",
			file: "apps/web/src/components/other/FakeAddr.tsx",
			code: `const addr = "г. Москва, ул. Примерная, д. 1";`,
			rule: "fake_clinic_address_or_phone",
		},
		{
			name: "indirect UTC slice via variable (enforced)",
			file: "apps/web/src/components/x/IndirectIso.ts",
			code: `const iso = createdAt.toISOString();\nconst day = iso.slice(0, 10);`,
			rule: "indirect_utc_date_slice",
		},
		{
			name: "local getHours / getDay (advisory)",
			file: "apps/api/src/routes/x/hoursBad.ts",
			code: `const h = new Date().getHours();\nconst now = new Date();\nconst d = now.getDay();`,
			rule: "local_time_hours_or_day",
			advisory: true,
		},
		{
			name: "local new Date(isoYmd).getDay() without UTC anchor (advisory)",
			file: "apps/web/src/components/x/YmdDayBad.ts",
			code: `const dow = new Date(isoYmd).getDay();`,
			rule: "local_time_hours_or_day",
			advisory: true,
		},
		{
			name: "toLocaleDateString without timeZone (advisory)",
			file: "apps/web/src/components/x/LocaleBad.tsx",
			code: `const s = dt.toLocaleDateString("ru-RU");`,
			rule: "locale_date_missing_timezone",
			advisory: true,
		},
		{
			name: "fake +7 (495) 000-00-00 outside placeholder (enforced)",
			file: "apps/web/src/components/x/Phone495Zero.tsx",
			code: `const phone = params.clinicPhone || "+7 (495) 000-00-00";`,
			rule: "fake_phone_495_zeros",
		},
		{
			name: "UTC split('T').at(0) bypass",
			file: "apps/api/src/routes/x/splitAtBad.ts",
			code: `const d = new Date().toISOString().split("T").at(0);`,
			rule: "utc_date_slice",
		},
		{
			name: "UTC split('T', 1)[0] bypass",
			file: "apps/api/src/routes/x/splitLimitBad.ts",
			code: `const d = createdAt.toISOString().split("T", 1)[0];`,
			rule: "utc_date_slice",
		},
		{
			name: "useState lazy initializer hardcoded year",
			file: "apps/web/src/components/x/LazyYearBad.tsx",
			code: `const [yr] = useState<number>(() => 2026);`,
			rule: "hardcoded_year_array_or_default",
		},
		{
			name: "string concat obfuscated INN",
			file: "apps/web/src/components/x/ConcatInn.tsx",
			code: `const inn = "77012" + "34567";`,
			rule: "fake_russian_inn_kpp_ogrn_snils",
		},
		{
			name: "string concat obfuscated address",
			file: "apps/web/src/components/x/ConcatAddr.tsx",
			code: `const addr = "ул. " + "Тверская, д. 1";`,
			rule: "fake_clinic_address_or_phone",
		},
		{
			name: "string concat obfuscated NIL UUID fallback",
			file: "apps/api/src/routes/x/concatNil.ts",
			code: `const uid = req.userId ?? ("00000000-0000-" + "0000-0000-000000000000");`,
			rule: "phantom_nil_uuid_fallback",
		},
		{
			name: "same-line placeholder must NOT exempt defaultValue fake INN",
			file: "apps/web/src/components/x/PlaceholderLeak.tsx",
			code: `<input placeholder="ИНН" defaultValue="7701234567" />`,
			rule: "fake_russian_inn_kpp_ogrn_snils",
		},
	];

	for (const sample of mustCatch) {
		const hits = scanFileForHygiene(sample.file, sample.code, {
			clinicTime: true,
			fakeRequisites: true,
			advisory: Boolean(sample.advisory),
		});
		if (!hits.some((h) => h.rule === sample.rule)) {
			throw new Error(
				`[check-systemic-hygiene SELF-TEST FAILED] Не пойман дефект "${sample.name}" (ожидалось ${sample.rule}).`,
			);
		}
	}

	const mustPass = [
		{
			name: "comments ignored across all rules",
			file: "apps/web/src/components/other/Comments.tsx",
			code: `// new Date().toISOString().slice(0, 10) "7701234567" "ул. Тверская"\n/* new Date().getFullYear() [2024, 2025, 2026] || "00000000-0000-0000-0000-000000000000" navigator.clipboard.writeText(x) */`,
		},
		{
			name: "Date.UTC calendar day anchor",
			file: "apps/api/src/migration/parsers/excel.ts",
			code: `const date = new Date(Date.UTC(1899, 11, 30) + wholeDays * 86_400_000);\nreturn date.toISOString().slice(0, 10);`,
		},
		{
			name: "canonical clinicTime + statutory year threshold + CalVer version",
			file: "apps/api/src/services/clean.ts",
			code: `const today = getClinicTodayYmd(clinicTimezone);\nif (taxYear >= 2024) return 150_000;\nconst ver = process.env.VER || "2026.12.0";`,
		},
		{
			name: "JSX placeholders (plain & ternary) + validation example hint",
			file: "apps/web/src/components/other/Form.tsx",
			code: `<input placeholder="+7 (999) 000-00-00" />\n<input placeholder={isIp ? "Нет" : "770101001"} />\nconst err = "КПП должен состоять из 9 символов (например, 770101001)";`,
		},
		{
			name: "guarded by isDemoShowcaseMode() inline & block",
			file: "apps/web/src/components/other/DemoAware.tsx",
			code: `const inn = isDemoShowcaseMode() ? "7701234567" : "";\nif (isDemoShowcaseMode()) {\n  const phone = "+7 (495) 123-45-67";\n}`,
		},
		{
			name: "sentinel NIL_UUID & zero-INN equality comparison",
			file: "apps/api/src/routes/sentinel.ts",
			code: `if (id === "00000000-0000-0000-0000-000000000000") return null;\nif (!inn || inn === "0000000000") throw new Error("Missing INN");`,
		},
		{
			name: "PDF ISO 32000 xref free-list entry & float zeros",
			file: "apps/api/src/services/pdf.ts",
			code: `const xref = "0000000000 65535 f ";\nconst eps = "0.00000000001";`,
		},
		{
			name: "SSOT CopyableValue.tsx allowed to call navigator.clipboard.writeText and execCommand",
			file: "apps/web/src/components/ui/CopyableValue.tsx",
			code: `await navigator.clipboard.writeText(text);\ndocument.execCommand("copy");`,
		},
		{
			name: "toLocaleDateString and Intl.DateTimeFormat with explicit timeZone (advisory)",
			file: "apps/web/src/components/other/SafeLocale.tsx",
			code: `const s = dt.toLocaleDateString("ru-RU", { timeZone: clinicTimezone });\nconst f = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow" });`,
			advisory: true,
		},
		{
			name: "placeholder +7 (495) 000-00-00 and 8-800-555-35-35 ignored",
			file: "apps/web/src/components/other/SafePhones.tsx",
			code: `<input placeholder="+7 (495) 000-00-00" />\n<input placeholder="8-800-555-35-35" />`,
		},
		{
			name: "Date.UTC anchored indirect iso.slice ignored",
			file: "apps/web/src/components/other/SafeIndirectUtc.ts",
			code: `const d = new Date(Date.UTC(2026, 0, 1));\nconst iso = d.toISOString();\nconst day = iso.slice(0, 10);`,
		},
	];

	for (const sample of mustPass) {
		const hits = scanFileForHygiene(sample.file, sample.code, {
			clinicTime: true,
			fakeRequisites: true,
			advisory: Boolean(sample.advisory),
		});
		if (hits.length > 0) {
			throw new Error(
				`[check-systemic-hygiene SELF-TEST FAILED] Ложное срабатывание на "${sample.name}": ${JSON.stringify(hits)}`,
			);
		}
	}
}

function printFailureManifesto(domainLabel, evaluation, domainScan, listCmdHint) {
	const sep = "=".repeat(84);
	console.error(`\n${sep}`);
	console.error(`🚨 СТОП! СИСТЕМНЫЙ ГЕЙТ «${domainLabel}» ПРОБИТ (W74 / H-75)!`);
	console.error(sep);

	const regRuleSet = new Set([
		...evaluation.totalRegressions.map((r) => r.rule),
		...evaluation.fileRegressions.map((r) => r.rule),
	]);
	const regFileRulePairs = new Set(evaluation.fileRegressions.map((r) => `${r.file}::${r.rule}`));

	if (evaluation.totalRegressions.length > 0) {
		console.error("\n📈 РОСТ ОБЩЕГО ДОЛГА ПО ПРАВИЛАМ:");
		for (const r of evaluation.totalRegressions) {
			console.error(`   • ${r.rule}: стало ${r.actual} > потолок ${r.limit}`);
		}
	}

	if (evaluation.fileRegressions.length > 0) {
		console.error("\n📁 РОСТ НАРУШЕНИЙ В КОНКРЕТНЫХ ФАЙЛАХ (НОВЫЙ ДОЛГ ЗАПРЕЩЁН!):");
		for (const r of evaluation.fileRegressions.slice(0, 40)) {
			console.error(`   • ${r.file} [${r.rule}]: стало ${r.actual} > потолок ${r.limit}`);
		}
	}

	console.error("\n📍 ТОЧНЫЕ КООРДИНАТЫ НАРУШЕНИЙ [ФАЙЛ:СТРОКА]:");
	const relevantFindings = domainScan.findings.filter(
		(f) => regFileRulePairs.has(`${f.file}::${f.rule}`) || (regFileRulePairs.size === 0 && regRuleSet.has(f.rule)),
	);
	for (const f of relevantFindings.slice(0, 50)) {
		console.error(`   ✗ ${f.file}:${f.line} [${f.rule}]`);
		console.error(`     Код: ${f.snippet}`);
	}
	if (relevantFindings.length > 50) {
		console.error(`   ... и ещё ${relevantFindings.length - 50} строк (смотри: ${listCmdHint})`);
	}

	console.error("\n🩺 ПОЧЕМУ ЭТО ОПАСНО В РЕАЛЬНОЙ КЛИНИКЕ И КАКОЙ SSOT ИСПОЛЬЗОВАТЬ:");
	for (const rule of regRuleSet) {
		const diag = HYGIENE_DIAGNOSTICS[rule];
		if (!diag) continue;
		console.error(`\n   [${rule}] ${diag.title}`);
		console.error(`   ⚠️  Опасность в клинике: ${diag.clinicalDanger}`);
		console.error(`   ✅ Канонический SSOT:   ${diag.ssotFix}`);
		console.error(`   ⛔ Запрет обхода:       ${diag.antiBypass}`);
	}

	console.error("\n🛠️  КАК ПОЧИНИТЬ:");
	console.error("   1. Открой каждый указанный файл целиком и переведи проблемную строку на канонический SSOT.");
	console.error("   2. ЗАПРЕЩЕНО поднимать цифры в scripts/config/systemic-hygiene-baseline.json — храповик работает строго вниз.");
	console.error(`   3. Перепроверь: ${listCmdHint.replace(" -- --list", " -- --no-tighten")}`);
	console.error(`${sep}\n`);
}

function getArgValue(args, flag) {
	const idx = args.indexOf(flag);
	if (idx < 0 || idx + 1 >= args.length) return null;
	const val = args[idx + 1];
	return val.startsWith("--") ? null : val;
}

function main() {
	runSystemicHygieneSelfTest();

	const args = process.argv.slice(2);
	const repoRoot = resolve(getArgValue(args, "--root") || DEFAULT_REPO_ROOT);
	const baselinePath = resolve(getArgValue(args, "--baseline") || DEFAULT_BASELINE_PATH);
	const wantClinicTime = args.includes("--clinic-time");
	const wantFakeReq = args.includes("--fake-requisites");
	const wantDeep = args.includes("--deep");
	const wantAll = args.includes("--all") || (!wantClinicTime && !wantFakeReq && !wantDeep);
	const listRule = getArgValue(args, "--list");
	const wantAdvisory =
		wantDeep ||
		wantAll ||
		(listRule ? ADVISORY_RULES.includes(listRule) : false);
	const domains = {
		clinicTime: wantAll || wantClinicTime,
		fakeRequisites: wantAll || wantFakeReq,
		advisory: wantAdvisory,
	};

	const updateBaseline = args.includes("--update-baseline");
	const noTighten = args.includes("--no-tighten");
	const isStrict = args.includes("--strict");
	const hasList = args.includes("--list");

	const startMs = Date.now();
	const scan = scanSystemicHygieneTree(repoRoot, domains);
	const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(2);

	if (hasList) {
		const allFindings = [
			...(domains.clinicTime ? scan.clinicTime.findings : []),
			...(domains.fakeRequisites ? scan.fakeRequisites.findings : []),
			...(domains.advisory ? scan.advisory.findings : []),
		];
		const matching = listRule ? allFindings.filter((f) => f.rule === listRule) : allFindings;
		const scopeLabel = wantDeep ? "DEEP-ADVISORY" : wantAll ? "ALL" : wantClinicTime ? "CLINIC-TIME" : "FAKE-REQUISITES";
		console.log(
			`\n=== SYSTEMIC HYGIENE FINDINGS [${scopeLabel}${listRule ? ` / ${listRule}` : ""}]: ${matching.length} (${elapsedSec}s) ===`,
		);
		const topFolders = computeTopFolders(matching, 10);
		if (topFolders.length > 0) {
			console.log("\nТоп-10 папок с остаточным долгом:");
			for (const tf of topFolders) {
				const breakdown = Object.entries(tf.byRule)
					.map(([r, c]) => `${r}=${c}`)
					.join(", ");
				console.log(`  ${String(tf.total).padStart(4)}  ${tf.folder} (${breakdown})`);
			}
		}
		console.log("\nКоординаты [ФАЙЛ:СТРОКА]:");
		for (const f of matching.slice(0, 120)) {
			console.log(`  - ${f.file}:${f.line} [${f.rule}] -> ${f.snippet}`);
		}
		if (matching.length > 120) {
			console.log(`  ... показаны первые 120 из ${matching.length}.`);
		}
		return;
	}

	if (updateBaseline) {
		let existing = {
			version: 1,
			description:
				"W74/H-75 Unified Systemic Hygiene Ratchet (clinicTime + fakeRequisites; growth per rule OR per file = EXIT 1).",
			updatedAt: new Date().toISOString(),
			clinicTime: { totals: Object.fromEntries(CLINIC_TIME_RULES.map((r) => [r, 0])), files: {} },
			fakeRequisites: { totals: Object.fromEntries(FAKE_REQUISITES_RULES.map((r) => [r, 0])), files: {} },
		};
		if (existsSync(baselinePath)) {
			existing = JSON.parse(readFileSync(baselinePath, "utf8"));
		}
		if (domains.clinicTime) {
			existing.clinicTime = { totals: scan.clinicTime.totals, files: scan.clinicTime.byFile };
		}
		if (domains.fakeRequisites) {
			existing.fakeRequisites = { totals: scan.fakeRequisites.totals, files: scan.fakeRequisites.byFile };
		}
		existing.updatedAt = new Date().toISOString();
		mkdirSync(dirname(baselinePath), { recursive: true });
		writeFileSync(baselinePath, `${JSON.stringify(existing, null, 2)}\n`, "utf8");
		console.log(
			`✅ [check:hygiene] Baseline обновлён: ${relative(repoRoot, baselinePath)} (${elapsedSec}s)`,
		);
		if (domains.clinicTime) {
			console.log(
				"   clinicTime:",
				scan.clinicTime.totals,
				`| files=${Object.keys(scan.clinicTime.byFile).length}`,
			);
		}
		if (domains.fakeRequisites) {
			console.log(
				"   fakeRequisites:",
				scan.fakeRequisites.totals,
				`| files=${Object.keys(scan.fakeRequisites.byFile).length}`,
			);
		}
		return;
	}

	if (!existsSync(baselinePath)) {
		console.error(
			`❌ [check:hygiene] Не найден baseline-файл ${baselinePath}. Создай его явно через --update-baseline.`,
		);
		process.exit(1);
	}

	const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
	const updatedBaseline = {
		...baseline,
		clinicTime: baseline.clinicTime || { totals: {}, files: {} },
		fakeRequisites: baseline.fakeRequisites || { totals: {}, files: {} },
	};

	let anyFailure = false;
	let anyTightened = false;

	const runDomainCheck = (domainKey, label, rules, cmdHint) => {
		const domainScan = scan[domainKey];
		const domainBase = baseline[domainKey] || { totals: {}, files: {} };
		const evaluation = evaluateDomainRatchet(domainScan, domainBase, rules, { isStrict, noTighten });
		const totalDebt = rules.reduce((acc, r) => acc + (domainScan.totals[r] || 0), 0);
		const filesWithDebt = Object.keys(domainScan.byFile).length;

		console.log(`\n================================================================`);
		console.log(`DENTE CRM — ${label} (W74 / H-75)`);
		console.log(`================================================================`);
		console.log(`Self-test: OK | Scanned: ${domainScan.scannedFiles} files | Time: ${elapsedSec}s`);
		for (const rule of rules) {
			const actual = domainScan.totals[rule] || 0;
			const limit = isStrict ? 0 : (domainBase.totals?.[rule] ?? 0);
			const tag =
				actual > limit
					? `❌ REGRESS (${actual}/${limit})`
					: actual === 0
						? "✅ 0"
						: actual < limit
							? `⬇️ ${actual}/${limit} (improved!)`
							: `⚠️ ${actual}/${limit}`;
			console.log(`  ${rule.padEnd(34)} ${tag}`);
		}
		console.log(
			`  files_with_debt                    ${filesWithDebt} (baseline: ${Object.keys(domainBase.files || {}).length})`,
		);
		console.log(`================================================================`);

		if (!evaluation.ok) {
			anyFailure = true;
			printFailureManifesto(label, evaluation, domainScan, cmdHint);
			return;
		}

		if (evaluation.tightenedTotals.length > 0 || evaluation.tightenedFiles.length > 0) {
			updatedBaseline[domainKey] = evaluation.nextDomainBaseline;
			anyTightened = true;
			console.log(
				`🔒 [${domainKey}] Храповик затянут вниз! Правил: ${evaluation.tightenedTotals.length}, файлов: ${evaluation.tightenedFiles.length}.`,
			);
		}

		if (totalDebt > 0) {
			console.log(
				`🧹 Остаточный долг (${domainKey}): ${totalDebt} в ${filesWithDebt} файлах (рост заблокирован). Подробнее: ${cmdHint}\n`,
			);
		} else {
			console.log(`✅ [${domainKey}] Идеально чисто: 0 нарушений по всему монорепозиторию!\n`);
		}
	};

	if (domains.clinicTime) {
		runDomainCheck(
			"clinicTime",
			"CLINIC TIMEZONE & DYNAMIC YEAR RATCHET",
			CLINIC_TIME_RULES,
			"npm run check:clinic-time -- --list",
		);
	}
	if (domains.fakeRequisites) {
		runDomainCheck(
			"fakeRequisites",
			"FAKE REQUISITES, NIL UUID & CLIPBOARD RATCHET",
			FAKE_REQUISITES_RULES,
			"npm run check:fake-requisites -- --list",
		);
	}
	if (domains.advisory) {
		const advScan = scan.advisory;
		const advTotal = ADVISORY_RULES.reduce((acc, r) => acc + (advScan.totals[r] || 0), 0);
		const advFiles = Object.keys(advScan.byFile).length;
		console.log(`================================================================`);
		console.log(`DENTE CRM — DEEP ADVISORY HYGIENE AUDIT v2.0 (без ломки baseline)`);
		console.log(`================================================================`);
		for (const rule of ADVISORY_RULES) {
			const actual = advScan.totals[rule] || 0;
			console.log(`  ${rule.padEnd(34)} ${actual === 0 ? "✅ 0" : `ℹ️  ${actual}`}`);
		}
		console.log(`  files_with_advisory                ${advFiles} (всего: ${advTotal})`);
		console.log(`================================================================\n`);
		if (isStrict && advTotal > 0) {
			anyFailure = true;
		}
	}

	if (anyFailure) {
		process.exit(1);
	}

	if (anyTightened) {
		updatedBaseline.updatedAt = new Date().toISOString();
		writeFileSync(baselinePath, `${JSON.stringify(updatedBaseline, null, 2)}\n`, "utf8");
	}
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
	main();
}
