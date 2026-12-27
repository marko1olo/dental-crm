/**
 * Клиническая математика печатной цепи ЭМК 043/у (перенос D3 / S21-1).
 * escapeHtml здесь — переэкспорт канона из utils/strings.ts (SSOT), а не клон:
 * канон дополнительно экранирует апостроф (&#39;) и вырезает контрольные символы.
 */
export { escapeHtml } from "../../utils/strings.js";
import { formatDateRu, normalizeDateOnlyString, todayIsoDateOnly } from "../../datetime/index.js";

/** Форматирование дат печатной медкарты: ISO/UTC -> ДД.ММ.ГГГГ, ручной текст сохраняется без потерь. */
export function formatRecordDateDisplay(raw: string | undefined): string {
	const trimmed = raw?.trim() ?? "";
	if (!trimmed) return "";
	if (normalizeDateOnlyString(trimmed) || /^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
		const ru = formatDateRu(trimmed);
		return ru !== "—" ? ru : trimmed;
	}
	return trimmed;
}

interface CalendarDateParts {
	readonly year: number;
	readonly month: number;
	readonly day: number;
}

function parseStrictCalendarDate(raw: string | null | undefined): CalendarDateParts | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const isoPrefix = /^(\d{4}-\d{2}-\d{2})T/.exec(trimmed);
	const normalized = normalizeDateOnlyString(isoPrefix?.[1] ?? trimmed);
	if (!normalized) return null;
	const [yText, mText, dText] = normalized.split("-");
	const year = Number(yText);
	const month = Number(mText);
	const day = Number(dText);
	if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
		return null;
	}
	return { year, month, day };
}

/** Расчет возраста пациента в годах с правильным русским склонением (поддержка YYYY-MM-DD и DD.MM.YYYY). */
export function formatPatientAge(birthDateStr: string, referenceDateStr?: string): string {
	const birth = parseStrictCalendarDate(birthDateStr);
	if (!birth) return "Возраст не указан";

	const ref = parseStrictCalendarDate(referenceDateStr) ?? parseStrictCalendarDate(todayIsoDateOnly());
	if (!ref) return "Возраст не указан";

	let ageYears = ref.year - birth.year;
	const monthDiff = ref.month - birth.month;
	if (monthDiff < 0 || (monthDiff === 0 && ref.day < birth.day)) {
		ageYears--;
	}

	if (ageYears < 0) return "0 лет";
	if (ageYears === 0) {
		let months = (ref.year - birth.year) * 12 + (ref.month - birth.month);
		if (ref.day < birth.day) {
			months--;
		}
		if (months <= 0) return "менее 1 месяца";
		if (months === 1) return "1 месяц";
		if (months >= 2 && months <= 4) return `${months} месяца`;
		return `${months} месяцев`;
	}

	const rem10 = ageYears % 10;
	const rem100 = ageYears % 100;
	if (rem100 >= 11 && rem100 <= 19) return `${ageYears} лет`;
	if (rem10 === 1) return `${ageYears} год`;
	if (rem10 >= 2 && rem10 <= 4) return `${ageYears} года`;
	return `${ageYears} лет`;
}
