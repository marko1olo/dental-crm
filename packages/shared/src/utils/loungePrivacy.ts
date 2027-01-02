/**
 * loungePrivacy.ts — Единый SSOT обезличивания ПДн (152-ФЗ / 323-ФЗ ст. 13) для ТВ-табло зоны ожидания.
 * Используется на сервере (ДО сериализации JSON) и на клиенте (повторная защита/демо).
 * Гарантирует отсутствие полных ФИО, телефонов, дат рождения и диагнозов в публичных экранах холла.
 */

export interface LoungeTicketBadge {
	readonly label: string;
	readonly value: string;
}

export type LoungeQueueStatus = "calling" | "in_treatment" | "waiting";

export interface LoungeQueueItemDto {
	readonly id: string;
	readonly cabinetNumber: string;
	readonly cabinetName: string;
	readonly doctorName: string;
	readonly doctorRole: string;
	readonly ticketCode?: string | undefined;
	readonly visitNumber?: string | number | undefined;
	readonly patientDisplay: string;
	readonly status: LoungeQueueStatus;
	readonly scheduledTime: string;
}

export interface LoungeQueueClinicMetaDto {
	readonly name: string | null;
	readonly phone: string | null;
	readonly guestWifiSsid: string | null;
	readonly timezone: string;
}

export interface LoungeQueueResponseDto {
	readonly clinic: LoungeQueueClinicMetaDto;
	readonly dateYmd: string;
	readonly items: readonly LoungeQueueItemDto[];
}

const DEFAULT_MASKED_PATIENT_LABEL = "Пациент";
const DEFAULT_DUTY_DOCTOR_LABEL = "Дежурный врач";

/**
 * Преобразует ФИО пациента в строго обезличенный формат: "И*** И. О." или "И*** А."
 * Никогда не выводит полную фамилию, имя или отчество на публичные экраны холла.
 */
export function maskLoungePatientName(fullName: string | null | undefined): string {
	if (!fullName || typeof fullName !== "string") return DEFAULT_MASKED_PATIENT_LABEL;
	const clean = fullName.trim();
	if (!clean) return DEFAULT_MASKED_PATIENT_LABEL;

	const parts = clean.split(/\s+/).filter(Boolean);
	if (parts.length === 0) return DEFAULT_MASKED_PATIENT_LABEL;

	const surnameRaw = parts[0];
	if (!surnameRaw) return DEFAULT_MASKED_PATIENT_LABEL;

	const firstChar = Array.from(surnameRaw)[0]?.toUpperCase();
	if (!firstChar) return DEFAULT_MASKED_PATIENT_LABEL;
	const maskedSurname = `${firstChar}***`;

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
export function resolveLoungeTicketDisplay(params: {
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
		value: maskLoungePatientName(params.patientName),
	};
}

/**
 * Преобразует ФИО врача в компактный клинический формат: "Зубов А. В."
 */
export function formatLoungeDoctorDisplay(fullName: string | null | undefined): string {
	if (!fullName || typeof fullName !== "string") return DEFAULT_DUTY_DOCTOR_LABEL;
	const clean = fullName.trim();
	if (!clean) return DEFAULT_DUTY_DOCTOR_LABEL;

	const withoutPrefix = clean.replace(/^(д-р|доктор|врач)\s+/i, "");
	const parts = withoutPrefix.split(/\s+/).filter(Boolean);

	const surname = parts[0];
	if (!surname) return DEFAULT_DUTY_DOCTOR_LABEL;
	if (parts.length === 1) return surname;

	const p1 = parts[1]?.[0] ? `${parts[1][0].toUpperCase()}.` : "";
	const p2 = parts[2]?.[0] ? ` ${parts[2][0].toUpperCase()}.` : "";

	return `${surname} ${p1}${p2}`.trim();
}

/**
 * Преобразует системную роль врача в понятную подпись для экрана зоны ожидания.
 */
export function formatLoungeDoctorRoleRu(role: string | null | undefined): string {
	switch ((role ?? "").trim().toLowerCase()) {
		case "":
		case "doctor":
			return "Врач-стоматолог";
		case "owner":
		case "head_doctor":
		case "chief_doctor":
		case "director":
			return "Главный врач";
		case "manager":
			return "Управляющий";
		case "accountant":
			return "Бухгалтер";
		case "senior_admin":
			return "Старший администратор";
		case "admin":
		case "administrator":
			return "Администратор";
		case "registrar":
			return "Регистратор";
		case "senior_nurse":
			return "Старшая медсестра";
		case "hygienist":
			return "Гигиенист";
		case "assistant":
			return "Ассистент";
		case "curator":
			return "Куратор лечения";
		case "marketer":
		case "marketing":
		case "smm":
			return "Маркетолог";
		case "lab_technician":
		case "dental_technician":
			return "Зубной техник";
		case "system_admin":
			return "Системный администратор";
		case "call_center":
		case "callcenter":
		case "operator":
		case "call_center_operator":
		case "network_callcenter":
			return "Оператор записи";
		default:
			return "Специалист";
	}
}

/**
 * Разделяет название кресла ("Кабинет 1 (Терапия)") на номер кабинета и профиль приёма,
 * исключая противоречие вроде "Кабинет №2 / Кабинет 1 (Терапия)".
 */
export function resolveLoungeCabinetMeta(
	chairName: string | null | undefined,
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
