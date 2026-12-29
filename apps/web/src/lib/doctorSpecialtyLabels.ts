/**
 * doctorSpecialtyLabels.ts — Единый SSOT-форматтер специальностей врача для клиентского UI.
 * Переиспользует `SPECIALTY_LABELS` из каталога прайс-листа, не допуская утечки
 * сырых английских кодов (`general_dentist`, `therapist`, `unknown_code`) и фантомных фолбэков.
 */

import { SPECIALTY_LABELS } from "../components/catalog/pricelist/presets/constants";

export function formatBookingDoctorSpecialtyRu(
	raw: string | null | undefined,
): string {
	const trimmed = raw?.trim() ?? "";
	if (!trimmed) return "";
	const normalized = trimmed.toLowerCase();
	if (Object.prototype.hasOwnProperty.call(SPECIALTY_LABELS, normalized)) {
		return SPECIALTY_LABELS[normalized as keyof typeof SPECIALTY_LABELS];
	}
	switch (normalized) {
		case "therapy":
			return SPECIALTY_LABELS.therapist;
		case "surgery":
			return SPECIALTY_LABELS.surgeon;
		case "orthopedics":
			return SPECIALTY_LABELS.orthopedist;
		case "orthodontics":
			return SPECIALTY_LABELS.orthodontist;
		case "hygiene":
			return SPECIALTY_LABELS.hygienist;
		case "pediatrics":
			return SPECIALTY_LABELS.pediatric;
		case "periodontist":
		case "periodontology":
			return "Стоматолог-пародонтолог";
		case "implantologist":
		case "implantology":
			return "Хирург-имплантолог";
		case "universal":
		case "general_dentist":
			return "Врач общей практики / универсал";
		default:
			return /^[a-z0-9_-]+$/.test(normalized) ? "" : trimmed;
	}
}
