import type { VendorProfile } from "../types.js";

/**
 * MedLok (МедЛок) profile — warns about marketing exports with hashed PII.
 */
export const MEDLOK_PROFILE: VendorProfile = {
	code: "medlok",
	title: "МедЛок (MedLok)",
	note: "Выгрузка из МИС МедЛок (patients, doctors, appointments, medical_cards, services, payments). Внимание: маркетинговые выгрузки могут содержать хешированные телефоны — используйте полную выгрузку или API.",
	tableHints: {
		patient: ["patients", "medlok_patients"],
		doctor: ["doctors", "medlok_doctors"],
		service: ["services", "pricelist"],
		appointment: ["appointments", "schedule"],
		visit: ["medical_cards", "visits", "emr"],
		payment: ["payments", "bills"],
	},
	rules: {
		patient: [
			{ columns: ["patient_uid", "patient_id", "id"], targetField: "patient.externalId" },
			{ columns: ["card_number", "medcard_num"], targetField: "patient.cardNumber" },
			{ columns: ["fio", "full_name"], targetField: "patient.fullName" },
			{ columns: ["last_name", "surname"], targetField: "patient.lastName" },
			{ columns: ["first_name", "name"], targetField: "patient.firstName" },
			{ columns: ["middle_name", "patronymic"], targetField: "patient.middleName" },
			{ columns: ["birth_date", "dob"], targetField: "patient.birthDate" },
			{ columns: ["gender", "sex"], targetField: "patient.gender" },
			{ columns: ["phone_clean", "phone", "mobile"], targetField: "patient.phone" },
			{ columns: ["email"], targetField: "patient.email" },
			{ columns: ["snils"], targetField: "patient.snils" },
			{ columns: ["inn"], targetField: "patient.inn" },
			{ columns: ["passport"], targetField: "patient.passport" },
			{ columns: ["address"], targetField: "patient.address" },
			{ columns: ["comment", "notes"], targetField: "patient.notes" },
		],
		doctor: [
			{ columns: ["doctor_uid", "doctor_id", "id"], targetField: "doctor.externalId" },
			{ columns: ["doctor_fio", "full_name", "fio"], targetField: "doctor.fullName" },
			{ columns: ["specialty"], targetField: "doctor.specialty" },
			{ columns: ["phone"], targetField: "doctor.phone" },
		],
		service: [
			{ columns: ["service_id", "id"], targetField: "service.externalId" },
			{ columns: ["code", "sku"], targetField: "service.code" },
			{ columns: ["code_804n"], targetField: "service.code804n" },
			{ columns: ["title", "name"], targetField: "service.name" },
			{ columns: ["price", "cost"], targetField: "service.priceRub" },
		],
		appointment: [
			{ columns: ["appointment_id", "id"], targetField: "appointment.externalId" },
			{ columns: ["patient_uid", "patient_id"], targetField: "appointment.patientRef" },
			{ columns: ["doctor_uid", "doctor_id"], targetField: "appointment.doctorRef" },
			{ columns: ["start_at", "date_start"], targetField: "appointment.startsAt" },
			{ columns: ["end_at", "date_end"], targetField: "appointment.endsAt" },
			{ columns: ["status"], targetField: "appointment.status" },
			{ columns: ["comment"], targetField: "appointment.comment" },
		],
		visit: [
			{ columns: ["card_id", "visit_id", "id"], targetField: "visit.externalId" },
			{ columns: ["patient_uid", "patient_id"], targetField: "visit.patientRef" },
			{ columns: ["visit_date", "created_at"], targetField: "visit.date" },
			{ columns: ["complaints"], targetField: "visit.complaint" },
			{ columns: ["diagnosis", "icd10"], targetField: "visit.diagnosis" },
			{ columns: ["treatment", "recommendations"], targetField: "visit.doctorSummary" },
		],
		payment: [
			{ columns: ["payment_id", "id"], targetField: "payment.externalId" },
			{ columns: ["patient_uid", "patient_id"], targetField: "payment.patientRef" },
			{ columns: ["amount", "total"], targetField: "payment.amountRub" },
			{ columns: ["payment_method", "method"], targetField: "payment.method" },
			{ columns: ["paid_at"], targetField: "payment.paidAt" },
			{ columns: ["comment"], targetField: "payment.note" },
		],
	},
};

/**
 * ArchiMed+ (АрхиМед+) profile — Firebird (PATIENTS, DOCTORS, VISITS, TALONS, SERVICES, BILLS, PAYMENTS, DICOMDB.FDB).
 */
export const ARCHIMED_PROFILE: VendorProfile = {
	code: "archimed",
	title: "ArchiMed+",
	note: "Выгрузка из МИС ArchiMed+ (Firebird / WIN1251 / XLSX): PATIENTS, DOCTORS, VISITS, TALONS, SERVICES, BILLS, PAYMENTS, DICOMDB.FDB.",
	tableHints: {
		patient: ["patients", "archimed_patients"],
		doctor: ["doctors", "vrachi"],
		service: ["services", "price", "uslugi"],
		appointment: ["talons", "schedule", "raspis"],
		visit: ["visits", "priem", "emk"],
		payment: ["payments", "bills", "oplata"],
		tooth_state: ["odontogram", "formula", "teeth"],
	},
	rules: {
		patient: [
			{ columns: ["PAT_ID", "PATIENT_ID", "ID"], targetField: "patient.externalId" },
			{ columns: ["KARTA", "CARD_NO", "NOMER_KARTY"], targetField: "patient.cardNumber" },
			{ columns: ["FIO", "FULLNAME"], targetField: "patient.fullName" },
			{ columns: ["FAM", "SURNAME", "FAMILIA"], targetField: "patient.lastName" },
			{ columns: ["NAME", "IM", "FIRSTNAME"], targetField: "patient.firstName" },
			{ columns: ["OTCH", "MIDDLENAME"], targetField: "patient.middleName" },
			{ columns: ["DR", "BIRTHDATE", "BDATE"], targetField: "patient.birthDate" },
			{ columns: ["POL", "SEX"], targetField: "patient.gender" },
			{ columns: ["PHONE", "TEL", "MOB_TEL"], targetField: "patient.phone" },
			{ columns: ["EMAIL"], targetField: "patient.email" },
			{ columns: ["ADRES", "ADDRESS"], targetField: "patient.address" },
			{ columns: ["SNILS"], targetField: "patient.snils" },
			{ columns: ["INN"], targetField: "patient.inn" },
			{ columns: ["PASSPORT"], targetField: "patient.passport" },
			{ columns: ["PRIMECH", "NOTE"], targetField: "patient.notes" },
		],
		doctor: [
			{ columns: ["DOC_ID", "DOCTOR_ID", "ID"], targetField: "doctor.externalId" },
			{ columns: ["DOC_FIO", "FIO"], targetField: "doctor.fullName" },
			{ columns: ["SPEC", "SPECIALTY"], targetField: "doctor.specialty" },
		],
		service: [
			{ columns: ["SERV_ID", "ID"], targetField: "service.externalId" },
			{ columns: ["KOD", "CODE"], targetField: "service.code" },
			{ columns: ["CODE_804N"], targetField: "service.code804n" },
			{ columns: ["SERV_NAME", "NAME"], targetField: "service.name" },
			{ columns: ["PRICE", "CENA"], targetField: "service.priceRub" },
		],
		appointment: [
			{ columns: ["TALON_ID", "ID"], targetField: "appointment.externalId" },
			{ columns: ["PAT_ID", "PATIENT_ID"], targetField: "appointment.patientRef" },
			{ columns: ["DOC_ID", "DOCTOR_ID"], targetField: "appointment.doctorRef" },
			{ columns: ["DT_START", "DATE_PRIEM"], targetField: "appointment.startsAt" },
			{ columns: ["DT_END"], targetField: "appointment.endsAt" },
			{ columns: ["STATUS"], targetField: "appointment.status" },
		],
		visit: [
			{ columns: ["VISIT_ID", "ID"], targetField: "visit.externalId" },
			{ columns: ["PAT_ID", "PATIENT_ID"], targetField: "visit.patientRef" },
			{ columns: ["VISIT_DATE", "DATE_V"], targetField: "visit.date" },
			{ columns: ["DIAGNOZ", "DIAG"], targetField: "visit.diagnosis" },
			{ columns: ["PROTOKOL", "NOTE"], targetField: "visit.doctorSummary" },
		],
		payment: [
			{ columns: ["PAY_ID", "ID"], targetField: "payment.externalId" },
			{ columns: ["PAT_ID", "PATIENT_ID"], targetField: "payment.patientRef" },
			{ columns: ["BILL_ID"], targetField: "payment.invoiceExternalId" },
			{ columns: ["SUMMA", "AMOUNT"], targetField: "payment.amountRub" },
			{ columns: ["VID_OPL", "METHOD"], targetField: "payment.method" },
			{ columns: ["PAY_DATE", "DATE_OPL"], targetField: "payment.paidAt" },
		],
		tooth_state: [
			{ columns: ["PAT_ID", "PATIENT_ID"], targetField: "toothState.patientRef" },
			{ columns: ["ZUB", "TOOTH"], targetField: "toothState.toothCode" },
			{ columns: ["STATUS", "STATE"], targetField: "toothState.condition" },
			{ columns: ["FORMULA"], targetField: "toothState.formulaBlob" },
		],
	},
};
