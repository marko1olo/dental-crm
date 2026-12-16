/**
 * Клиническая математика печатной цепи ЭМК 043/у (перенос D3 / S21-1).
 * escapeHtml здесь — переэкспорт канона из utils/strings.ts (SSOT), а не клон:
 * канон дополнительно экранирует апостроф (&#39;) и вырезает контрольные символы.
 */
export { escapeHtml } from "../../utils/strings.js";

/** Расчет возраста пациента в годах с правильным русским склонением */
export function formatPatientAge(birthDateStr: string, referenceDateStr?: string): string {
	if (!birthDateStr) return "Возраст не указан";
	const birthDate = new Date(birthDateStr);
	if (Number.isNaN(birthDate.getTime())) return "Возраст не указан";

	const refDate = referenceDateStr ? new Date(referenceDateStr) : new Date();
	let ageYears = refDate.getFullYear() - birthDate.getFullYear();
	const monthDiff = refDate.getMonth() - birthDate.getMonth();
	if (monthDiff < 0 || (monthDiff === 0 && refDate.getDate() < birthDate.getDate())) {
		ageYears--;
	}

	if (ageYears < 0) return "0 лет";
	if (ageYears === 0) {
		const months = (refDate.getFullYear() - birthDate.getFullYear()) * 12 + (refDate.getMonth() - birthDate.getMonth());
		if (months <= 1) return "1 месяц";
		if (months >= 2 && months <= 4) return `${months} месяца`;
		return `${Math.max(1, months)} месяцев`;
	}

	const rem10 = ageYears % 10;
	const rem100 = ageYears % 100;
	if (rem100 >= 11 && rem100 <= 19) return `${ageYears} лет`;
	if (rem10 === 1) return `${ageYears} год`;
	if (rem10 >= 2 && rem10 <= 4) return `${ageYears} года`;
	return `${ageYears} лет`;
}
