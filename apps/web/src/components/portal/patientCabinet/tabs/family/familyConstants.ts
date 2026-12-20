import type { PatientCabinetFamilyMember } from "../../patientCabinetEngine";
import { formatPortalCalendarDate, getPortalClinicTodayYmd } from "../../patientCabinetEngine";

export const RELATIONSHIP_OPTIONS: readonly string[] = [
	"Супруга",
	"Супруг",
	"Сын",
	"Дочь",
	"Родитель",
	"Другой родственник",
];

export const DEFAULT_FAMILY_MEMBERS: readonly PatientCabinetFamilyMember[] = [
	{
		id: "fam-member-spouse",
		fullName: "Воронова Екатерина Павловна",
		relationshipRu: "Супруга",
		birthDate: "1987-03-22",
		phone: "+7 (999) 765-43-21",
		cardNumber: "К-8843",
		avatarInitials: "ЕВ",
		allowSpendFamilyBalance: true,
		allowBooking: true,
		nextAppointmentDateIso: "2026-12-12",
		nextAppointmentTimeRu: "14:00",
		nextAppointmentTitleRu: "Профессиональная гигиена и AirFlow",
		nextAppointmentDoctor: "Д-р Лебедева Е. М.",
	},
	{
		id: "fam-member-child",
		fullName: "Воронов Михаил Алексеевич",
		relationshipRu: "Сын",
		birthDate: "2016-08-10",
		cardNumber: "К-8844",
		avatarInitials: "МВ",
		allowSpendFamilyBalance: true,
		allowBooking: true,
		nextAppointmentDateIso: "2026-12-18",
		nextAppointmentTimeRu: "11:30",
		nextAppointmentTitleRu: "Детский профилактический осмотр",
		nextAppointmentDoctor: "Д-р Васильева Т. А.",
	},
];

export function calculateAge(birthDate?: string, clinicTimezone?: string): number | null {
	if (!birthDate) return null;
	const birthYmd = formatPortalCalendarDate(birthDate, clinicTimezone);
	const birthParts = birthYmd.split("-").map(Number);
	if (birthParts.length !== 3 || birthParts.some((n) => !Number.isFinite(n))) return null;
	const [bYear, bMonth, bDay] = birthParts;
	const todayParts = getPortalClinicTodayYmd(clinicTimezone).split("-").map(Number);
	const [nowYear, nowMonth, nowDay] = todayParts;
	if (
		bYear === undefined ||
		bMonth === undefined ||
		bDay === undefined ||
		nowYear === undefined ||
		nowMonth === undefined ||
		nowDay === undefined
	) {
		return null;
	}
	let age = nowYear - bYear;
	const m = nowMonth - bMonth;
	if (m < 0 || (m === 0 && nowDay < bDay)) {
		age--;
	}
	return age > 0 ? age : null;
}
