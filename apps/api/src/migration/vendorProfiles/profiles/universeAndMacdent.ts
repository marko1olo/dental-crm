import type { VendorProfile } from "../types.js";

/**
 * Universe-Дента & MacDent profiles.
 */
export const UNIVERSE_DENTA_PROFILE: VendorProfile = {
	code: "universe_denta",
	title: "Universe-Дента",
	note: "Выгрузка из Universe-Дента (XLSX/CSV/Firebird): clients, masters, visits, records, services, payments, goods, tooth_map.",
	tableHints: {
		patient: ["clients", "pacients"],
		doctor: ["masters", "doctors"],
		service: ["services", "goods", "price"],
		appointment: ["records", "schedule"],
		visit: ["visits"],
		payment: ["payments", "kassa"],
		tooth_state: ["tooth_map", "odontogram"],
	},
	rules: {
		patient: [
			{ columns: ["client_id", "id"], targetField: "patient.externalId" },
			{ columns: ["card_no", "card_number"], targetField: "patient.cardNumber" },
			{ columns: ["fio", "full_name"], targetField: "patient.fullName" },
			{ columns: ["fam", "last_name"], targetField: "patient.lastName" },
			{ columns: ["im", "first_name"], targetField: "patient.firstName" },
			{ columns: ["otch", "middle_name"], targetField: "patient.middleName" },
			{ columns: ["birthday", "birth_date"], targetField: "patient.birthDate" },
			{ columns: ["phone", "mobile"], targetField: "patient.phone" },
			{ columns: ["email"], targetField: "patient.email" },
			{ columns: ["deposit", "advance"], targetField: "patient.advanceBalanceKopecks" },
		],
		doctor: [
			{ columns: ["master_id", "doctor_id", "id"], targetField: "doctor.externalId" },
			{ columns: ["master_name", "fio"], targetField: "doctor.fullName" },
			{ columns: ["specialty"], targetField: "doctor.specialty" },
		],
		service: [
			{ columns: ["service_id", "good_id", "id"], targetField: "service.externalId" },
			{ columns: ["code", "art"], targetField: "service.code" },
			{ columns: ["name", "title"], targetField: "service.name" },
			{ columns: ["price"], targetField: "service.priceRub" },
		],
		appointment: [
			{ columns: ["record_id", "id"], targetField: "appointment.externalId" },
			{ columns: ["client_id"], targetField: "appointment.patientRef" },
			{ columns: ["master_id"], targetField: "appointment.doctorRef" },
			{ columns: ["start_time", "date"], targetField: "appointment.startsAt" },
			{ columns: ["status"], targetField: "appointment.status" },
		],
		payment: [
			{ columns: ["payment_id", "id"], targetField: "payment.externalId" },
			{ columns: ["client_id"], targetField: "payment.patientRef" },
			{ columns: ["summa", "amount"], targetField: "payment.amountRub" },
			{ columns: ["method"], targetField: "payment.method" },
			{ columns: ["paid_at", "date"], targetField: "payment.paidAt" },
		],
		tooth_state: [
			{ columns: ["client_id"], targetField: "toothState.patientRef" },
			{ columns: ["tooth"], targetField: "toothState.toothCode" },
			{ columns: ["status", "condition"], targetField: "toothState.condition" },
		],
	},
};

export const MACDENT_PROFILE: VendorProfile = {
	code: "macdent",
	title: "MacDent",
	note: "Выгрузка из MacDent (macdent.kz / macdent.ru API & XLSX): patients, doctors, appointments, treatment_plans, services, payments, tooth_chart.",
	tableHints: {
		patient: ["patients", "macdent_patients"],
		doctor: ["doctors", "staff"],
		service: ["services", "pricelist"],
		appointment: ["appointments", "schedule"],
		visit: ["visits", "treatment_plans"],
		payment: ["payments", "cashbox"],
		tooth_state: ["tooth_chart", "odontogram"],
	},
	rules: {
		patient: [
			{ columns: ["patient_id", "id"], targetField: "patient.externalId" },
			{ columns: ["card_number"], targetField: "patient.cardNumber" },
			{ columns: ["full_name", "fio"], targetField: "patient.fullName" },
			{ columns: ["last_name", "surname"], targetField: "patient.lastName" },
			{ columns: ["first_name", "name"], targetField: "patient.firstName" },
			{ columns: ["middle_name", "patronymic"], targetField: "patient.middleName" },
			{ columns: ["birth_date"], targetField: "patient.birthDate" },
			{ columns: ["phone"], targetField: "patient.phone" },
			{ columns: ["email"], targetField: "patient.email" },
			{ columns: ["balance", "advance"], targetField: "patient.advanceBalanceKopecks" },
			{ columns: ["debt"], targetField: "patient.debtBalanceKopecks" },
		],
		doctor: [
			{ columns: ["doctor_id", "id"], targetField: "doctor.externalId" },
			{ columns: ["name", "fio"], targetField: "doctor.fullName" },
			{ columns: ["specialty"], targetField: "doctor.specialty" },
		],
		service: [
			{ columns: ["service_id", "id"], targetField: "service.externalId" },
			{ columns: ["code"], targetField: "service.code" },
			{ columns: ["name", "title"], targetField: "service.name" },
			{ columns: ["price"], targetField: "service.priceRub" },
		],
		appointment: [
			{ columns: ["appointment_id", "id"], targetField: "appointment.externalId" },
			{ columns: ["patient_id"], targetField: "appointment.patientRef" },
			{ columns: ["doctor_id"], targetField: "appointment.doctorRef" },
			{ columns: ["start_at", "date"], targetField: "appointment.startsAt" },
			{ columns: ["status"], targetField: "appointment.status" },
		],
		payment: [
			{ columns: ["payment_id", "id"], targetField: "payment.externalId" },
			{ columns: ["patient_id"], targetField: "payment.patientRef" },
			{ columns: ["amount"], targetField: "payment.amountRub" },
			{ columns: ["method"], targetField: "payment.method" },
			{ columns: ["paid_at"], targetField: "payment.paidAt" },
		],
		tooth_state: [
			{ columns: ["patient_id"], targetField: "toothState.patientRef" },
			{ columns: ["tooth"], targetField: "toothState.toothCode" },
			{ columns: ["state", "condition"], targetField: "toothState.condition" },
		],
	},
};
