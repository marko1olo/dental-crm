import type { IcuParams } from "@dental/shared/intl";
import { getClinicYear } from "@dental/shared/time/clinicTime";
import type { I18nKey, SupportedUiLocale } from "../../i18n/types.js";

/**
 * Resolves a localized string using `t` / `tPatient`, falling back cleanly to
 * the canonical Russian string if the lazy locale chunk is still loading in SSR/sync tests.
 */
export function resolvePrintI18nText(
	translateFn: (key: I18nKey, params?: IcuParams) => string,
	key: I18nKey,
	fallbackRu: string,
	params?: IcuParams,
): string {
	const translated = translateFn(key, params);
	return translated === key ? fallbackRu : translated;
}

export interface LocalizedA4BodyParams {
	readonly clinicName: string;
	readonly patientName: string;
	readonly birthDate: string;
	readonly doctorName: string;
	readonly taxYear?: number | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly referenceDate?: Date | string | undefined;
}

/**
 * Projects Russian clinical document studio templates onto the selected patient
 * print locale (`en-US`, `ar-AE`, `de-DE`, `es-ES`, `kk-KZ`, `uz-Latn-UZ`) so the A4 body
 * never mixes Russian legal boilerplate with Arabic/English headers and footers.
 */
export function buildLocalizedA4DocumentBodyLines(
	translatePatient: (key: I18nKey, params?: IcuParams) => string,
	patientLocale: SupportedUiLocale,
	rawRussianText: string,
	params: LocalizedA4BodyParams,
): readonly string[] | null {
	if (patientLocale === "ru-RU") return null;

	const upper = rawRussianText.toUpperCase();
	const safeClinic = params.clinicName.trim() || "____________________";
	const safePatient = params.patientName.trim() || "____________________";
	const safeBirth = params.birthDate.trim() || "____.__.__";
	const safeDoctor = params.doctorName.trim() || "____________________";

	if (upper.includes("ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ")) {
		let titleKey: I18nKey = "print.consentTitleTherapy";
		let descKey: I18nKey = "print.consentTherapyDesc";
		let risksKey: I18nKey = "print.consentTherapyRisks";
		if (upper.includes("ХИРУРГИЧЕСКОЕ ЛЕЧЕНИЕ")) {
			titleKey = "print.consentTitleSurgery";
			descKey = "print.consentSurgeryDesc";
			risksKey = "print.consentSurgeryRisks";
		} else if (upper.includes("ИМПЛАНТАЦИ")) {
			titleKey = "print.consentTitleImplant";
			descKey = "print.consentImplantDesc";
			risksKey = "print.consentImplantRisks";
		} else if (upper.includes("ОРТОПЕДИЧЕСКОЕ")) {
			titleKey = "print.consentTitleOrthopedics";
			descKey = "print.consentOrthopedicsDesc";
			risksKey = "print.consentOrthopedicsRisks";
		} else if (upper.includes("ОБЕЗБОЛИВАНИЕ")) {
			titleKey = "print.consentTitleAnesthesia";
			descKey = "print.consentAnesthesiaDesc";
			risksKey = "print.consentAnesthesiaRisks";
		}

		return [
			translatePatient(titleKey),
			`${translatePatient("print.consentRecordPrefix")} ${safePatient}`,
			"",
			translatePatient("print.consentDeclaration", {
				patient: safePatient,
				birthDate: safeBirth,
				clinic: safeClinic,
				doctor: safeDoctor,
			}),
			"",
			translatePatient("print.consentSection1Title"),
			translatePatient(descKey),
			"",
			translatePatient("print.consentSection2Title"),
			translatePatient(risksKey),
			"",
			translatePatient("print.consentSection3Title"),
			translatePatient("print.consentObligations"),
		];
	}

	if (upper.includes("ПЕРВИЧНОГО ПРИЁМА") || upper.includes("ПЕРВИЧНОГО ПРИЕМА")) {
		return [
			translatePatient("print.intakePackageTitle"),
			"",
			translatePatient("print.intakeDeclaration", {
				clinic: safeClinic,
				patient: safePatient,
				birthDate: safeBirth,
			}),
			"",
			translatePatient("print.consentSection3Title"),
			translatePatient("print.consentObligations"),
		];
	}

	if (upper.includes("НАЛОГОВОГО") || upper.includes("ОПЛАТЕ МЕДИЦИНСКИХ УСЛУГ")) {
		return [
			translatePatient("print.taxCertTitle"),
			`${translatePatient("print.patientLabel")}: ${safePatient}`,
			"",
			translatePatient("print.taxCertNoPayments", {
				year: String(params.taxYear ?? getClinicYear(params.clinicTimezone, params.referenceDate)),
			}),
		];
	}

	return [
		translatePatient("print.cardExtractTitle"),
		`${translatePatient("print.patientLabel")}: ${safePatient}`,
		"",
		translatePatient("print.cardExtractSummary"),
	];
}
