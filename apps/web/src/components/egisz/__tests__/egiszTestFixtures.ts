/**
 * egiszTestFixtures.ts
 *
 * Тестовые фикстуры и генераторы подписей ГОСТ Р 34.10-2012 для unit-тестов ЕГИСЗ РЭМД.
 * Вынесены из боевого кода (Мандаты 8k, 8s: Zero Mocks в продакшене).
 */

import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import type {
	EgiszClinicInfo,
	EgiszDentalCdaPayload,
	EgiszDoctorInfo,
	EgiszPatientInfo,
	FnsTaxCertificatePayload,
	GostSignatureInfo,
} from "../egiszRemdEngine.js";
import { EGISZ_REMD_OIDS } from "../egiszRemdEngine.js";
import type { RemdDocumentRecord } from "../egiszJournalData.js";

const FIXTURE_TODAY_YMD = getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE);
const FIXTURE_YEAR = Number.parseInt(FIXTURE_TODAY_YMD.slice(0, 4), 10);

export const DEFAULT_EGISZ_CLINIC_PRESET: EgiszClinicInfo = {
	clinicName: 'ООО "Стоматологический Центр ДЕНТЕ Премиум"',
	clinicOid: "1.2.643.5.1.13.13.12.2.77.10425",
	clinicOgrn: "1157746123457",
	clinicInn: "",
	clinicKpp: "",
	clinicAddress: "",
	clinicPhone: "",
	clinicEmail: "info@dente-clinic.ru",
	chiefDoctorName: "Смирнова Елена Викторовна",
	chiefDoctorSnils: "123-456-789 64",
};

export const DEFAULT_EGISZ_DOCTOR_PRESET: EgiszDoctorInfo = {
	doctorFullName: "Иванов Сергей Павлович",
	doctorSnils: "123-456-789 64",
	doctorPosition: "Врач-стоматолог-терапевт",
	doctorPositionCode: "71",
	doctorPhone: "+7 (926) 555-12-34",
	doctorEmail: "dr.ivanov@dente-clinic.ru",
};

export const SAMPLE_043U_PATIENT_PRESET: EgiszPatientInfo = {
	patientId: "PAT-043-8942",
	cardNumber: `043-${FIXTURE_YEAR}/184`,
	patientFullName: "Соколова Анна Владимировна",
	patientSnils: "112-233-445 95",
	patientBirthDate: "1988-06-14",
	patientGender: "female",
	patientPolisOms: "1658493021948572",
	patientPassport: "4512 894512",
	patientAddress: "119049, г. Москва, Ленинский проспект, д. 24, кв. 86",
	patientPhone: "+7 (903) 123-45-67",
	patientEmail: "anna.sokolova@gmail.com",
};

export const SAMPLE_DENTAL_SEMD_105_PRESET: EgiszDentalCdaPayload = {
	docTypeCode: "105",
	documentUuid: "DOC-105-2026-08419",
	documentVersion: 1,
	encounterDate: "2026-08-28T10:30:00+03:00",
	clinic: DEFAULT_EGISZ_CLINIC_PRESET,
	doctor: DEFAULT_EGISZ_DOCTOR_PRESET,
	patient: SAMPLE_043U_PATIENT_PRESET,
	complaints: "Жалобы на кратковременные боли от холодного и кислого в зубе 46, застревание волокнистой пищи.",
	anamnesisMorbi: "Появление болей отмечает около двух недель назад. Ранее зуб 46 не лечился.",
	anamnesisVitae: "Соматический анамнез не отягощен. Аллергия на медикаменты отрицается.",
	toothStates: {
		18: "Healthy", 17: "Healthy", 16: "Filling", 15: "Healthy", 14: "Healthy", 13: "Healthy", 12: "Healthy", 11: "Healthy",
		21: "Healthy", 22: "Healthy", 23: "Healthy", 24: "Healthy", 25: "Healthy", 26: "Crown", 27: "Healthy", 28: "Healthy",
		48: "Healthy", 47: "Healthy", 46: "Caries", 45: "Healthy", 44: "Healthy", 43: "Healthy", 42: "Healthy", 41: "Healthy",
		31: "Healthy", 32: "Healthy", 33: "Healthy", 34: "Healthy", 35: "Healthy", 36: "Filling", 37: "Healthy", 38: "Healthy",
	},
	toothSurfaces: {
		46: ["O", "D"],
		16: ["O"],
		36: ["O", "M"],
	},
	diagnoses: [
		{
			icd10Code: "K02.1",
			icd10Name: "Кариес дентина (глубокий кариес)",
			isPrimary: true,
			tooth: 46,
			surfaces: ["O", "D"],
			clinicalDescription: "Кариозная полость средней глубины на жевательно-дистальной поверхности зуба 46, зондирование болезненно по эмалево-дентинной границе.",
		},
	],
	procedures: [
		{
			code: "B01.065.001",
			name: "Прием (осмотр, консультация) врача-стоматолога-терапевта первичный",
			tooth: 46,
			quantity: 1,
		},
		{
			code: "A16.07.002.002",
			name: "Восстановление зуба пломбой II класс по Блэку с использованием светоотверждаемых композитов",
			tooth: 46,
			surfaces: ["O", "D"],
			quantity: 1,
		},
	],
	treatmentProtocolDescription: "Проведена инфильтрационная анестезия. Препарирование кариозной полости зуба 46, медикаментозная обработка 2% р-ром хлоргексидина, адгезивный протокол и послойная композитная реставрация.",
	recommendations: "Соблюдение гигиены полости рта, щадящий режим жевания на зубе 46 в течение 2 часов. Контрольный осмотр через 6 месяцев.",
	nextVisitDate: "2027-02-28",
};

export const SAMPLE_FNS_TAX_1151156_PRESET: FnsTaxCertificatePayload = {
	documentNumber: `СПР-${FIXTURE_YEAR}/0412`,
	documentDate: FIXTURE_TODAY_YMD,
	taxYear: FIXTURE_YEAR,
	clinic: {
		name: 'ООО "Стоматологический Центр ДЕНТЕ Премиум"',
		inn: "",
		kpp: "",
		ogrn: "1157746123457",
		phone: "",
		email: "buh@dente-clinic.ru",
	},
	taxpayer: {
		fullName: "Соколов Владимир Николаевич",
		inn: "772412345678",
		snils: "123-456-789 64",
		birthDate: "1985-04-12",
		docTypeCode: "21",
		docSeriesNumber: "4515 892341",
	},
	patient: {
		fullName: "Соколова Анна Владимировна",
		snils: "123-456-789 64",
		birthDate: "2010-06-14",
		relationshipCode: "4",
		relationshipName: "Ребенок / Подопечный",
	},
	payments: [
		{
			id: "PAY-01",
			date: `${FIXTURE_YEAR}-03-15`,
			serviceCode: "1",
			serviceDescription: "Терапевтическое лечение кариеса зуба 46 и профгигиена",
			amountKopecks: 1250000,
		},
		{
			id: "PAY-02",
			date: `${FIXTURE_YEAR}-06-20`,
			serviceCode: "2",
			serviceDescription: "Ортодонтическое лечение и установка брекет-системы (дорогостоящее)",
			amountKopecks: 8500050,
		},
	],
	signer: {
		fullName: "Смирнова Елена Викторовна",
		position: "Главный врач",
		snils: "123-456-789 64",
	},
};

export function createFixtureRemdRecord(
	overrides?: Partial<RemdDocumentRecord>,
): RemdDocumentRecord {
	return {
		id: "REMD-FIXTURE-001",
		documentUuid: "DOC-105-2026-FIXTURE",
		docTypeCode: "105",
		docTypeName: "Протокол консультации стоматолога (СЭМД 105)",
		createdAt: "2026-08-28T09:15:00+03:00",
		updatedAt: "2026-08-28T09:30:00+03:00",
		encounterDate: "2026-08-28",
		patient: {
			id: "PAT-FIXTURE",
			fullName: "Тестовый Пациент",
			birthDate: "1988-06-14",
			snils: "123-456-789 64",
			cardNumber: "К-2026/0841",
		},
		doctor: {
			id: "DOC-FIXTURE",
			fullName: "Тестовый Врач",
			snils: "123-456-789 64",
			position: "Врач-стоматолог-терапевт",
			specialty: "Стоматология терапевтическая",
		},
		clinic: {
			name: 'ООО "Стоматологический Центр ДЕНТЕ"',
			oid: "1.2.643.5.1.13.13.12.2.77.10425",
			ogrn: "1157746123457",
			inn: "",
		},
		status: "registered",
		...overrides,
	};
}

export function createMockGostSignature(
	doctorName: string,
	doctorSnils: string,
	clinicName: string
): GostSignatureInfo {
	const cleanSnils = doctorSnils.replace(/\D/g, "").padEnd(11, "0");
	const serialHex = `00E4A28B${cleanSnils.slice(0, 8).toUpperCase()}`;

	const mockBytes = `UKEP_GOST3410_2012_DOC_${cleanSnils}_FIXTURE`;
	const signatureBase64 =
		typeof btoa === "function"
			? btoa(mockBytes)
			: Buffer.from(mockBytes).toString("base64");

	const validFrom = "2026-01-01T00:00:00.000Z";
	const validTo = "2027-12-31T23:59:59.000Z";

	return {
		signatureBase64,
		certificateSerialNumber: serialHex,
		certificateSubject: `CN=${doctorName}, SNILS=${doctorSnils}, O=${clinicName}, C=RU`,
		certificateIssuer:
			"CN=Головной Удостоверяющий Центр Минцифры РФ (Квалифицированный), O=Минцифры России, C=RU",
		validFrom,
		validTo,
		signedAt: "2026-01-01T12:00:00.000Z",
		algorithmOid: EGISZ_REMD_OIDS.GOST_3410_2012_256,
		digestAlgorithmOid: EGISZ_REMD_OIDS.GOST_3411_2012_256,
		signatureValueHex: `A1B2C3D4E5F60718293A4B5C6D7E8F90${cleanSnils.padEnd(32, "0").slice(0, 32)}`.toUpperCase(),
	};
}

export function createMockMoGostSignature(
	clinicName: string,
	clinicOgrn: string
): GostSignatureInfo {
	const cleanOgrn = clinicOgrn.replace(/\D/g, "").padEnd(13, "0");
	const serialHex = `00B17F9A${cleanOgrn.slice(0, 8).toUpperCase()}`;

	const mockBytes = `UKEP_MO_GOST3410_2012_ORG_${cleanOgrn}_FIXTURE`;
	const signatureBase64 =
		typeof btoa === "function"
			? btoa(mockBytes)
			: Buffer.from(mockBytes).toString("base64");

	const validFrom = "2026-01-01T00:00:00.000Z";
	const validTo = "2027-12-31T23:59:59.000Z";

	return {
		signatureBase64,
		certificateSerialNumber: serialHex,
		certificateSubject: `O=${clinicName}, OGRN=${clinicOgrn}, C=RU`,
		certificateIssuer:
			"CN=УЦ ФНС России (Квалифицированный для юридических лиц), O=Федеральная налоговая служба, C=RU",
		validFrom,
		validTo,
		signedAt: "2026-01-01T12:00:00.000Z",
		algorithmOid: EGISZ_REMD_OIDS.GOST_3410_2012_256,
		digestAlgorithmOid: EGISZ_REMD_OIDS.GOST_3411_2012_256,
		signatureValueHex: `B2C3D4E5F60718293A4B5C6D7E8F90A1${cleanOgrn.padEnd(32, "0").slice(0, 32)}`.toUpperCase(),
	};
}
