import type { VendorProfile } from "../types.js";

function buildYclientsSharedRules(): VendorProfile["rules"] {
	return {
		patient: [
			{ columns: ["client_id", "id"], targetField: "patient.externalId" },
			{ columns: ["name", "full_name", "ФИО"], targetField: "patient.fullName" },
			{ columns: ["surname", "last_name"], targetField: "patient.lastName" },
			{ columns: ["patronymic", "middle_name"], targetField: "patient.middleName" },
			{ columns: ["birth_date", "birthday"], targetField: "patient.birthDate" },
			{ columns: ["sex_id", "sex", "gender"], targetField: "patient.gender" },
			{ columns: ["phone", "client_phone"], targetField: "patient.phone" },
			{ columns: ["email", "client_email"], targetField: "patient.email" },
			{ columns: ["discount"], targetField: "patient.discountPercent" },
			{ columns: ["balance", "spent"], targetField: "patient.advanceBalanceKopecks" },
			{ columns: ["comment", "notes"], targetField: "patient.notes" },
		],
		doctor: [
			{ columns: ["staff_id", "id"], targetField: "doctor.externalId" },
			{ columns: ["staff_name", "name"], targetField: "doctor.fullName" },
			{ columns: ["specialization", "position"], targetField: "doctor.specialty" },
		],
		service: [
			{ columns: ["service_id", "id"], targetField: "service.externalId" },
			{ columns: ["title", "service_title"], targetField: "service.name" },
			{ columns: ["price_min", "price", "cost"], targetField: "service.priceRub" },
		],
		appointment: [
			{ columns: ["record_id", "id"], targetField: "appointment.externalId" },
			{ columns: ["client_id"], targetField: "appointment.patientRef" },
			{ columns: ["staff_id"], targetField: "appointment.doctorRef" },
			{ columns: ["datetime", "date"], targetField: "appointment.startsAt" },
			{ columns: ["seance_length", "length"], targetField: "appointment.durationMinutes" },
			{ columns: ["attendance", "visit_attendance"], targetField: "appointment.status" },
			{ columns: ["comment"], targetField: "appointment.comment" },
		],
		visit: [
			{ columns: ["visit_id", "record_id"], targetField: "visit.externalId" },
			{ columns: ["client_id"], targetField: "visit.patientRef" },
			{ columns: ["datetime", "date"], targetField: "visit.date" },
			{ columns: ["comment"], targetField: "visit.doctorSummary" },
		],
		payment: [
			{ columns: ["transaction_id", "id"], targetField: "payment.externalId" },
			{ columns: ["client_id"], targetField: "payment.patientRef" },
			{ columns: ["record_id", "visit_id"], targetField: "payment.visitRef" },
			{ columns: ["amount", "cost"], targetField: "payment.amountRub" },
			{ columns: ["account_title", "payment_type"], targetField: "payment.method" },
			{ columns: ["date", "create_date"], targetField: "payment.paidAt" },
			{ columns: ["comment"], targetField: "payment.note" },
		],
		tooth_state: [
			{ columns: ["client_id"], targetField: "toothState.patientRef" },
			{ columns: ["comment", "note"], targetField: "toothState.formulaBlob" },
		],
	};
}

/**
 * YCLIENTS / Altegio profiles (including free-text comment dental extraction support).
 */
export const YCLIENTS_PROFILE: VendorProfile = {
	code: "yclients",
	title: "YCLIENTS",
	note: "Выгрузка из YCLIENTS (records, clients, staff, services, transactions, seance_length, attendance, comment). Стоматологические заметки из поля comment разбираются экстрактором формулы.",
	tableHints: {
		patient: ["clients", "yclients_clients"],
		doctor: ["staff", "masters"],
		service: ["services"],
		appointment: ["records", "visits"],
		payment: ["transactions", "finance_transactions"],
	},
	rules: buildYclientsSharedRules(),
};

export const ALTEGIO_PROFILE: VendorProfile = {
	code: "altegio",
	title: "Altegio",
	note: "Выгрузка из Altegio (международная версия YCLIENTS: records, clients, staff, services, transactions, comment).",
	tableHints: {
		patient: ["clients", "altegio_clients"],
		doctor: ["staff"],
		service: ["services"],
		appointment: ["records", "visits"],
		payment: ["transactions", "finance_transactions"],
	},
	rules: buildYclientsSharedRules(),
};
