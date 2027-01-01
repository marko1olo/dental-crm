import { calculatePatientAgeInTimeZone } from "@dental/shared";
import type { PatientCabinetFamilyMember } from "../../patientCabinetEngine";
import { resolvePortalClinicTimeZone } from "../../patientCabinetEngine";

export const RELATIONSHIP_KIND_OPTIONS: readonly { readonly value: string; readonly label: string }[] = [
	{ value: "spouse", label: "Супруг(а)" },
	{ value: "child", label: "Ребёнок" },
	{ value: "parent", label: "Родитель" },
	{ value: "sibling", label: "Брат / сестра" },
	{ value: "guardian", label: "Опекун" },
	{ value: "other", label: "Другой родственник" },
];

export const RELATIONSHIP_OPTIONS: readonly string[] = RELATIONSHIP_KIND_OPTIONS.map((opt) => opt.label);

export function relationshipLabelFromKind(value: string): string {
	const found = RELATIONSHIP_KIND_OPTIONS.find((opt) => opt.value === value || opt.label === value);
	return found ? found.label : value;
}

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
		nextAppointmentTitleRu: "Профессиональная гигиена и воздушно-абразивная чистка",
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
	const age = calculatePatientAgeInTimeZone(
		birthDate,
		new Date(),
		resolvePortalClinicTimeZone(clinicTimezone),
	);
	return age !== null && age > 0 ? age : null;
}
