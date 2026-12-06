/**
 * diplomaThemes.ts
 *
 * Единая полиграфическая система тем, пресетов повода, склонения имён
 * и общих векторных SVG-орнаментов для интерактивного предпросмотра
 * и печатной A4-версии «Диплома за храбрость» (DENTE CRM).
 */

export type BraveryDiplomaThemeId = "fairy" | "space" | "lion";

export interface BraveryDiplomaTheme {
	readonly id: BraveryDiplomaThemeId;
	readonly label: string;
	readonly subtitleRu: string;
	readonly badgeRu: string;
	readonly sealCaptionRu: string;
	readonly paperBg: string;
	readonly paperTint: string;
	readonly borderOuter: string;
	readonly borderInner: string;
	readonly accent: string;
	readonly accentSoft: string;
	readonly accentText: string;
	readonly gold: string;
	readonly goldDeep: string;
	readonly goldSoft: string;
	readonly ink: string;
	readonly inkMuted: string;
}

export const BRAVERY_DIPLOMA_THEMES: Readonly<Record<BraveryDiplomaThemeId, BraveryDiplomaTheme>> = {
	fairy: {
		id: "fairy",
		label: "Зубная фея",
		subtitleRu: "Почётная награда за дружбу с Зубной феей и сияющую улыбку",
		badgeRu: "Друг Зубной феи",
		sealCaptionRu: "Зубная фея • Отвага",
		paperBg: "#fffdf7",
		paperTint: "#f7f3e4",
		borderOuter: "#c89b3c",
		borderInner: "#0d9488",
		accent: "#0d9488",
		accentSoft: "#e6f6f3",
		accentText: "#0f766e",
		gold: "#d97706",
		goldDeep: "#9a5b13",
		goldSoft: "#fef6df",
		ink: "#162436",
		inkMuted: "#526071",
	},
	space: {
		id: "space",
		label: "Космос",
		subtitleRu: "Звёздный орден за смелый полёт и космическую выдержку",
		badgeRu: "Космический герой",
		sealCaptionRu: "Звёздный экипаж",
		paperBg: "#fcfdff",
		paperTint: "#eef3fb",
		borderOuter: "#2563eb",
		borderInner: "#c89b3c",
		accent: "#1d4ed8",
		accentSoft: "#e9f0ff",
		accentText: "#1e40af",
		gold: "#d97706",
		goldDeep: "#9a5b13",
		goldSoft: "#fef6df",
		ink: "#152238",
		inkMuted: "#4c5c75",
	},
	lion: {
		id: "lion",
		label: "Храбрый лев",
		subtitleRu: "Орден отваги за бесстрашие на приёме у стоматолога",
		badgeRu: "Храброе сердце",
		sealCaptionRu: "Орден отваги",
		paperBg: "#fffdf5",
		paperTint: "#fbf1da",
		borderOuter: "#b45309",
		borderInner: "#0f766e",
		accent: "#b45309",
		accentSoft: "#fef3dc",
		accentText: "#92400e",
		gold: "#d97706",
		goldDeep: "#8c4a0d",
		goldSoft: "#fdf0ce",
		ink: "#231a12",
		inkMuted: "#615143",
	},
};

export const BRAVERY_DIPLOMA_THEME_LIST: readonly BraveryDiplomaTheme[] = [
	BRAVERY_DIPLOMA_THEMES.fairy,
	BRAVERY_DIPLOMA_THEMES.space,
	BRAVERY_DIPLOMA_THEMES.lion,
];

export type BraveryPraisePresetId = "bravery" | "first_visit" | "super_smile";

export interface BraveryPraisePreset {
	readonly id: BraveryPraisePresetId;
	readonly label: string;
	readonly text: string;
}

export const BRAVERY_PRAISE_PRESETS: readonly BraveryPraisePreset[] = [
	{
		id: "bravery",
		label: "За смелость",
		text: "За удивительную смелость, спокойствие в кресле у доктора и ослепительную улыбку!",
	},
	{
		id: "first_visit",
		label: "Первый визит",
		text: "За блестящее знакомство со стоматологом, улыбку без слёз и дружбу с волшебной щёткой!",
	},
	{
		id: "super_smile",
		label: "Суперулыбка",
		text: "За образцовую выдержку, отличное настроение и заботу о здоровых зубках!",
	},
];

export const DEFAULT_DIPLOMA_THEME_ID: BraveryDiplomaThemeId = "fairy";
export const DEFAULT_DIPLOMA_PRAISE_ID: BraveryPraisePresetId = "bravery";

export function getBraveryDiplomaTheme(themeId?: BraveryDiplomaThemeId | null): BraveryDiplomaTheme {
	if (themeId && themeId in BRAVERY_DIPLOMA_THEMES) {
		return BRAVERY_DIPLOMA_THEMES[themeId];
	}
	return BRAVERY_DIPLOMA_THEMES[DEFAULT_DIPLOMA_THEME_ID];
}

export function stripHeroPrefix(raw: string): string {
	return raw.replace(/^\s*Герой:\s*/i, "").trim();
}

export function stripDoctorPrefix(raw: string): string {
	return raw.replace(/^\s*(?:Доктор|Врач):\s*/i, "").trim();
}

const NON_DECLINABLE_SURNAME_SUFFIXES = ["о", "е", "и", "у", "ю", "ых", "их", "ко", "енко", "дзе", "швили", "ян", "иа"];

const IRREGULAR_FIRST_NAMES_DATIVE: Readonly<Record<string, string>> = {
	лев: "Льву",
	павел: "Павлу",
	пётр: "Петру",
	петр: "Петру",
	яков: "Якову",
	лука: "Луке",
	фома: "Фоме",
	илья: "Илье",
	кузьма: "Кузьме",
	никита: "Никите",
	данила: "Даниле",
	даниил: "Даниилу",
	михаил: "Михаилу",
	артём: "Артёму",
	артем: "Артёму",
	матвей: "Матвею",
	тимофей: "Тимофею",
	сергей: "Сергею",
	алексей: "Алексею",
	андрей: "Андрею",
	дмитрий: "Дмитрию",
	евгений: "Евгению",
	георгий: "Георгию",
	григорий: "Григорию",
	василий: "Василию",
	арсений: "Арсению",
	савелий: "Савелию",
	мария: "Марии",
	софия: "Софии",
	софья: "Софье",
	дарья: "Дарье",
	наталья: "Наталье",
	анастасия: "Анастасии",
	виктория: "Виктории",
	ксения: "Ксении",
	евгения: "Евгении",
	юлия: "Юлии",
	валерия: "Валерии",
	лидия: "Лидии",
	ольга: "Ольге",
	анна: "Анне",
	алиса: "Алисе",
	алина: "Алине",
	полина: "Полине",
	варвара: "Варваре",
	екатерина: "Екатерине",
	лиза: "Лизе",
	елизавета: "Елизавете",
	василиса: "Василисе",
	миша: "Мише",
	ваня: "Ване",
	саша: "Саше",
	маша: "Маше",
	даша: "Даше",
	паша: "Паше",
	стёпа: "Стёпе",
	степа: "Степе",
	лёва: "Лёве",
	лева: "Леве",
	тима: "Тиме",
	рома: "Роме",
	дима: "Диме",
	коля: "Коле",
	петя: "Пете",
	вася: "Васе",
	гоша: "Гоше",
	женя: "Жене",
	кира: "Кире",
	таня: "Тане",
	катя: "Кате",
	вика: "Вике",
	настя: "Насте",
	юля: "Юле",
	люба: "Любе",
	любовь: "Любови",
};

function declineRussianWordToDative(word: string, isLikelyFemaleGiven: boolean): string {
	const trimmed = word.trim();
	if (trimmed.length < 2) return trimmed;
	const lower = trimmed.toLowerCase();

	if (lower in IRREGULAR_FIRST_NAMES_DATIVE) {
		return IRREGULAR_FIRST_NAMES_DATIVE[lower] ?? trimmed;
	}

	if (NON_DECLINABLE_SURNAME_SUFFIXES.some((s) => lower.endsWith(s) && lower.length > s.length + 1)) {
		return trimmed;
	}

	// Фамилии на -ов/-ев/-ин/-ын (муж. и жен.)
	if (/(?:ов|ев|ёв|ин|ын)$/i.test(trimmed)) {
		return `${trimmed}у`;
	}
	if (/(?:ова|ева|ёва|ина|ына)$/i.test(trimmed)) {
		return `${trimmed.slice(0, -1)}ой`;
	}
	if (/(?:ский|цкий|ой|ий|ый)$/i.test(trimmed)) {
		if (lower.endsWith("ий")) {
			// Имена вроде Аркадий / Юрий vs фамилии Достоевский
			return lower.endsWith("ский") || lower.endsWith("цкий") || lower.endsWith("кий")
				? `${trimmed.slice(0, -2)}ому`
				: `${trimmed.slice(0, -1)}ю`;
		}
		if (lower.endsWith("ый") || lower.endsWith("ой")) {
			return `${trimmed.slice(0, -2)}ому`;
		}
		return `${trimmed.slice(0, -2)}ому`;
	}
	if (/(?:ская|цкая|ая|яя)$/i.test(trimmed)) {
		return lower.endsWith("яя")
			? `${trimmed.slice(0, -2)}ей`
			: `${trimmed.slice(0, -2)}ой`;
	}

	// Общие окончания имён/существительных
	if (lower.endsWith("ия")) return `${trimmed.slice(0, -1)}и`;
	if (lower.endsWith("ья")) return `${trimmed.slice(0, -1)}е`;
	if (lower.endsWith("а")) return `${trimmed.slice(0, -1)}е`;
	if (lower.endsWith("я")) return `${trimmed.slice(0, -1)}е`;
	if (lower.endsWith("й")) return `${trimmed.slice(0, -1)}ю`;
	if (lower.endsWith("ь")) {
		return isLikelyFemaleGiven ? `${trimmed.slice(0, -1)}и` : `${trimmed.slice(0, -1)}ю`;
	}
	if (/[бвгджзклмнпрстфхцчшщ]$/i.test(trimmed)) {
		return `${trimmed}у`;
	}

	return trimmed;
}

/**
 * Аккуратно переводит русское имя/ФИО в дательный падеж («Вручается Артёму Смирнову»),
 * сохраняя необязательный возрастной суффикс вида «(6 лет)».
 */
export function declineRussianChildNameToDative(rawName: string): string {
	const cleaned = stripHeroPrefix(rawName);
	if (!cleaned || cleaned === "Юный пациент") return "Юному герою";

	const ageMatch = cleaned.match(/^(.*?)(\s*\([^)]+\))\s*$/);
	const basePart = (ageMatch?.[1] ?? cleaned).trim();
	const suffixPart = ageMatch?.[2] ?? "";

	if (!basePart) return cleaned;

	const tokens = basePart.split(/\s+/).filter(Boolean);
	const isLikelyFemale = tokens.some((t) => /[ая]$/i.test(t) && !/^(?:миша|ваня|саша|паша|дима|рома|тима|коля|петя|вася|илья|никита|данила|лёва|лева|стёпа|степа|гоша|женя)$/i.test(t));

	const declined = tokens.map((token) => declineRussianWordToDative(token, isLikelyFemale));
	return `${declined.join(" ")}${suffixPart}`;
}

/**
 * Постоянные векторные координаты 5-конечной звезды в системе координат 0..24.
 */
export const STAR_POLYGON_POINTS =
	"12 2.2 14.95 8.2 21.6 9.15 16.8 13.82 17.93 20.45 12 17.32 6.07 20.45 7.2 13.82 2.4 9.15 9.05 8.2";

export const SPARK_STAR_PATH =
	"M12 2 C12.7 7.6 16.4 11.3 22 12 C16.4 12.7 12.7 16.4 12 22 C11.3 16.4 7.6 12.7 2 12 C7.6 11.3 11.3 7.6 12 2 Z";

export const CORNER_ORNAMENT_PATHS = {
	outerScroll: "M4 40 L4 12 C4 7.5 7.5 4 12 4 L40 4",
	innerScroll: "M10 32 L10 15 C10 12.2 12.2 10 15 10 L32 10",
	flourishA: "M10 22 C16 22 22 16 22 10",
	flourishB: "M4 28 C10 28 14 24 14 18",
	flourishC: "M18 14 C24 14 28 10 28 4",
} as const;
