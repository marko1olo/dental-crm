import type { VendorProfile } from "../types.js";

/**
 * Клиника Онлайн (Klinika Online) & SQNS profiles.
 */
export const KLINIKA_ONLINE_PROFILE: VendorProfile = {
	code: "klinika_online",
	title: "Клиника Онлайн",
	note: "Выгрузка из МИС Клиника Онлайн (XLSX/CSV/API): patients, doctors, appointments, services, payments, balance, referrals.",
	tableHints: {
		patient: ["patients", "kl_patients"],
		doctor: ["doctors", "staff"],
		service: ["services", "pricelist"],
		appointment: ["appointments", "visits_plan"],
		payment: ["payments", "finance"],
	},
	rules: {
		patient: [
			{ columns: ["patient_id", "id"], targetField: "patient.externalId" },
			{ columns: ["card_number", "medcard"], targetField: "patient.cardNumber" },
			{ columns: ["fio", "full_name"], targetField: "patient.fullName" },
			{ columns: ["last_name", "surname"], targetField: "patient.lastName" },
			{ columns: ["first_name", "name"], targetField: "patient.firstName" },
			{ columns: ["middle_name", "patronymic"], targetField: "patient.middleName" },
			{ columns: ["birth_date", "birthday"], targetField: "patient.birthDate" },
			{ columns: ["phone"], targetField: "patient.phone" },
			{ columns: ["email"], targetField: "patient.email" },
			{ columns: ["address"], targetField: "patient.address" },
			{ columns: ["referral", "source"], targetField: "patient.referralSource" },
			{ columns: ["balance", "advance"], targetField: "patient.advanceBalanceKopecks" },
			{ columns: ["debt"], targetField: "patient.debtBalanceKopecks" },
		],
		doctor: [
			{ columns: ["doctor_id", "id"], targetField: "doctor.externalId" },
			{ columns: ["fio", "name"], targetField: "doctor.fullName" },
			{ columns: ["specialty"], targetField: "doctor.specialty" },
		],
		service: [
			{ columns: ["service_id", "id"], targetField: "service.externalId" },
			{ columns: ["code"], targetField: "service.code" },
			{ columns: ["title", "name"], targetField: "service.name" },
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
			{ columns: ["amount", "sum"], targetField: "payment.amountRub" },
			{ columns: ["method"], targetField: "payment.method" },
			{ columns: ["paid_at", "date"], targetField: "payment.paidAt" },
		],
	},
};

export const SQNS_PROFILE: VendorProfile = {
	code: "sqns",
	title: "SQNS",
	note: "Выгрузка из МИС SQNS (REST API / XLSX / CSV): clients, employees, appointments, services, transactions, invoices, visit_records.",
	tableHints: {
		patient: ["clients", "sqns_clients"],
		doctor: ["employees", "doctors"],
		service: ["services", "pricelist"],
		appointment: ["appointments", "visit_records"],
		payment: ["transactions", "invoices", "payments"],
	},
	rules: {
		patient: [
			{ columns: ["client_id", "id"], targetField: "patient.externalId" },
			{ columns: ["medical_card_number", "card_number"], targetField: "patient.cardNumber" },
			{ columns: ["fio", "full_name", "name"], targetField: "patient.fullName" },
			{ columns: ["lastname", "last_name"], targetField: "patient.lastName" },
			{ columns: ["firstname", "first_name"], targetField: "patient.firstName" },
			{ columns: ["patronymic", "middle_name"], targetField: "patient.middleName" },
			{ columns: ["birth_date", "birthday"], targetField: "patient.birthDate" },
			{ columns: ["sex", "gender"], targetField: "patient.gender" },
			{ columns: ["phone"], targetField: "patient.phone" },
			{ columns: ["email"], targetField: "patient.email" },
			{ columns: ["address"], targetField: "patient.address" },
			{ columns: ["deposit", "balance"], targetField: "patient.advanceBalanceKopecks" },
			{ columns: ["debt"], targetField: "patient.debtBalanceKopecks" },
		],
		doctor: [
			{ columns: ["employee_id", "doctor_id", "id"], targetField: "doctor.externalId" },
			{ columns: ["employee_name", "fio", "name"], targetField: "doctor.fullName" },
			{ columns: ["position", "specialty"], targetField: "doctor.specialty" },
		],
		service: [
			{ columns: ["service_id", "id"], targetField: "service.externalId" },
			{ columns: ["code", "article"], targetField: "service.code" },
			{ columns: ["title", "name"], targetField: "service.name" },
			{ columns: ["cost", "price"], targetField: "service.priceRub" },
		],
		appointment: [
			{ columns: ["appointment_id", "visit_record_id", "id"], targetField: "appointment.externalId" },
			{ columns: ["client_id"], targetField: "appointment.patientRef" },
			{ columns: ["employee_id", "doctor_id"], targetField: "appointment.doctorRef" },
			{ columns: ["datetime", "start_at"], targetField: "appointment.startsAt" },
			{ columns: ["status"], targetField: "appointment.status" },
			{ columns: ["comment"], targetField: "appointment.comment" },
		],
		payment: [
			{ columns: ["transaction_id", "payment_id", "id"], targetField: "payment.externalId" },
			{ columns: ["client_id"], targetField: "payment.patientRef" },
			{ columns: ["invoice_id"], targetField: "payment.invoiceExternalId" },
			{ columns: ["amount", "sum"], targetField: "payment.amountRub" },
			{ columns: ["payment_method", "method"], targetField: "payment.method" },
			{ columns: ["date", "paid_at"], targetField: "payment.paidAt" },
		],
	},
};
