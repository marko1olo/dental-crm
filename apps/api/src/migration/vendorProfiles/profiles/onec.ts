import type { VendorProfile } from "../types.js";

/**
 * 1С:Медицина / 1С:Стоматология profile — OData / XML_UTF8 / EnterpriseData exports
 * with Ref_Key, DeletionMark, Catalog_*, Document_*.
 */
export const ONEC_PROFILE: VendorProfile = {
	code: "onec",
	title: "1С:Медицина / 1С:Стоматология",
	note: "Выгрузка из 1С (OData $metadata / XML UTF-8 / XLSX): Catalog_ФизическиеЛица, Catalog_Пациенты, Catalog_Номенклатура, Document_ПриемПациента, Document_ПриходныйКассовыйОрдер, Ref_Key, DeletionMark.",
	tableHints: {
		patient: ["catalog_пациенты", "catalog_физическиелица", "пациенты", "физлица"],
		doctor: ["catalog_сотрудники", "catalog_врачи", "сотрудники"],
		service: ["catalog_номенклатура", "catalog_медицинскиеуслуги", "номенклатура"],
		appointment: ["document_записьнаприем", "записьнаприем"],
		visit: ["document_приемпациента", "document_осмотр", "приемы"],
		payment: ["document_приходныйкассовыйордер", "document_оплатаотпациента", "пко"],
	},
	rules: {
		patient: [
			{ columns: ["Ref_Key", "GUID", "УникальныйИдентификатор", "Код"], targetField: "patient.externalId" },
			{ columns: ["НомерКарты", "НомерМедицинскойКарты", "CardNumber"], targetField: "patient.cardNumber" },
			{ columns: ["Наименование", "ФИО", "Description", "Представление"], targetField: "patient.fullName" },
			{ columns: ["Фамилия"], targetField: "patient.lastName" },
			{ columns: ["Имя"], targetField: "patient.firstName" },
			{ columns: ["Отчество"], targetField: "patient.middleName" },
			{ columns: ["ДатаРождения", "BirthDate"], targetField: "patient.birthDate" },
			{ columns: ["Пол", "Gender"], targetField: "patient.gender" },
			{ columns: ["Телефон", "ОсновнойТелефон", "МобильныйТелефон"], targetField: "patient.phone" },
			{ columns: ["ДополнительныйТелефон", "ТелефонДоп"], targetField: "patient.secondaryPhone" },
			{ columns: ["АдресЭлектроннойПочты", "Email", "ЭлектроннаяПочта"], targetField: "patient.email" },
			{ columns: ["Адрес", "АдресПроживания", "ФактическийАдрес"], targetField: "patient.address" },
			{ columns: ["СНИЛС", "SNILS"], targetField: "patient.snils" },
			{ columns: ["ИНН", "INN"], targetField: "patient.inn" },
			{ columns: ["Паспорт", "ДокументУдостоверяющийЛичность"], targetField: "patient.passport" },
			{ columns: ["Аванс", "ОстатокАванса"], targetField: "patient.advanceBalanceKopecks" },
			{ columns: ["Долг", "Задолженность"], targetField: "patient.debtBalanceKopecks" },
			{ columns: ["DeletionMark", "ПометкаУдаления"], targetField: "patient.status" },
			{ columns: ["Комментарий", "Примечание"], targetField: "patient.notes" },
		],
		doctor: [
			{ columns: ["Ref_Key", "Код", "ID"], targetField: "doctor.externalId" },
			{ columns: ["Наименование", "ФИО", "Description"], targetField: "doctor.fullName" },
			{ columns: ["Специальность", "Должность"], targetField: "doctor.specialty" },
			{ columns: ["Телефон"], targetField: "doctor.phone" },
			{ columns: ["Email"], targetField: "doctor.email" },
		],
		service: [
			{ columns: ["Ref_Key", "ID"], targetField: "service.externalId" },
			{ columns: ["Код", "Артикул", "Code"], targetField: "service.code" },
			{ columns: ["КодПо804н", "КодНоменклатурыМЗ", "Код804н"], targetField: "service.code804n" },
			{ columns: ["Наименование", "НаименованиеПолное", "Description"], targetField: "service.name" },
			{ columns: ["Цена", "Стоимость", "Price"], targetField: "service.priceRub" },
		],
		appointment: [
			{ columns: ["Ref_Key", "Номер", "ID"], targetField: "appointment.externalId" },
			{ columns: ["Пациент_Key", "Пациент"], targetField: "appointment.patientRef" },
			{ columns: ["Врач_Key", "Исполнитель_Key", "Врач"], targetField: "appointment.doctorRef" },
			{ columns: ["ДатаНачала", "ВремяНачала"], targetField: "appointment.startsAt" },
			{ columns: ["ДатаОкончания", "ВремяОкончания"], targetField: "appointment.endsAt" },
			{ columns: ["Статус", "Состояние"], targetField: "appointment.status" },
			{ columns: ["Комментарий"], targetField: "appointment.comment" },
		],
		visit: [
			{ columns: ["Ref_Key", "Номер"], targetField: "visit.externalId" },
			{ columns: ["Пациент_Key", "Пациент"], targetField: "visit.patientRef" },
			{ columns: ["Дата", "ДатаПриема"], targetField: "visit.date" },
			{ columns: ["Диагноз", "КодМКБ"], targetField: "visit.diagnosis" },
			{ columns: ["Комментарий", "Содержание"], targetField: "visit.doctorSummary" },
		],
		payment: [
			{ columns: ["Ref_Key", "Номер"], targetField: "payment.externalId" },
			{ columns: ["Пациент_Key", "Контрагент_Key", "Пациент"], targetField: "payment.patientRef" },
			{ columns: ["ДокументОснование_Key", "Счет_Key"], targetField: "payment.invoiceExternalId" },
			{ columns: ["СуммаДокумента", "Сумма", "Amount"], targetField: "payment.amountRub" },
			{ columns: ["СпособОплаты", "ВидОплаты"], targetField: "payment.method" },
			{ columns: ["Дата", "ДатаПлатежа"], targetField: "payment.paidAt" },
			{ columns: ["Комментарий", "НазначениеПлатежа"], targetField: "payment.note" },
		],
	},
};
