/**
 * patientNameMasker.ts — Строгое обезличивание ПДн по 152-ФЗ / 323-ФЗ для публичного табло холла.
 * Гарантирует неразглашение врачебной тайны и персональных данных пациентов на общественных экранах.
 */

export interface LoungeTicketBadge {
	readonly label: string;
	readonly value: string;
}

/**
 * Преобразует ФИО пациента в строго обезличенный формат: "И*** И. О." или "И*** А."
 * Никогда не выводит полную фамилию, имя или отчество на публичные экраны холла.
 */
export function maskPatientName(fullName: string | null | undefined): string {
	if (!fullName || typeof fullName !== "string") return "Пациент";
	const clean = fullName.trim();
	if (!clean) return "Пациент";

	const parts = clean.split(/\s+/).filter(Boolean);
	if (parts.length === 0) return "Пациент";

	const surnameRaw = parts[0] ?? "";
	if (!surnameRaw) return "Пациент";

	const firstChar = Array.from(surnameRaw)[0]?.toUpperCase() ?? "";
	const maskedSurname = firstChar ? `${firstChar}***` : "Пациент";

	if (parts.length === 1) {
		return maskedSurname;
	}

	const firstInitial = parts[1]?.[0] ? `${parts[1][0].toUpperCase()}.` : "";
	const patronymicInitial = parts[2]?.[0] ? ` ${parts[2][0].toUpperCase()}.` : "";

	return `${maskedSurname} ${firstInitial}${patronymicInitial}`.trim();
}

/**
 * Формирует безопасное отображение вызова пациента на табло холла:
 * 1. Талон электронной очереди (`ticketCode`, например "А-01")
 * 2. Номер визита (`visitNumber`, например "№482")
 * 3. Строго обезличенные инициалы (`И*** А. П.`) при отсутствии талона и номера визита
 */
export function resolveBillboardPatientDisplay(params: {
	readonly ticketCode?: string | undefined;
	readonly visitNumber?: string | number | undefined;
	readonly patientName?: string | undefined;
}): LoungeTicketBadge {
	const rawTicket = typeof params.ticketCode === "string" ? params.ticketCode.trim() : "";
	if (rawTicket) {
		return { label: "Талон", value: rawTicket };
	}

	const rawVisit =
		params.visitNumber !== undefined && params.visitNumber !== null
			? String(params.visitNumber).trim()
			: "";
	if (rawVisit) {
		const normalizedVisit = rawVisit.startsWith("№") ? rawVisit : `№${rawVisit}`;
		return { label: "Визит", value: normalizedVisit };
	}

	return {
		label: "Очередь",
		value: maskPatientName(params.patientName),
	};
}


/**
 * Преобразует ФИО врача в компактный клинический формат: "Зубов А. В."
 */
export function formatDoctorDisplay(fullName: string | null | undefined): string {
	if (!fullName || typeof fullName !== "string") return "Дежурный врач";
	const clean = fullName.trim();
	if (!clean) return "Дежурный врач";

	// Если уже содержит сокращенный префикс
	const withoutPrefix = clean.replace(/^(д-р|доктор|врач)\s+/i, "");
	const parts = withoutPrefix.split(/\s+/).filter(Boolean);

	if (parts.length === 0) return "Дежурный врач";
	if (parts.length === 1) return parts[0] ?? "Дежурный врач";

	const surname = parts[0] ?? "";
	const p1 = parts[1]?.[0] ? `${parts[1][0].toUpperCase()}.` : "";
	const p2 = parts[2]?.[0] ? ` ${parts[2][0].toUpperCase()}.` : "";

	return `${surname} ${p1}${p2}`.trim();
}

/**
 * Разделяет название кресла ("Кабинет 1 (Терапия)") на номер кабинета и профиль приёма,
 * исключая противоречие вроде "Кабинет №2 / Кабинет 1 (Терапия)".
 */
export function resolveCabinetMeta(
	chairName: string | undefined,
	rowIndex: number,
): { readonly cabinetNumber: string; readonly cabinetName: string } {
	const raw = typeof chairName === "string" ? chairName.trim() : "";
	if (!raw) {
		return {
			cabinetNumber: `Кабинет №${rowIndex + 1}`,
			cabinetName: "Терапевтический приём",
		};
	}
	const parenMatch = /^(.+?)\s*\(([^)]+)\)\s*$/.exec(raw);
	if (parenMatch) {
		return {
			cabinetNumber: (parenMatch[1] ?? raw).trim(),
			cabinetName: (parenMatch[2] ?? "Терапевтический приём").trim(),
		};
	}
	return {
		cabinetNumber: raw,
		cabinetName: "Стоматологический приём",
	};
}
