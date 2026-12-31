/**
 * formatCompactPatientName.ts — Единая утилита компактного отображения ФИО пациента («Фамилия И. О.»).
 * Вынесена из Copilot HUD, чтобы модули радиологии и снимков не зависели от слоя Copilot.
 */

export function formatCompactPatientName(
	rawName: string | null | undefined,
	emptyFallback = "Пациент не выбран",
): string {
	const trimmed = typeof rawName === "string" ? rawName.trim() : "";
	if (!trimmed || trimmed === "Пациент не выбран") {
		return trimmed || emptyFallback;
	}
	const [lastName, firstName, patronymic] = trimmed.split(/\s+/).filter(Boolean);
	if (
		lastName &&
		firstName &&
		patronymic &&
		!firstName.includes(".") &&
		!patronymic.includes(".")
	) {
		const firstInitial = firstName.charAt(0);
		const patronymicInitial = patronymic.charAt(0);
		if (firstInitial && patronymicInitial) {
			return `${lastName} ${firstInitial}. ${patronymicInitial}.`;
		}
	}
	if (lastName && firstName && !firstName.includes(".") && firstName.length > 2) {
		const firstInitial = firstName.charAt(0);
		if (firstInitial) {
			return `${lastName} ${firstInitial}.`;
		}
	}
	return trimmed;
}
