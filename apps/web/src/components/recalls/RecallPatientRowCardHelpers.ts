import { formatInClinicTz, normalizeDateOnlyString, resolveClinicTimeZone } from "@dental/shared";

const YMD_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function getRecommendedProcedureTitle(cycleType: string): string {
	switch (cycleType) {
		case "implant_monitoring":
		case "prosthetic_check":
			return "Контроль имплантов и ортопедии";
		case "orthodontic_braces":
		case "orthodontic_aligners":
		case "orthodontic_retention":
			return "Ортодонтический контроль и активация";
		case "periodontal_maintenance":
			return "Пародонтологический осмотр и гигиена";
		case "pediatric_fluoridation":
			return "Детский профилактический осмотр";
		case "endodontic_check":
			return "Рентген-контроль эндодонтии";
		default:
			return "Плановая гигиена и осмотр (6 мес.)";
	}
}

export function formatVisitDate(
	dateStr?: string,
	clinicTimezone?: string | null | undefined,
): string {
	if (!dateStr) return "не указан";
	const trimmed = dateStr.trim();
	if (!trimmed) return "не указан";
	if (YMD_ONLY_RE.test(trimmed)) {
		const ymd = normalizeDateOnlyString(trimmed);
		if (!ymd) return dateStr;
		const [y = "", m = "", d = ""] = ymd.split("-");
		return `${d}.${m}.${y}`;
	}
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return dateStr;
	return formatInClinicTz(parsed, resolveClinicTimeZone(clinicTimezone), "DD.MM.YYYY");
}
