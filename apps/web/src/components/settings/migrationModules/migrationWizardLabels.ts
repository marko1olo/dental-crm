/**
 * apps/web/src/components/settings/migrationModules/migrationWizardLabels.ts
 *
 * Human-friendly clinical labels & cloud CRM options for Omni-Migrator 2.0 (8zg).
 */

export interface CloudCrmOption {
	readonly id: string;
	readonly title: string;
	readonly description: string;
	readonly connectorKind: "cloud_api" | "odata_1c";
}

export const CLOUD_CRM_OPTIONS: readonly CloudCrmOption[] = [
	{
		id: "yclients",
		title: "YCLIENTS / Altegio",
		description: "Пациенты, визиты, специалисты и прейскурант по ключу доступа",
		connectorKind: "cloud_api",
	},
	{
		id: "dentalpro",
		title: "DentalPRO",
		description: "Карты пациентов, планы лечения, зубная формула и оплаты",
		connectorKind: "cloud_api",
	},
	{
		id: "renovatio",
		title: "Renovatio (МИС)",
		description: "Расписание, амбулаторные приёмы, услуги и счета",
		connectorKind: "cloud_api",
	},
	{
		id: "stomx",
		title: "STOMX",
		description: "Полная база клиники и история посещений",
		connectorKind: "cloud_api",
	},
	{
		id: "sqns",
		title: "SQNS",
		description: "Амбулаторные карты, записи и кассовые движения",
		connectorKind: "cloud_api",
	},
	{
		id: "onec",
		title: "1С:Медицина / Стоматология",
		description: "Подключение к опубликованной базе 1С",
		connectorKind: "odata_1c",
	},
];

export const TARGET_FIELD_HUMAN_LABELS: Readonly<Record<string, string>> = {
	"patient.externalId": "Номер карты в старой программе",
	"patient.fullName": "ФИО пациента",
	"patient.lastName": "Фамилия пациента",
	"patient.firstName": "Имя пациента",
	"patient.middleName": "Отчество пациента",
	"patient.phone": "Телефон пациента",
	"patient.email": "Электронная почта",
	"patient.birthDate": "Дата рождения",
	"patient.gender": "Пол",
	"patient.address": "Адрес проживания",
	"patient.allergies": "Аллергии и предупреждения",
	"patient.notes": "Заметки по карте",
	"patient.depositBalanceKopecks": "Аванс / депозит пациента",
	"patient.debtBalanceKopecks": "Задолженность пациента",
	"doctor.externalId": "Код врача в старой базе",
	"doctor.fullName": "ФИО врача",
	"doctor.specialty": "Специализация врача",
	"doctor.phone": "Телефон врача",
	"service.externalId": "Код услуги",
	"service.name": "Название услуги",
	"service.category": "Раздел прейскуранта",
	"service.priceKopecks": "Стоимость услуги",
	"service.priceRub": "Стоимость услуги (руб.)",
	"appointment.externalId": "Номер записи в расписании",
	"appointment.patientRef": "Пациент в записи",
	"appointment.doctorRef": "Врач в записи",
	"appointment.startsAt": "Дата и время приёма",
	"appointment.endsAt": "Окончание приёма",
	"appointment.status": "Статус визита",
	"appointment.notes": "Комментарий к записи",
	"visit.externalId": "Номер приёма в медкарте",
	"visit.patientRef": "Пациент приёма",
	"visit.doctorRef": "Лечащий врач",
	"visit.date": "Дата приёма",
	"visit.complaint": "Жалобы",
	"visit.diagnosis": "Диагноз",
	"visit.icd10Code": "Код МКБ-10",
	"visit.toothCode": "Номер зуба",
	"visit.treatmentPlan": "Проведённое лечение",
	"payment.externalId": "Номер платежа",
	"payment.patientRef": "Плательщик (пациент)",
	"payment.amountKopecks": "Сумма оплаты",
	"payment.amountRub": "Сумма оплаты (руб.)",
	"payment.method": "Способ оплаты",
	"payment.paidAt": "Дата оплаты",
	"payment.note": "Назначение платежа",
	"toothState.patientRef": "Пациент (зубная формула)",
	"toothState.toothCode": "Номер зуба",
	"toothState.condition": "Состояние зуба",
	"toothState.surfaces": "Поверхности зуба",
	ignore: "Не переносить (оставить в примечаниях)",
};

export const BUNDLE_ENTITY_HUMAN_LABELS: Readonly<Record<string, string>> = {
	clinic: "Клиника и реквизиты",
	clinics: "Клиника и реквизиты",
	branch: "Филиалы и кабинеты",
	branches: "Филиалы и кабинеты",
	doctor: "Врачи и персонал",
	doctors: "Врачи и персонал",
	service: "Прейскурант услуг",
	services: "Прейскурант услуг",
	family_group: "Семейные счета",
	family_groups: "Семейные счета",
	patient: "Карты пациентов",
	patients: "Карты пациентов",
	appointment: "Расписание приёмов",
	appointments: "Расписание приёмов",
	visit: "Медкарты приёмов",
	visits: "Медкарты приёмов",
	tooth_state: "Зубная формула",
	tooth_states: "Зубная формула",
	treatment_plan: "Планы лечения",
	treatment_plans: "Планы лечения",
	invoice: "Счета и акты",
	invoices: "Счета и акты",
	payment: "Платежи, авансы и долги",
	payments: "Платежи, авансы и долги",
	inventory_item: "Склад и материалы",
	inventory_items: "Склад и материалы",
	document: "Документы и согласия",
	patient_documents: "Документы и согласия",
	dicom_study: "Снимки и рентген",
	dicom_studies: "Снимки и рентген",
	unknown: "Дополнительная таблица",
};

export function labelForTargetField(targetField: string): string {
	return TARGET_FIELD_HUMAN_LABELS[targetField] ?? targetField;
}

export function labelForBundleEntity(entityKind: string): string {
	return BUNDLE_ENTITY_HUMAN_LABELS[entityKind] ?? "Данные клиники";
}
