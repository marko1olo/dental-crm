import { clientLogger } from "../../../services/logging/clientLogger";

export const DEFAULT_VOID_REASON_TEXT =
	"Аннулирование по согласованию с пациентом / техническая ошибка ввода";
export const DEFAULT_VOID_STAFF_ROLE = "Сотрудник клиники";
export const DEFAULT_VOID_STAFF_NAME = "";

export const EXTRACT_DIAGNOSIS_CHIPS = [
	"Кариес",
	"Пульпит",
	"Периодонтит",
	"Адентия",
	"Гингивит",
	"Норма",
];

export const EXTRACT_TREATMENT_CHIPS = [
	"Препарирование",
	"Пломбирование",
	"Экстирпация пульпы",
	"Удаление зуба",
	"Профессиональная гигиена",
	"Консультация",
];

export const EXTRACT_REC_CHIPS = [
	"Осмотр через 6 месяцев",
	"Рентген-контроль",
	"Санация полости рта",
	"Консультация ортопеда",
	"Прием НПВС при болях",
];

export const REFUND_REASON_CHIPS = [
	"Ошибка при оплате",
	"Отказ от продолжения лечения",
	"Оплата авансом",
	"Медицинские противопоказания",
];

export const UNKNOWN_DOCUMENT_STATUS_LABEL = "Статус уточняется";

export const CANONICAL_DOCUMENT_STATUS_LABELS: Record<string, string> = {
	draft: "Черновик",
	issued: "Выдан",
	voided: "Аннулирован",
	pending: "В обработке",
	pending_otp: "Ожидает код из SMS",
	otp_verified: "Код подтверждён",
	partially_signed: "Подписан частично",
	sent: "Отправлен",
	sent_to_patient: "Отправлен пациенту",
	signed: "Подписан",
	completed: "Подписан полностью",
	expired: "Срок истёк",
	superseded: "Заменён новой версией",
	frozen: "Зафиксирован PDF",
	rejected: "Отклонён",
	archived: "В архиве",
};

export function formatDocumentStatusLabel(
	status: string | null | undefined,
	customLabels?: Readonly<Record<string, string | undefined>> | undefined,
): string {
	const normalized = typeof status === "string" ? status.trim() : "";
	if (!normalized) return UNKNOWN_DOCUMENT_STATUS_LABEL;
	const customLabel = customLabels?.[normalized];
	if (typeof customLabel === "string" && customLabel.trim().length > 0) {
		return customLabel.trim();
	}
	const canonicalLabel = CANONICAL_DOCUMENT_STATUS_LABELS[normalized];
	if (canonicalLabel) {
		return canonicalLabel;
	}
	clientLogger.warn("[documentAutonomyConstants] Unknown document status:", normalized);
	return UNKNOWN_DOCUMENT_STATUS_LABEL;
}
