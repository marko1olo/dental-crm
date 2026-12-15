import type { MigrationTargetField } from "@dental/shared";

/** Статусы записей в расписании у чужих систем. */
export const APPOINTMENT_STATUS_SYNONYMS: Record<string, string> = {
	запланирован: "planned",
	запланирована: "planned",
	запланировано: "planned",
	план: "planned",
	новая: "planned",
	scheduled: "planned",
	planned: "planned",
	подтвержден: "confirmed",
	подтверждена: "confirmed",
	подтверждено: "confirmed",
	confirmed: "confirmed",
	пришел: "arrived",
	пришёл: "arrived",
	пришла: "arrived",
	вкабинете: "arrived",
	arrived: "arrived",
	лечение: "in_treatment",
	наприеме: "in_treatment",
	вработе: "in_treatment",
	intreatment: "in_treatment",
	завершен: "completed",
	завершён: "completed",
	завершена: "completed",
	завершено: "completed",
	выполнен: "completed",
	выполнена: "completed",
	оказана: "completed",
	completed: "completed",
	complete: "completed",
	отменен: "cancelled",
	отменён: "cancelled",
	отменена: "cancelled",
	отменено: "cancelled",
	отказ: "cancelled",
	cancelled: "cancelled",
	canceled: "cancelled",
	неявка: "no_show",
	неприше: "no_show",
	непришел: "no_show",
	непришёл: "no_show",
	неявился: "no_show",
	noshow: "no_show",
};

/** Способы оплаты. */
export const PAYMENT_METHOD_SYNONYMS: Record<string, string> = {
	карта: "card",
	картой: "card",
	банковскаякарта: "card",
	безнал: "card",
	card: "card",
	наличные: "cash",
	наличными: "cash",
	нал: "cash",
	касса: "cash",
	cash: "cash",
	перевод: "transfer",
	переводом: "transfer",
	счет: "transfer",
	безналичный: "transfer",
	transfer: "transfer",
	страховка: "insurance",
	страховая: "insurance",
	дмс: "insurance",
	омс: "insurance",
	insurance: "insurance",
};

export const PATIENT_STATUS_SYNONYMS: Record<string, string> = {
	активный: "active",
	активен: "active",
	активна: "active",
	действующий: "active",
	да: "active",
	active: "active",
	архив: "archived",
	архивный: "archived",
	архивная: "archived",
	вархиве: "archived",
	удален: "archived",
	удалён: "archived",
	неактивный: "archived",
	нет: "archived",
	archived: "archived",
	inactive: "archived",
	deleted: "archived",
};

/** Поля, куда допустимо писать из нескольких колонок — склеиваются. */
export const CONCATENATED_FIELDS = new Set<MigrationTargetField>([
	"patient.notes",
	"patient.address",
	"appointment.comment",
	"visit.complaint",
	"visit.anamnesis",
	"visit.objectiveStatus",
	"visit.diagnosis",
	"visit.treatmentPlan",
	"visit.doctorSummary",
	"payment.note",
	"toothState.note",
]);

/** Идентификаторы и ссылки, которые переносятся дословно (только trim). */
export const PASSTHROUGH_REF_FIELDS = new Set<MigrationTargetField>([
	"clinic.externalId",
	"familyGroup.externalId",
	"familyGroup.headPatientRef",
	"patient.externalId",
	"patient.familyGroupExternalId",
	"doctor.externalId",
	"service.externalId",
	"service.code",
	"service.code804n",
	"appointment.externalId",
	"appointment.patientRef",
	"appointment.doctorRef",
	"visit.externalId",
	"visit.patientRef",
	"visit.appointmentRef",
	"visit.doctorRef",
	"treatmentPlan.externalId",
	"treatmentPlan.patientRef",
	"treatmentPlan.doctorRef",
	"treatmentPlan.serviceRef",
	"treatmentPlan.planGroupExternalId",
	"invoice.externalId",
	"invoice.patientRef",
	"invoice.visitRef",
	"invoice.treatmentPlanRef",
	"invoice.serviceRef",
	"payment.externalId",
	"payment.patientRef",
	"payment.visitRef",
	"payment.invoiceExternalId",
	"payment.parentPaymentExternalId",
	"toothState.externalId",
	"toothState.patientRef",
	"toothState.visitRef",
	"toothState.doctorRef",
	"inventoryItem.externalId",
	"inventoryItem.sku",
	"inventoryItem.barcode",
	"document.externalId",
	"document.patientRef",
	"document.visitRef",
	"document.filePath",
	"document.sha256",
	"imagingStudy.externalId",
	"imagingStudy.patientRef",
	"imagingStudy.visitRef",
	"imagingStudy.doctorRef",
	"imagingStudy.filePath",
	"imagingStudy.studyInstanceUid",
	"imagingStudy.seriesInstanceUid",
	"imagingStudy.sha256",
]);

/** Отсекает префикс сущности: «patient.fullName» → «fullName». */
export function fieldName(targetField: MigrationTargetField): string {
	const dot = targetField.indexOf(".");
	return dot === -1 ? targetField : targetField.slice(dot + 1);
}

/** Значение исходной колонки для происхождения, обрезанное до безопасной длины. */
export function lineageSourceValue(value: string): string | null {
	if (value === "") return null;
	return value.length > 120 ? `${value.slice(0, 120)}…` : value;
}

/**
 * Самая поздняя календарная дата, которая существует на Земле в этот момент (UTC+14).
 */
export function latestCalendarDateOnEarth(now: Date): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: "Pacific/Kiritimati",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(now);
}
