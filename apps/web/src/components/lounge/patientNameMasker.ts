/**
 * patientNameMasker.ts — Строгое обезличивание ПДн по 152-ФЗ / 323-ФЗ для публичного табло холла.
 * Делегирует в единый серверно-клиентский SSOT `@dental/shared` (`loungePrivacy.ts`).
 */

export {
	type LoungeTicketBadge,
	maskLoungePatientName as maskPatientName,
	resolveLoungeTicketDisplay as resolveBillboardPatientDisplay,
	formatLoungeDoctorDisplay as formatDoctorDisplay,
	resolveLoungeCabinetMeta as resolveCabinetMeta,
} from "@dental/shared";
