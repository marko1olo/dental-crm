import type { Patient, A4ClinicRequisites, A4PatientRequisites } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
export type { A4ClinicRequisites, A4PatientRequisites };

function readStringField(source: unknown, key: string): string {
	if (!source || typeof source !== "object") return "";
	const val = Reflect.get(source, key);
	return typeof val === "string" ? val : "";
}

function readObjectField(source: unknown, key: string): object | null {
	if (!source || typeof source !== "object") return null;
	const val = Reflect.get(source, key);
	return val && typeof val === "object" ? val : null;
}

// D2: печатные реквизиты не имеют права молча превращать неизвестный пол
// (null/"other"/мусор) в "male". Известный пол проходит насквозь, остальное
// остаётся null — таблица паспорта покажет "—".
function readKnownGender(value: unknown): "male" | "female" | "other" | null {
	return value === "male" || value === "female" || value === "other" ? value : null;
}

export function buildA4TodayRu(clinicTimezone?: string | null): string {
	const candidateTz = clinicTimezone?.trim();
	const effectiveTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;
	const { day, month, year } = getClinicWallClockParts(new Date(), effectiveTz);
	const dayStr = String(day).padStart(2, "0");
	const months = [
		"января",
		"февраля",
		"марта",
		"апреля",
		"мая",
		"июня",
		"июля",
		"августа",
		"сентября",
		"октября",
		"ноября",
		"декабря",
	];
	const monthName = months[month - 1] ?? "";
	return `${dayStr} ${monthName} ${year}`;
}

export function buildA4ClinicRequisites(
	clinicProfileDraft?: Partial<A4ClinicRequisites> | Record<string, unknown> | null,
): A4ClinicRequisites {
	const getString = (key: string): string => readStringField(clinicProfileDraft, key);

	const clinicName =
		getString("clinicName") ||
		getString("name") ||
		"«________________________________________»";
	const legalName =
		getString("legalName") ||
		clinicName;
	const shortName = getString("shortName") || clinicName;

	return {
		name: clinicName,
		legalName,
		shortName,
		address:
			getString("legalAddress") ||
			getString("address") ||
			"________________________________________________________",
		actualAddress:
			getString("actualAddress") ||
			getString("address") ||
			"________________________________________________________",
		inn: getString("inn") || "____________",
		kpp: getString("kpp") || "_________",
		ogrn: getString("ogrn") || "_____________",
		licenseNumber:
			getString("medicalLicenseNumber") ||
			getString("licenseNumber") ||
			"ЛО-___-______",
		licenseDate:
			getString("medicalLicenseIssuedAt") || getString("licenseDate") || "«___» _________ _____ г.",
		licenseIssuer:
			getString("medicalLicenseIssuer") || "________________________________________________",
		phone: getString("phone") || "+7 (___) ___-__-__",
		email: getString("email") || "",
		bankName: getString("bankName") || "________________________",
		bik: getString("bik") || "_________",
		checkingAccount: getString("checkingAccount") || "____________________",
		correspondentAccount: getString("correspondentAccount") || "____________________",
		directorTitle: getString("directorTitle") || "Уполномоченное лицо",
		directorFullName: getString("directorFullName") || "____________________________________",
		city: getString("city") || "г. ____________",
	};
}

function isPreformattedA4PatientRequisites(
	patient: Patient | A4PatientRequisites | Partial<A4PatientRequisites> | null | undefined,
): patient is A4PatientRequisites {
	if (!patient || typeof patient !== "object") return false;
	if (typeof Reflect.get(patient, "fullName") !== "string") return false;
	return (
		"passportSeries" in patient ||
		"passportNumber" in patient ||
		"passportIssuedBy" in patient
	);
}

export function buildA4PatientRequisites(
	patient?: Patient | A4PatientRequisites | Partial<A4PatientRequisites> | null | undefined,
): A4PatientRequisites {
	if (isPreformattedA4PatientRequisites(patient)) {
		return {
			fullName: patient.fullName || "________________________________________",
			birthDate: patient.birthDate ?? "«___» _________ _____ г.",
			gender: readKnownGender(patient.gender),
			phone: patient.phone ?? "+7 (___) ___-__-__",
			passportSeries: patient.passportSeries ?? "____",
			passportNumber: patient.passportNumber ?? "______",
			passportIssuedBy: patient.passportIssuedBy ?? "________________________________________________",
			passportIssuedDate: patient.passportIssuedDate ?? "«___» _________ _____ г.",
			passportDepartmentCode: patient.passportDepartmentCode ?? "___-___",
			address: patient.address ?? "________________________________________________________",
			registrationAddress: patient.registrationAddress ?? patient.address ?? "________________________________________________________",
			snils: patient.snils ?? "___-___-___ __",
			omsPolis: patient.omsPolis ?? "____________________",
			cardNumber: patient.cardNumber ?? "МК-________",
		};
	}

	const admin = readObjectField(patient, "administrativeProfile");
	const getPString = (key: string): string => readStringField(patient, key);

	let passportSeries = "____";
	let passportNumber = "______";
	let passportIssuedBy = "________________________________________________";
	let passportIssuedDate = "«___» _________ _____ г.";
	let passportDepartmentCode = "___-___";

	const pass = readObjectField(admin, "passport");
	if (pass) {
		const series = readStringField(pass, "series");
		const number = readStringField(pass, "number");
		const issuedBy = readStringField(pass, "issuedBy");
		const issuedDate = readStringField(pass, "issuedDate");
		const departmentCode = readStringField(pass, "departmentCode");
		if (series) passportSeries = series;
		if (number) passportNumber = number;
		if (issuedBy) passportIssuedBy = issuedBy;
		if (issuedDate) {
			passportIssuedDate = new Date(issuedDate).toLocaleDateString("ru-RU");
		}
		if (departmentCode) passportDepartmentCode = departmentCode;
	}

	const regAddr =
		readStringField(admin, "registrationAddress") ||
		getPString("address") ||
		"________________________________________________________";

	const snilsVal =
		readStringField(admin, "snils") ||
		getPString("snils") ||
		"___-___-___ __";

	const omsVal =
		readStringField(admin, "insurancePolicyNumber") ||
		getPString("omsPolis") ||
		"____________________";

	const cardNum = getPString("medicalCardNumber") || getPString("cardNumber") || "МК-________";
	const rawBirthDate = getPString("birthDate");
	const rawGender =
		readKnownGender(getPString("gender")) ??
		readKnownGender(readStringField(admin, "gender"));

	return {
		fullName: getPString("fullName") || "________________________________________",
		birthDate: rawBirthDate
			? (isNaN(new Date(rawBirthDate).getTime()) ? rawBirthDate : new Date(rawBirthDate).toLocaleDateString("ru-RU"))
			: "«___» _________ _____ г.",
		gender: rawGender,
		phone: getPString("phone") || "+7 (___) ___-__-__",
		passportSeries,
		passportNumber,
		passportIssuedBy,
		passportIssuedDate,
		passportDepartmentCode,
		address: getPString("address") || regAddr,
		registrationAddress: regAddr,
		snils: snilsVal,
		omsPolis: omsVal,
		cardNumber: cardNum,
	};
}
