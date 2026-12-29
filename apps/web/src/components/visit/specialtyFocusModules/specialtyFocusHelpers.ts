import { getClinicWallClockParts, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";

export const SPECIALTY_DICTIONARY: Record<string, string> = {
	therapy: "Терапия",
	surgery: "Хирургия",
	orthopedics: "Ортопедия",
	orthodontics: "Ортодонтия",
	pediatric: "Детство",
	children: "Детство",
	periodontics: "Пародонтология",
	hygiene: "Гигиена",
	implants: "Имплантация",
	diagnostics: "Диагностика",
};

export function computePatientAgeYears(
	activePatient?: { birthDate?: string | Date | null | undefined; age?: number | string | null | undefined } | null | undefined,
	clinicTimezone?: string | null,
	referenceDate?: Date | string,
): number | undefined {
	if (activePatient?.birthDate) {
		const tz = resolveClinicTimeZone(clinicTimezone);
		const rawNow = referenceDate !== undefined ? new Date(referenceDate) : new Date();
		const safeNow = Number.isNaN(rawNow.getTime()) ? new Date() : rawNow;
		const nowParts = getClinicWallClockParts(safeNow, tz);

		let birthYear: number | null = null;
		let birthMonth: number | null = null;
		let birthDay: number | null = null;

		if (typeof activePatient.birthDate === "string") {
			const trimmed = activePatient.birthDate.trim();
			const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
			const ru = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(trimmed);
			if (ymd) {
				birthYear = Number.parseInt(ymd[1] ?? "", 10);
				birthMonth = Number.parseInt(ymd[2] ?? "", 10);
				birthDay = Number.parseInt(ymd[3] ?? "", 10);
			} else if (ru) {
				birthDay = Number.parseInt(ru[1] ?? "", 10);
				birthMonth = Number.parseInt(ru[2] ?? "", 10);
				birthYear = Number.parseInt(ru[3] ?? "", 10);
			}
		}

		if (birthYear === null || birthMonth === null || birthDay === null) {
			const birth = activePatient.birthDate instanceof Date
				? activePatient.birthDate
				: new Date(activePatient.birthDate);
			if (!Number.isNaN(birth.getTime())) {
				const birthParts = getClinicWallClockParts(birth, tz);
				birthYear = birthParts.year;
				birthMonth = birthParts.month;
				birthDay = birthParts.day;
			}
		}

		if (birthYear !== null && birthMonth !== null && birthDay !== null) {
			let age = nowParts.year - birthYear;
			if (nowParts.month < birthMonth || (nowParts.month === birthMonth && nowParts.day < birthDay)) {
				age--;
			}
			return age >= 0 ? age : undefined;
		}
	}
	if (typeof activePatient?.age === "number") return activePatient.age;
	if (typeof activePatient?.age === "string") {
		const parsed = Number.parseInt(activePatient.age, 10);
		if (!Number.isNaN(parsed)) return parsed;
	}
	return undefined;
}

export interface SpecialtyInvoiceServiceCandidate {
	readonly code804n?: string | undefined;
	readonly code?: string | undefined;
	readonly title?: string | undefined;
	readonly name?: string | undefined;
	readonly nameRu?: string | undefined;
	readonly priceRub?: number | undefined;
	readonly price?: number | undefined;
	readonly quantity?: number | undefined;
	readonly [key: string]: unknown;
}

export function formatInvoiceServices(
	services: unknown,
	activeTooth: number | null,
) {
	const list: unknown[] = Array.isArray(services) ? services : services ? [services] : [];
	return list
		.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
		.map((item) => {
			const resolvedPrice =
				typeof item.priceRub === "number" && Number.isFinite(item.priceRub) && item.priceRub >= 0
					? item.priceRub
					: typeof item.price === "number" && Number.isFinite(item.price) && item.price >= 0
						? item.price
						: undefined;
			return {
				code: typeof item.code804n === "string" ? item.code804n : typeof item.code === "string" ? item.code : "A16.07.002",
				title: typeof item.title === "string" ? item.title : typeof item.name === "string" ? item.name : typeof item.nameRu === "string" ? item.nameRu : "Стоматологическая услуга",
				...(resolvedPrice !== undefined ? { price: resolvedPrice } : {}),
				quantity: typeof item.quantity === "number" ? item.quantity : 1,
				toothCode: activeTooth ? String(activeTooth) : undefined,
			};
		});
}
