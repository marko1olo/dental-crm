import type { VendorProfile } from "../types.js";

/**
 * iStom profile (JSON/CSV/SQL exports).
 */
export const ISTOM_PROFILE: VendorProfile = {
	code: "istom",
	title: "iStom",
	note: "Выгрузка из iStom (patients, doctors, visits, schedule, plans, price, payments, tooth_formula). Бонусы лояльности (bonus_balance) сохраняются отдельно в метаданных и не засчитываются как денежный аванс.",
	tableHints: {
		patient: ["patients", "istom_patients"],
		doctor: ["doctors", "istom_doctors"],
		service: ["price", "services"],
		appointment: ["schedule", "appointments"],
		visit: ["visits", "journals"],
		payment: ["payments", "kassa"],
		tooth_state: ["tooth_formula", "odontogram"],
	},
	rules: {
		patient: [
			{ columns: ["patient_id", "id"], targetField: "patient.externalId" },
			{ columns: ["card_num", "card_number"], targetField: "patient.cardNumber" },
			{ columns: ["fio", "full_name"], targetField: "patient.fullName" },
			{ columns: ["surname", "last_name"], targetField: "patient.lastName" },
			{ columns: ["name", "first_name"], targetField: "patient.firstName" },
			{ columns: ["patronymic", "middle_name"], targetField: "patient.middleName" },
			{ columns: ["birth_date", "birthday"], targetField: "patient.birthDate" },
			{ columns: ["phone"], targetField: "patient.phone" },
			{ columns: ["email"], targetField: "patient.email" },
			{ columns: ["address"], targetField: "patient.address" },
			{ columns: ["advance_balance"], targetField: "patient.advanceBalanceKopecks" },
			{ columns: ["bonus_balance"], targetField: "ignore" },
			{ columns: ["debt_sum", "debt"], targetField: "patient.debtBalanceKopecks" },
		],
		doctor: [
			{ columns: ["doctor_id", "id"], targetField: "doctor.externalId" },
			{ columns: ["fio", "full_name"], targetField: "doctor.fullName" },
			{ columns: ["specialty"], targetField: "doctor.specialty" },
		],
		service: [
			{ columns: ["service_id", "id"], targetField: "service.externalId" },
			{ columns: ["code"], targetField: "service.code" },
			{ columns: ["name", "title"], targetField: "service.name" },
			{ columns: ["price"], targetField: "service.priceRub" },
		],
		appointment: [
			{ columns: ["schedule_id", "id"], targetField: "appointment.externalId" },
			{ columns: ["patient_id"], targetField: "appointment.patientRef" },
			{ columns: ["doctor_id"], targetField: "appointment.doctorRef" },
			{ columns: ["start_at", "date_start"], targetField: "appointment.startsAt" },
			{ columns: ["end_at", "date_end"], targetField: "appointment.endsAt" },
			{ columns: ["status"], targetField: "appointment.status" },
		],
		visit: [
			{ columns: ["visit_id", "id"], targetField: "visit.externalId" },
			{ columns: ["patient_id"], targetField: "visit.patientRef" },
			{ columns: ["visited_at", "date"], targetField: "visit.date" },
			{ columns: ["diagnosis"], targetField: "visit.diagnosis" },
			{ columns: ["note"], targetField: "visit.doctorSummary" },
		],
		payment: [
			{ columns: ["payment_id", "id"], targetField: "payment.externalId" },
			{ columns: ["patient_id"], targetField: "payment.patientRef" },
			{ columns: ["amount", "sum"], targetField: "payment.amountRub" },
			{ columns: ["method", "type"], targetField: "payment.method" },
			{ columns: ["paid_at", "date"], targetField: "payment.paidAt" },
		],
		tooth_state: [
			{ columns: ["patient_id"], targetField: "toothState.patientRef" },
			{ columns: ["tooth"], targetField: "toothState.toothCode" },
			{ columns: ["condition", "state"], targetField: "toothState.condition" },
			{ columns: ["tooth_formula"], targetField: "toothState.formulaBlob" },
		],
	},
};

/**
 * MEDIALOG (МЕДИАЛОГ) profile — MS SQL Franco-Russian schema (PATIENTS, MEDECINS, PLANNING, ACTES, FACTURES, REGLEMENTS).
 */
export const MEDIALOG_PROFILE: VendorProfile = {
	code: "medialog",
	title: "МЕДИАЛОГ",
	note: "Выгрузка из МИС МЕДИАЛОГ (MS SQL / CSV): PATIENTS, MEDECINS, PLANNING, ACTES, FACTURES, REGLEMENTS, FM_SERV, FM_BILL, FM_PAY.",
	tableHints: {
		patient: ["patients", "pl_subj"],
		doctor: ["medecins"],
		service: ["fm_serv", "actes_dict", "tarifs"],
		appointment: ["planning", "pl_agenda"],
		visit: ["actes", "motifs", "consultations"],
		payment: ["reglements", "factures", "fm_bill", "fm_pay"],
	},
	rules: {
		patient: [
			{ columns: ["PATIENTS_ID", "SUBJ_ID", "ID"], targetField: "patient.externalId" },
			{ columns: ["NUM_DOSSIER", "CARD_NO"], targetField: "patient.cardNumber" },
			{ columns: ["NOM", "FAM", "LAST_NAME"], targetField: "patient.lastName" },
			{ columns: ["PRENOM", "FIRST_NAME"], targetField: "patient.firstName" },
			{ columns: ["PATRONYME", "OTCH", "MIDDLE_NAME"], targetField: "patient.middleName" },
			{ columns: ["NE_LE", "DATE_NAISS", "BIRTH_DATE"], targetField: "patient.birthDate" },
			{ columns: ["SEXE", "SEX"], targetField: "patient.gender" },
			{ columns: ["TEL_PORT", "TEL_DOM", "MOBILE", "PHONE"], targetField: "patient.phone" },
			{ columns: ["EMAIL", "E_MAIL"], targetField: "patient.email" },
			{ columns: ["ADRESSE", "ADDRESS"], targetField: "patient.address" },
			{ columns: ["SNILS"], targetField: "patient.snils" },
			{ columns: ["PASSPORT"], targetField: "patient.passport" },
			{ columns: ["REMARQUES", "NOTE"], targetField: "patient.notes" },
		],
		doctor: [
			{ columns: ["MEDECINS_ID", "MEDECIN_ID"], targetField: "doctor.externalId" },
			{ columns: ["NOM_COMPLET", "FIO", "NOM"], targetField: "doctor.fullName" },
			{ columns: ["SPECIALITE", "SPECIALTY"], targetField: "doctor.specialty" },
		],
		service: [
			{ columns: ["FM_SERV_ID", "SERV_ID"], targetField: "service.externalId" },
			{ columns: ["CODE_SERV", "CODE"], targetField: "service.code" },
			{ columns: ["CODE_804N"], targetField: "service.code804n" },
			{ columns: ["LIBELLE", "NAME"], targetField: "service.name" },
			{ columns: ["PRIX", "TARIF", "PRICE"], targetField: "service.priceRub" },
		],
		appointment: [
			{ columns: ["PLANNING_ID", "ID"], targetField: "appointment.externalId" },
			{ columns: ["PATIENTS_ID", "PATIENT_ID"], targetField: "appointment.patientRef" },
			{ columns: ["MEDECINS_ID", "MEDECIN_ID"], targetField: "appointment.doctorRef" },
			{ columns: ["DATE_CONS", "HEURE_DEB", "START_AT"], targetField: "appointment.startsAt" },
			{ columns: ["HEURE_FIN", "END_AT"], targetField: "appointment.endsAt" },
			{ columns: ["ETAT", "STATUS"], targetField: "appointment.status" },
			{ columns: ["COMMENTAIRE", "NOTE"], targetField: "appointment.comment" },
		],
		visit: [
			{ columns: ["ACTES_ID", "MOTIFS_ID"], targetField: "visit.externalId" },
			{ columns: ["PATIENTS_ID", "PATIENT_ID"], targetField: "visit.patientRef" },
			{ columns: ["DATE_ACTE", "VISIT_DATE"], targetField: "visit.date" },
			{ columns: ["CODE_CIM10", "DIAGNOSTIC"], targetField: "visit.diagnosis" },
			{ columns: ["NOTE", "OBSERVATION"], targetField: "visit.doctorSummary" },
		],
		payment: [
			{ columns: ["REGLEMENTS_ID", "FM_PAY_ID", "ID"], targetField: "payment.externalId" },
			{ columns: ["PATIENTS_ID", "PATIENT_ID"], targetField: "payment.patientRef" },
			{ columns: ["FACTURES_ID", "FM_BILL_ID"], targetField: "payment.invoiceExternalId" },
			{ columns: ["MONTANT", "SUMMA", "AMOUNT"], targetField: "payment.amountRub" },
			{ columns: ["MODE_REGL", "METHOD"], targetField: "payment.method" },
			{ columns: ["DATE_REGL", "PAID_AT"], targetField: "payment.paidAt" },
		],
	},
};
