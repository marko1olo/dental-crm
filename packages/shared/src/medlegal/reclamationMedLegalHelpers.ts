import { VALID_FDI_TOOTH_NUMBERS } from "../schemas/installmentAndLabOrderSchemas.js";
import { safeParseKopecks, toExactKopecks, type Kopecks } from "../money.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ReclamationDeadlineWindow {
	readonly deadlineAtIso: string;
	readonly daysRemaining: number;
	readonly isOverdue: boolean;
	readonly isUrgent: boolean;
}

export interface ReclamationTripleDeadlines {
	readonly receivedAtIso: string;
	readonly zozpp10d: ReclamationDeadlineWindow & {
		readonly applicable: boolean;
		readonly formalResponseSentAtIso: string | null;
	};
	readonly vkkRecommended: ReclamationDeadlineWindow & {
		readonly applicable: boolean;
		readonly scheduledAtIso: string | null;
	};
	readonly emkExtract30d: ReclamationDeadlineWindow & {
		readonly requested: boolean;
		readonly issuedAtIso: string | null;
	};
}

function toValidDate(input: Date | string | null | undefined, fallback: Date): Date {
	if (!input) return fallback;
	const parsed = input instanceof Date ? new Date(input.getTime()) : new Date(input);
	return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

function buildWindow(deadline: Date, now: Date, completed: boolean, urgentDays: number): ReclamationDeadlineWindow {
	if (completed) {
		return {
			deadlineAtIso: deadline.toISOString(),
			daysRemaining: 0,
			isOverdue: false,
			isUrgent: false,
		};
	}
	const diffMs = deadline.getTime() - now.getTime();
	const daysRemaining = Math.ceil(diffMs / DAY_MS);
	return {
		deadlineAtIso: deadline.toISOString(),
		daysRemaining,
		isOverdue: diffMs < 0,
		isUrgent: diffMs >= 0 && daysRemaining <= urgentDays,
	};
}

/**
 * Тройной законный таймер претензии (W40):
 * 1) 10 календарных дней по ст. 22/31 ЗоЗПП на ответ и возврат;
 * 2) <= 30 календарных дней по ст. 22 323-ФЗ и Приказу МЗ № 789н на выдачу выписки ЭМК;
 * 3) Ориентир созыва врачебной комиссии (за 3 дня до истечения 10-дневного срока ЗоЗПП).
 */
export function computeReclamationDeadlines(input: {
	receivedAt: Date | string;
	vkkScheduledAt?: Date | string | null | undefined;
	formalResponseSentAt?: Date | string | null | undefined;
	emkExtractRequested?: boolean | undefined;
	emkExtractIssuedAt?: Date | string | null | undefined;
	hasMonetaryOrWarrantyClaim?: boolean | undefined;
	now?: Date | undefined;
}): ReclamationTripleDeadlines {
	const now = input.now ?? new Date();
	const receivedAt = toValidDate(input.receivedAt, now);
	const hasClaim = input.hasMonetaryOrWarrantyClaim ?? true;

	const zozppDeadline = new Date(receivedAt.getTime() + 10 * DAY_MS);
	const vkkRecommendedDeadline = new Date(zozppDeadline.getTime() - 3 * DAY_MS);
	const emkExtractDeadline = new Date(receivedAt.getTime() + 30 * DAY_MS);

	const formalSent = input.formalResponseSentAt
		? toValidDate(input.formalResponseSentAt, now)
		: null;
	const vkkScheduled = input.vkkScheduledAt
		? toValidDate(input.vkkScheduledAt, now)
		: null;
	const emkIssued = input.emkExtractIssuedAt
		? toValidDate(input.emkExtractIssuedAt, now)
		: null;

	return {
		receivedAtIso: receivedAt.toISOString(),
		zozpp10d: {
			...buildWindow(zozppDeadline, now, !hasClaim || Boolean(formalSent), 2),
			applicable: hasClaim,
			formalResponseSentAtIso: formalSent ? formalSent.toISOString() : null,
		},
		vkkRecommended: {
			...buildWindow(vkkRecommendedDeadline, now, !hasClaim || Boolean(vkkScheduled || formalSent), 2),
			applicable: hasClaim,
			scheduledAtIso: vkkScheduled ? vkkScheduled.toISOString() : null,
		},
		emkExtract30d: {
			...buildWindow(emkExtractDeadline, now, Boolean(emkIssued), 5),
			requested: Boolean(input.emkExtractRequested),
			issuedAtIso: emkIssued ? emkIssued.toISOString() : null,
		},
	};
}

/**
 * Нормализует ввод зуба ("1.6", "16", " 2.7 ") в канонический 2-значный FDI-код ("16", "27").
 */
export function normalizeFdiToothCode(raw: string | number | null | undefined): string | null {
	if (raw === null || raw === undefined) return null;
	const cleaned = String(raw).trim().replace(/[^\d]/g, "");
	if (cleaned.length !== 2) return null;
	const num = Number(cleaned);
	if (!Number.isInteger(num) || !VALID_FDI_TOOTH_NUMBERS.has(num)) {
		return null;
	}
	return cleaned;
}

export function formatFdiToothDisplay(fdiCode: string): string {
	const norm = normalizeFdiToothCode(fdiCode);
	if (!norm) return fdiCode;
	return `${norm[0]}.${norm[1]}`;
}

/**
 * Строгий парсер ввода суммы в рублях для претензий и протоколов ВК:
 * - пустой ввод трактует как 0 копеек
 * - убирает обычные и неразрывные пробелы между разрядами ("15 000" -> 1 500 000 коп.)
 * - отклоняет текст/мусор и отрицательные значения ("15000 руб", "-500", "абв") -> null
 */
export function parseStrictNonNegativeRublesToKopecks(
	raw: string | null | undefined,
): Kopecks | null {
	if (raw === null || raw === undefined) return toExactKopecks(0);
	const compact = raw.replace(/[\s\u00A0\u202F]+/g, "").replace(",", ".");
	if (compact === "") return toExactKopecks(0);
	if (!/^\d+(?:\.\d{1,2})?$/.test(compact)) {
		return null;
	}
	return safeParseKopecks(compact);
}

export interface MedLegalDlpScrubResult {
	readonly scrubbedText: string;
	readonly maskedCount: number;
	readonly maskedCategories: readonly string[];
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const CLINICAL_TERM_STOPWORDS = new Set([
	"врачебная комиссия",
	"главный врач",
	"лечащий врач",
	"российская федерация",
	"минздрав россии",
	"почта россии",
	"медицинская карта",
	"клинические рекомендации",
	"лазерная гингивэктомия",
	"контактный пункт",
]);

/**
 * 152-ФЗ DLP-скраббер для медико-правовых черновиков (перед отправкой в ИИ или сохранением черновика):
 * маскирует ФИО, паспорт РФ (\d{4}\s*\d{6}), 20-значный р/сч (40817...), 9-значный БИК, СНИЛС, телефоны и даты рождения.
 */
export function scrubMedLegalPiiForAi(
	text: string,
	options?: {
		readonly knownNames?: readonly string[] | undefined;
		readonly patientBirthDate?: string | null | undefined;
	},
): MedLegalDlpScrubResult {
	if (!text) {
		return { scrubbedText: text, maskedCount: 0, maskedCategories: [] };
	}

	let out = text;
	let maskedCount = 0;
	const categories = new Set<string>();

	const mark = (category: string, placeholder: string): string => {
		maskedCount += 1;
		categories.add(category);
		return placeholder;
	};

	// 1. Явные ФИО из контекста пациента/заявителя
	const knownTokens: string[] = [];
	for (const rawName of options?.knownNames ?? []) {
		const trimmed = rawName.trim();
		if (trimmed.length >= 3) {
			knownTokens.push(trimmed);
			const parts = trimmed.split(/\s+/).filter((p) => p.length >= 3);
			for (const p of parts) {
				knownTokens.push(p);
			}
		}
	}
	const uniqueKnown = [...new Set(knownTokens)].sort((a, b) => b.length - a.length);
	for (const token of uniqueKnown) {
		const re = new RegExp(
			`(?<![А-ЯЁа-яёA-Za-z0-9])${escapeRegExp(token)}(?![А-ЯЁа-яёA-Za-z0-9])`,
			"gi",
		);
		out = out.replace(re, () => mark("fio", "[ПАЦИЕНТ]"));
	}

	// 2. 20-значный расчётный / корреспондентский счёт (например, 40817810...) и 16-значные банковские карты
	out = out.replace(
		/(?:(?:р\/с(?:ч)?|к\/с(?:ч)?|расч[её]тн(?:ый|ого)\s+сч[её]т|лицев(?:ой|ого)\s+сч[её]т|сч[её]т)\s*[:№#-]?\s*)?\b\d{20}\b/gi,
		() => mark("bank_account", "[РС_СКРЫТ]"),
	);
	out = out.replace(
		/(?:(?:банковск(?:ая|ой)\s+)?карт[аыеу]?\s*[:№#-]?\s*)?\b(?:\d{4}[\s-]){3}\d{4}\b|\b(?:4|5|2)\d{15}\b/gi,
		() => mark("bank_card", "[КАРТА_СКРЫТА]"),
	);

	// 2б. Номер медицинской карты / истории болезни (в т.ч. «карта №4082» без пробела)
	out = out.replace(
		/(?:(?:мед(?:ицинск(?:ая|ой|ую))?|амбулаторн(?:ая|ой|ую))?\s*карт[аыеу]?|истори[яию]\s+болезни)\s*(?:№|N|#|:)\s*[A-Za-zА-ЯЁа-яё0-9/-]{2,20}|(?:мед(?:ицинск(?:ая|ой|ую))?|амбулаторн(?:ая|ой|ую))\s+карт[аыеу]?\s+[A-Za-zА-ЯЁа-яё0-9/-]{2,20}/gi,
		() => mark("medical_card", "[МЕДКАРТА_СКРЫТА]"),
	);

	// 3. 9-значный БИК
	out = out.replace(
		/(?:(?<![\p{L}\p{N}_])БИК\s*[:№#-]?\s*\d{9}(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])04\d{7}(?![\p{L}\p{N}_]))/giu,
		() => mark("bik", "[БИК_СКРЫТ]"),
	);

	// 4. Паспорт РФ (серия 4 цифры + номер 6 цифр, с пробелом или без)
	out = out.replace(
		/(?:паспорт(?:\s+РФ)?(?:\s+серия)?\s*[:№#]?\s*)?\b\d{4}[\s№-]*\d{6}\b/gi,
		() => mark("passport", "[ПАСПОРТ_СКРЫТ]"),
	);

	// 5. СНИЛС (с разделителями и слитный 11-значный при маркере СНИЛС)
	out = out.replace(
		/(?:СНИЛС\s*[:№#]?\s*)?\b\d{3}[-\s]\d{3}[-\s]\d{3}[-\s]\d{2}\b|СНИЛС\s*[:№#]?\s*\b\d{11}\b/gi,
		() => mark("snils", "[СНИЛС_СКРЫТ]"),
	);

	// 6. Телефоны (+7 / 8 11 цифр или городской/мобильный 10 цифр в скобках/дефисах)
	out = out.replace(
		/(?<![\d.,A-Za-z])(?:\+7|8)[\s().-]*(?:\d[\s().-]*){9}\d(?![\dA-Za-zА-ЯЁа-яё])|(?<![\d.,A-Za-z])\(?9\d{2}\)?[\s.-]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}(?![\dA-Za-zА-ЯЁа-яё])/g,
		(match) => {
			const digits = match.replace(/\D/g, "");
			if (digits.length !== 11 && digits.length !== 10) return match;
			return mark("phone", "[ТЕЛЕФОН_СКРЫТ]");
		},
	);

	// 7. Дата рождения (явная дата из карты + контекстные д.р./дата рождения + даты 19xx-201x)
	if (options?.patientBirthDate) {
		const rawBd = options.patientBirthDate.trim();
		const variants = new Set<string>([rawBd]);
		const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawBd);
		if (isoMatch) {
			variants.add(`${isoMatch[3]}.${isoMatch[2]}.${isoMatch[1]}`);
		}
		for (const v of variants) {
			if (!v) continue;
			out = out.replace(new RegExp(escapeRegExp(v), "g"), () =>
				mark("birth_date", "[ДАТА_РОЖДЕНИЯ_СКРЫТА]"),
			);
		}
	}
	out = out.replace(
		/(?:(?:д\.?\s*р\.?|дата\s+рождения|рожд(?:ённая|енная|ённый|енный|ён|ен|ена)?|г\.?\s*р\.?)\s*[:\-]?\s*)\b(?:\d{2}\.\d{2}\.\d{4}|\d{4}-\d{2}-\d{2})\b(?:\s*г\.?)?|\b(?:0[1-9]|[12]\d|3[01])\.(?:0[1-9]|1[0-2])\.(?:19\d{2}|200\d|201\d)\b/gi,
		() => mark("birth_date", "[ДАТА_РОЖДЕНИЯ_СКРЫТА]"),
	);

	// 8. Контекстные (пациент/заявитель/ФИО/Уважаемый Имя), двухсловные Имя+Отчество и трёхсловные ФИО
	out = out.replace(
		/((?:[Пп]ациент(?:ка|ке|ку|у|а|ом)?|[Зз]аявител(?:ь|я|ю|ем)|[Гг]раждан(?:ин|ка|ки|ке)|ФИО|Ф\.И\.О\.|[Уу]важаем(?:ая|ый))\s*[:\-]?\s+)([А-ЯЁ][а-яё-]{1,30}(?:\s+[А-ЯЁ][а-яё-]{1,30}){0,2})/g,
		(match, prefix: string, namePart: string) => {
			if (CLINICAL_TERM_STOPWORDS.has(namePart.trim().toLowerCase())) {
				return match;
			}
			return `${prefix}${mark("fio", "[ПАЦИЕНТ]")}`;
		},
	);
	out = out.replace(
		/(?<![\p{L}\p{N}_])([А-ЯЁ][а-яё-]{1,30})\s+([А-ЯЁ][а-яё-]{1,30})\s+([А-ЯЁ][а-яё-]{2,30}(?:вич|вна|ична|инична))(?![\p{L}\p{N}_])/gu,
		(match, _w1: string, _w2: string, _w3: string) => {
			if (CLINICAL_TERM_STOPWORDS.has(match.toLowerCase())) {
				return match;
			}
			return mark("fio", "[ПАЦИЕНТ]");
		},
	);
	out = out.replace(
		/(?<![\p{L}\p{N}_])([А-ЯЁ][а-яё-]{1,30})\s+([А-ЯЁ][а-яё-]{2,30}(?:ович|евич|ич|овна|евна|ична|инична))(?![\p{L}\p{N}_])/gu,
		(match) => {
			if (CLINICAL_TERM_STOPWORDS.has(match.toLowerCase())) {
				return match;
			}
			return mark("fio", "[ПАЦИЕНТ]");
		},
	);

	return {
		scrubbedText: out,
		maskedCount,
		maskedCategories: [...categories],
	};
}

export const PUBLIC_REVIEW_PLATFORMS = [
	"prodoctorov",
	"yandex_maps",
	"2gis",
	"other",
] as const;
export type PublicReviewPlatform = (typeof PUBLIC_REVIEW_PLATFORMS)[number];

export const PUBLIC_REVIEW_PLATFORM_LABELS_RU: Readonly<Record<PublicReviewPlatform, string>> = {
	prodoctorov: "ПроДокторов",
	yandex_maps: "Яндекс Карты",
	"2gis": "2ГИС",
	other: "Другая площадка",
};

export interface PublicReviewSecrecyViolation {
	readonly category:
		| "pii"
		| "visit_fact"
		| "tooth_reference"
		| "diagnosis"
		| "procedure"
		| "financial_amount"
		| "medical_card";
	readonly descriptionRu: string;
	readonly matchedText: string;
}

export interface PublicReviewScrubResult {
	readonly scrubbedText: string;
	readonly safeTemplateText: string;
	readonly isCompliant: boolean;
	readonly piiMaskedCount: number;
	readonly secrecyViolationCount: number;
	readonly violations: readonly PublicReviewSecrecyViolation[];
	readonly maskedCategories: readonly string[];
}

interface SecrecyScrubRule {
	readonly category: Exclude<PublicReviewSecrecyViolation["category"], "pii">;
	readonly pattern: RegExp;
	readonly descriptionRu: string;
	readonly replacement: string;
}

const PUBLIC_REVIEW_SECRECY_RULES: readonly SecrecyScrubRule[] = [
	{
		category: "visit_fact",
		pattern:
			/(?<![а-яёА-ЯЁ])(?:вы\s+(?:обращались|приходили|лечились|были\s+на\s+при[её]ме|посещали|находились)\s+(?:в\s+(?:нашу\s+)?клиник[еу]|у\s+нас|на\s+при[её]ме|у\s+врача)|вам\s+(?:лечили|проводили|удалили|установили|ставили|делали|оказали)|наш(?:им|его|ей|их)?\s+пациент[а-яё]*|факт(?:а|у|ом)?\s+(?:обращения|лечения|при[её]ма|визита)|ваш(?:его|ему|им|ем)?\s+(?:визит[а-яё]*|при[её]м[а-яё]*|лечени[а-яё]*|осмотр[а-яё]*)|(?:по\s+результатам|в\s+ходе)\s+(?:вашего\s+)?(?:осмотра|лечения|при[её]ма|вмешательства)|мы\s+(?:провели|оказали)\s+вам\s+[а-яё\s]{3,40}|жд[её]м\s+(?:вас\s+)?после\s+[а-яё-]{3,35})(?![а-яёА-ЯЁ])/gi,
		descriptionRu: "Подтверждение факта обращения за медицинской помощью",
		replacement: "[сведения о визите скрыты]",
	},
	{
		category: "visit_fact",
		pattern:
			/(?<![\d.])(?:(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])\.(?:19|20)\d{2}|(?:0?[1-9]|[12]\d|3[01])\.(?:0[1-9]|1[0-2])|20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))(?![\d.])/g,
		descriptionRu: "Раскрытие конкретной даты посещения клиники",
		replacement: "[дата скрыта]",
	},
	{
		category: "tooth_reference",
		pattern:
			/(?<![а-яёА-ЯЁ\d])(?:зуб(?:а|у|ом|е|ы|ов|ам|ами|ах)?\s*(?:№\s*)?(?:[1-4]\.[1-8]|[5-8]\.[1-5]|[1-4][1-8]|[5-8][1-5]|\d{1,2})|(?:[1-4][1-8]|[5-8][1-5])(?:[- ]?[мй]|[- ]?го|[- ]?му)?\s+зуб[а-яё]*|(?:[1-4]\.[1-8]|[5-8]\.[1-5])|(?:верхн(?:ей|яя|юю)|нижн(?:ей|яя|юю))\s+челюст[иья]|(?:шест[её]рк|сем[её]рк|восьм[её]рк|клык|моляр|премоляр|резец|зуб\s+мудрост)[а-яё]*|маргинальн(?:ой|ая|ую)\s+десн[аыеу]|слизист(?:ой|ая|ую)\s+оболочк[аиеу])(?![а-яёА-ЯЁ\d])/gi,
		descriptionRu: "Указание номера зуба или анатомической зоны",
		replacement: "[область скрыта]",
	},
	{
		category: "financial_amount",
		pattern:
			/(?<![\d.,])\d[\d\s\u00A0]{0,12}(?:[.,]\d{1,2})?\s*(?:₽|руб(?:л[ейьяю]*)?\.?|р\.|тыс\.?\s*(?:₽|руб(?:\.|лей|ля)?))(?![а-яёА-ЯЁ\d])|(?<![а-яёА-ЯЁ])сумм[ауеы]\s*(?:возврата|оплаты|лечения|чека|претензии)?\s*(?:в\s+размере\s+)?\d[\d\s\u00A0]{0,12}(?:[.,]\d{1,2})?/gi,
		descriptionRu: "Раскрытие суммы оплаты или возврата пациента",
		replacement: "[сумма скрыта]",
	},
	{
		category: "medical_card",
		pattern:
			/(?<![а-яёА-ЯЁ])(?:номер\s+(?:мед(?:ицинской)?\s*)?карт[ыа]|карт[аы]\s*№\s*[A-Za-zА-ЯЁа-яё0-9/-]{2,20})(?![а-яёА-ЯЁ])/gi,
		descriptionRu: "Раскрытие номера медицинской карты",
		replacement: "[номер карты скрыт]",
	},
	{
		category: "procedure",
		pattern:
			/(?<![\p{L}\p{N}_])[AАBВ]\d{2}\.\d{2,3}\.\d{3}(?:\.\d{3})?(?![\p{L}\p{N}_]|\.\d)/giu,
		descriptionRu: "Указание кода медицинской услуги",
		replacement: "[процедура скрыта]",
	},
	{
		category: "diagnosis",
		pattern:
			/(?<![\p{L}\p{N}_])[KkКк]0[0-9](?:\.[0-9]{1,2})?(?![\p{L}\p{N}_]|\.\d)|(?<![а-яёА-ЯЁ])(?:кариес|пульпит|периодонтит|пародонтит|гингивит|альвеолит|остеомиелит|стоматит|перикоронит|гранул[её]м|кист[аеуы]|периимплантит|аденти|парестези|перфораци|осложнени|аномали[яию]|дефект\s+коронк)[а-яёА-ЯЁ]*(?![а-яёА-ЯЁ])/giu,
		descriptionRu: "Раскрытие диагноза, осложнения или кода заболевания",
		replacement: "[диагноз скрыт]",
	},
	{
		category: "diagnosis",
		pattern:
			/(?<![\p{L}\p{N}_])[A-ZА-ЯЁ]\d{2}(?:\.\d{1,2})?(?![\p{L}\p{N}_]|\.\d)/gu,
		descriptionRu: "Раскрытие кода заболевания МКБ-10",
		replacement: "[диагноз скрыт]",
	},
	{
		category: "procedure",
		pattern:
			/(?<![а-яёА-ЯЁ])(?:гингивэктоми|депульпирован|экстирпац|препарирован|кюретаж|синус-лифтинг|остеотоми|имплантац|имплантат|пломбирован|реставрац|протезирован|коронк|винир|брекет|элайнер|удалени[а-яё]*\s+(?:зуба|нерва|корня)|резекци|анестези|рентген|клкт|оптг|снимок|снимка|перелечиван)[а-яёА-ЯЁ]*(?![а-яёА-ЯЁ])/gi,
		descriptionRu: "Указание выполненного медицинского вмешательства или снимка",
		replacement: "[процедура скрыта]",
	},
];

export function buildSafePublicReviewReplyDraft(params: {
	readonly platform?: PublicReviewPlatform | undefined;
	readonly clinicContactChannel?: string | undefined;
}): string {
	const channelText = params.clinicContactChannel?.trim()
		? ` по официальному каналу связи: ${params.clinicContactChannel.trim()}`
		: " по официальному телефону или электронной почте службы контроля качества клиники";
	return `Благодарим за обратную связь. В целях соблюдения медицинской тайны и защиты персональных данных клиника не комментирует индивидуальные вопросы на открытых площадках. Просим связаться с главным врачом${channelText} — мы внимательно разберём ситуацию и поможем в её решении.`;
}

/**
 * Страж медицинской тайны и персональных данных для публичных ответов на отзывы
 * (ПроДокторов, Яндекс Карты, 2ГИС): маскирует как ПДн, так и любые подтверждения
 * факта обращения, дат, номеров зубов, диагнозов и манипуляций.
 */
export function scrubPublicReviewResponse(
	draftText: string,
	options?: {
		readonly knownNames?: readonly string[] | undefined;
		readonly patientBirthDate?: string | null | undefined;
		readonly platform?: PublicReviewPlatform | undefined;
		readonly clinicContactChannel?: string | undefined;
	},
): PublicReviewScrubResult {
	const safeTemplateText = buildSafePublicReviewReplyDraft({
		platform: options?.platform,
		clinicContactChannel: options?.clinicContactChannel,
	});
	const piiResult = scrubMedLegalPiiForAi(draftText, {
		knownNames: options?.knownNames,
		patientBirthDate: options?.patientBirthDate,
	});

	let scrubbedText = piiResult.scrubbedText;
	const violations: PublicReviewSecrecyViolation[] = [];
	const categories = new Set<string>(piiResult.maskedCategories);

	if (piiResult.maskedCount > 0) {
		violations.push({
			category: "pii",
			descriptionRu: "Персональные данные или платёжные реквизиты",
			matchedText: `${piiResult.maskedCount} совп.`,
		});
	}

	for (const rule of PUBLIC_REVIEW_SECRECY_RULES) {
		const re = new RegExp(rule.pattern.source, rule.pattern.flags);
		scrubbedText = scrubbedText.replace(re, (match) => {
			violations.push({
				category: rule.category,
				descriptionRu: rule.descriptionRu,
				matchedText: match,
			});
			categories.add(rule.category);
			return rule.replacement;
		});
	}

	return {
		scrubbedText,
		safeTemplateText,
		isCompliant: violations.length === 0,
		piiMaskedCount: piiResult.maskedCount,
		secrecyViolationCount: violations.filter((v) => v.category !== "pii").length,
		violations,
		maskedCategories: [...categories],
	};
}
