import type { VendorProfile } from "../types.js";

export const dentalproProfile: VendorProfile = {
	code: "dentalpro",
	title: "DentalPRO",
	note: "Российская облачная CRM на PHP + MySQL/MariaDB; выгрузка через штатный XLSX/CSV экспорт, MySQL .sql дамп или REST API (UTF-8).",
	tableHints: {
		patient: ["patients", "пациенты", "clients", "client", "клиентская база"],
		visit: ["visits", "приемы", "лечение", "mediarecords"],
		payment: ["payments", "платежи", "оплаты", "finplan", "simpleplan"],
		service: ["services", "услуги", "pricelist", "прайс", "номенклатура"],
		appointment: ["appointments", "schedule", "записи", "расписание"],
		tooth_state: ["toothsmap", "dentition", "teeth", "зубнаяформула"],
	},
	rules: {
		patient: [
			{
				columns: [
					"client_id",
					"patient_id",
					"номеркарты",
					"картномер",
					"cardnumber",
					"cardnumbers",
					"cardno",
					"id",
					"код",
				],
				targetField: "patient.externalId",
			},
			{
				columns: ["пациент", "фио", "фиопациента", "клиент", "fullname"],
				targetField: "patient.fullName",
			},
			{ columns: ["фамилия", "lastname", "surname"], targetField: "patient.lastName" },
			{ columns: ["имя", "firstname"], targetField: "patient.firstName" },
			{ columns: ["отчество", "middlename", "patronymic"], targetField: "patient.middleName" },
			{
				columns: ["датарождения", "дррождения", "birthdate", "birthday"],
				targetField: "patient.birthDate",
			},
			{
				columns: ["мобильныйтелефон", "телефон", "мобильный", "phone", "phones"],
				targetField: "patient.phone",
			},
			{
				columns: ["домашнийтелефон", "рабочийтелефон", "второйтелефон", "secondaryphone"],
				targetField: "patient.secondaryPhone",
			},
			{
				columns: ["email", "электроннаяпочта"],
				targetField: "patient.email",
			},
			{ columns: ["пол", "gender", "sex"], targetField: "patient.gender" },
			{
				columns: ["адрес", "адресрегистрации", "address"],
				targetField: "patient.address",
			},
			{
				columns: ["заметки", "примечания", "комментарий", "comment"],
				targetField: "patient.notes",
			},
			{
				columns: ["статус", "состояниекарты", "status"],
				targetField: "patient.status",
			},
		],
		appointment: [
			{
				columns: ["id", "appointment_id", "record_id", "код"],
				targetField: "appointment.externalId",
			},
			{
				columns: ["client_id", "patient_id", "пациент", "номеркарты"],
				targetField: "appointment.patientRef",
			},
			{
				columns: ["doctor_id", "врач", "доктор"],
				targetField: "appointment.doctorRef",
			},
			{
				columns: ["time_start", "starts_at", "record_date", "дата", "начало"],
				targetField: "appointment.startsAt",
			},
			{
				columns: ["time_end", "ends_at", "конец", "окончание"],
				targetField: "appointment.endsAt",
			},
			{
				columns: ["duration", "длительность"],
				targetField: "appointment.durationMinutes",
			},
			{
				columns: ["status", "статус"],
				targetField: "appointment.status",
			},
			{
				columns: ["comment", "комментарий", "примечание"],
				targetField: "appointment.comment",
			},
		],
		service: [
			{
				columns: ["id", "код", "кодуслуги", "артикул", "code"],
				targetField: "service.externalId",
			},
			{
				columns: [
					"код804н",
					"кодпономенклатуре",
					"кодминздрава",
					"кодпоприказу",
					"код804",
					"номенклатура",
					"кодпосправочнику",
					"артикул",
					"кодуслуги",
					"код",
					"code",
					"shifr",
					"шифр",
				],
				targetField: "service.code",
			},
			{
				columns: [
					"название",
					"наименование",
					"наименованиеуслуги",
					"услуга",
					"name",
					"title",
				],
				targetField: "service.name",
			},
			{
				columns: ["цена", "стоимость", "прайс", "сумма", "price", "cost"],
				targetField: "service.priceRub",
			},
		],
		visit: [
			{ columns: ["id", "номерприема"], targetField: "visit.externalId" },
			{
				columns: ["пациент", "номеркарты", "картномер"],
				targetField: "visit.patientRef",
			},
			{ columns: ["дата", "датаприема"], targetField: "visit.date" },
			{ columns: ["жалобы"], targetField: "visit.complaint" },
			{ columns: ["анамнез"], targetField: "visit.anamnesis" },
			{
				columns: ["объективно", "осмотр", "статус"],
				targetField: "visit.objectiveStatus",
			},
			{
				columns: [
					"диагноз",
					"диагнозпомкб",
					"коддиагноза",
					"диагнозкод",
					"мкб",
					"мкб10",
					"icd",
					"icd10",
					"кодпоэкб",
					"заключениедиагноз",
				],
				targetField: "visit.diagnosis",
			},
			{
				columns: ["планлечения", "лечение"],
				targetField: "visit.treatmentPlan",
			},
			{
				columns: ["заключение", "рекомендации"],
				targetField: "visit.doctorSummary",
			},
		],
		payment: [
			{
				columns: ["id", "номер", "номерчека", "код"],
				targetField: "payment.externalId",
			},
			{
				columns: ["клиент", "пациент", "пациентid"],
				targetField: "payment.patientRef",
			},
			{
				columns: ["сумма", "оплачено", "стоимость", "amount"],
				targetField: "payment.amountRub",
			},
			{
				columns: ["дата", "датаоплаты", "date"],
				targetField: "payment.paidAt",
			},
			{
				columns: ["способоплаты", "видоплаты", "тип", "method"],
				targetField: "payment.method",
			},
			{
				columns: ["комментарий", "примечание", "note"],
				targetField: "payment.note",
			},
		],
		tooth_state: [
			{
				columns: ["client_id", "patient_id", "пациент", "номеркарты"],
				targetField: "toothState.patientRef",
			},
			{
				columns: ["tooth_id", "tooth", "зуб", "номерзуба"],
				targetField: "toothState.toothCode",
			},
			{
				columns: ["status", "condition", "состояние", "диагноз"],
				targetField: "toothState.condition",
			},
			{
				columns: ["comment", "note", "комментарий"],
				targetField: "toothState.note",
			},
		],
	},
};
