/**
 * apps/web/src/components/settings/auditModules/auditDisplayFormatters.ts
 *
 * Pure Russian display formatters for the CFO / Owner Anti-Fraud Audit Journal.
 * Guarantees:
 * - Zero leaked dev keys (amountKopecks, discountPercent, paymentId, rateBasisPoints, note=, reason=).
 * - Zero raw internal entity IDs in primary/diff labels.
 * - Exact BigInt kopecks formatting via SSOT `formatKopecksToRub` (never `/ 100`).
 * - Refunds displayed with explicit minus sign and negative visual tone.
 * - Clean percentage formatting without trailing `.00` (`25% → 40%`, `25,5%`).
 */

import { formatKopecksToRub } from "@dental/shared";
import {
	formatInClinicTz,
	getClinicTodayYmd,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { staffRoleLabels } from "../../../workspaceUiLabels";

const MEDICAL_SECRECY_REASON_RE =
	/^Доступ\s+к\s+медицинской\s+тайне(?:\s*\(152-ФЗ\))?\s*:\s*диагноз\s*«([^»]*)»(?:,\s*пациент\s*([^,]+))?(?:,\s*сотрудник:\s*(.+?)(?:\s*\(([^)]+)\))?)?$/i;

function humanizeRoleForAudit(rawRole: string | undefined): string | null {
	if (!rawRole) return null;
	const normalized = rawRole.trim().toLowerCase();
	if (!normalized || normalized === "роль не указана") return null;
	if (normalized === "staff") return "Сотрудник";
	const found = Object.entries(staffRoleLabels).find(
		([key]) => key.toLowerCase() === normalized,
	);
	if (found) return found[1];
	if (normalized === "cashier") return "Кассир";
	if (normalized === "receptionist") return "Регистратор";
	if (normalized === "director") return "Владелец";
	if (normalized === "system") return "Система";
	return rawRole.trim();
}

const ENTITY_TYPE_LABELS: Readonly<Record<string, string>> = {
	payment: "Платёж",
	invoice: "Счёт",
	invoice_bill: "Счёт",
	payroll: "Ставка сотрудника",
	doctor_commission: "Ставка врача",
	staff_member: "Сотрудник",
	staff: "Сотрудник",
	user: "Сотрудник",
	salary: "Ставка сотрудника",
	appointment: "Запись",
	visit: "Визит",
	patient: "Карта пациента",
	patient_diagnosis: "Медкарта",
	emr_card_043: "Медкарта",
	clinical_diagnosis: "Диагноз",
	price_item: "Услуга",
	treatment_plan: "План лечения",
	treatment_plan_item: "Позиция плана",
	document: "Документ",
	printed_document: "Документ",
	config_bundle: "Конфигурация",
	settings: "Настройки",
	branch: "Филиал",
	clinic: "Профиль клиники",
	organization: "Организация",
	audit_log: "Журнал аудита",
	medical_access_audit: "Журнал медкарт",
	cash_register_shift: "Кассовая смена",
	system_export: "Выгрузка данных",
	financial_discount: "Скидка",
	payment_receipt: "Чек оплаты",
	payment_refund: "Возврат чека",
	chair: "Кресло",
	diary_revision: "Дневник визита",
};

const SPECIALTY_LABELS: Readonly<Record<string, string>> = {
	therapy: "Терапия",
	therapist: "Терапия",
	surgery: "Хирургия",
	surgeon: "Хирургия",
	orthodontics: "Ортодонтия",
	orthodontist: "Ортодонтия",
	orthopedics: "Ортопедия",
	orthopedist: "Ортопедия",
	pediatrics: "Детская стоматология",
	hygiene: "Гигиена",
	implantology: "Имплантология",
	periodontology: "Пародонтология",
	universal: "Универсальная",
};

const STATUS_LABELS: Readonly<Record<string, string>> = {
	paid: "Оплачено",
	refunded: "Возврат",
	confirmed: "Подтверждена",
	cancelled: "Отменена",
	canceled: "Отменена",
	booked: "Запланирована",
	scheduled: "Запланирована",
	deleted: "Удалена",
	completed: "Завершён",
	pending: "Ожидает",
	active: "Активна",
	inactive: "Неактивна",
};

const HIDDEN_DIFF_KEYS: ReadonlySet<string> = new Set([
	"id",
	"entityId",
	"paymentId",
	"refundId",
	"appointmentId",
	"commissionId",
	"staffId",
	"patientId",
	"visitId",
	"billId",
	"planId",
	"documentId",
	"organizationId",
	"rateBasisPoints",
	"isActive",
	"clientTimestampOriginal",
	"clientTimestampClamped",
	"source",
	"note",
	"reason",
]);

const STRUCTURED_REASON_KEY_RE = /^(?:amountKopecks|discountPercent|paymentId|note|reason)\s*=/;
const RATE_REASON_CHANGE_RE =
	/(?:Изменена|Обновлена)\s+ставка\s+сотрудника\s*:\s*([0-9]+(?:[.,][0-9]+)?)\s*%\s*[→>-]+\s*([0-9]+(?:[.,][0-9]+)?)\s*%/i;
const RATE_REASON_SET_RE =
	/Установлена\s+ставка\s+сотрудника\s*:\s*([0-9]+(?:[.,][0-9]+)?)\s*%/i;
const STRICT_INT_RE = /^-?\d{1,30}$/;

export function formatAuditEntityType(entityType: string | null | undefined): string {
	if (!entityType) return "Запись журнала";
	const normalized = entityType.trim().toLowerCase();
	return ENTITY_TYPE_LABELS[normalized] ?? "Операция";
}

export function formatAuditPercent(value: number | string | null | undefined): string {
	if (value === null || value === undefined) return "—";
	const num =
		typeof value === "number"
			? value
			: Number(String(value).trim().replace(",", "."));
	if (!Number.isFinite(num)) return "—";
	const rounded = Math.round(num * 100) / 100;
	const formatted = Number.isInteger(rounded)
		? String(rounded)
		: rounded.toFixed(2).replace(/0+$/, "").replace(".", ",");
	return `${formatted}%`;
}

export interface FormattedAuditAmount {
	readonly text: string;
	readonly isNegativeTone: boolean;
}

export function formatAuditAmountDisplay(
	amountKopecks: number | string | null | undefined,
	actionType?: string | null | undefined,
): FormattedAuditAmount | null {
	if (amountKopecks === null || amountKopecks === undefined) return null;

	let minorBig: bigint;
	if (typeof amountKopecks === "string") {
		const trimmed = amountKopecks.trim();
		if (!STRICT_INT_RE.test(trimmed)) return null;
		minorBig = BigInt(trimmed);
	} else {
		if (!Number.isFinite(amountKopecks)) return null;
		const safeMinor = Number.isInteger(amountKopecks)
			? amountKopecks
			: Math.round(amountKopecks);
		minorBig = BigInt(safeMinor);
	}

	const isRefundOrOutflow =
		actionType === "payment_refund" ||
		actionType === "service_remove" ||
		minorBig < 0n;

	const absBig = minorBig < 0n ? -minorBig : minorBig;
	const signedBig = isRefundOrOutflow && absBig > 0n ? -absBig : minorBig;
	return {
		text: formatKopecksToRub(signedBig),
		isNegativeTone: isRefundOrOutflow,
	};
}

function parseFreeTextFromStructuredReason(reason: string): string | null {
	const segments = reason.split(";");
	let note: string | null = null;
	let fallbackReason: string | null = null;
	for (const seg of segments) {
		const eqIdx = seg.indexOf("=");
		if (eqIdx <= 0) continue;
		const key = seg.slice(0, eqIdx).trim();
		const value = seg.slice(eqIdx + 1).trim();
		if (!value) continue;
		if (key === "note" && note === null) {
			note = value;
		} else if (key === "reason" && fallbackReason === null) {
			fallbackReason = value;
		}
	}
	return note ?? fallbackReason;
}

export function formatAuditReasonForUi(
	rawReason: string | null | undefined,
): string | null {
	if (!rawReason || typeof rawReason !== "string") return null;
	const trimmed = rawReason.trim();
	if (!trimmed) return null;

	const changeMatch = RATE_REASON_CHANGE_RE.exec(trimmed);
	if (changeMatch) {
		const prev = formatAuditPercent(changeMatch[1]);
		const next = formatAuditPercent(changeMatch[2]);
		return `Ставка врача: ${prev} → ${next}`;
	}
	const setMatch = RATE_REASON_SET_RE.exec(trimmed);
	if (setMatch) {
		return `Ставка врача: ${formatAuditPercent(setMatch[1])}`;
	}

	const secrecyMatch = MEDICAL_SECRECY_REASON_RE.exec(trimmed);
	if (secrecyMatch) {
		const rawDiag = (secrecyMatch[1] ?? "").trim();
		const cleanDiag = rawDiag.replace(/\s*\(152-ФЗ\)/gi, "").trim();
		const rawActor = (secrecyMatch[3] ?? "").trim();
		const roleRu = humanizeRoleForAudit(secrecyMatch[4]);
		const isRegistry = /реестр\s+пациентов\s+клиники/i.test(cleanDiag);
		const actionPart = isRegistry
			? "Открыт список пациентов"
			: cleanDiag
				? `Просмотр карты (${cleanDiag})`
				: "Просмотр медкарты";
		if (rawActor) {
			const actorPart = roleRu ? `${rawActor} (${roleRu})` : rawActor;
			return `${actionPart} · ${actorPart}`;
		}
		return actionPart;
	}

	if (/реестр\s+пациентов\s+клиники/i.test(trimmed)) {
		return "Открыт список пациентов";
	}

	const firstSeg = trimmed.split(";")[0]?.trim() ?? "";
	if (STRUCTURED_REASON_KEY_RE.test(firstSeg)) {
		return parseFreeTextFromStructuredReason(trimmed);
	}

	return trimmed.replace(/\s*\(152-ФЗ\)/gi, "").trim();
}

export interface AuditDiffDisplayEntry {
	readonly label: string;
	readonly value: string;
}

function formatDiffScalarValue(
	key: string,
	value: unknown,
	clinicTimezone?: string | null,
): string | null {
	if (value === null || value === undefined || value === "") return null;

	if (
		key === "amountKopecks" ||
		key === "oldAmountKopecks" ||
		key === "newAmountKopecks" ||
		key === "originalAmountKopecks" ||
		key === "finalAmountKopecks"
	) {
		const formatted = formatAuditAmountDisplay(
			typeof value === "number" || typeof value === "string" ? value : null,
		);
		return formatted?.text ?? null;
	}

	if (
		key === "discountPercent" ||
		key === "commissionPercent" ||
		key === "commissionPct" ||
		key === "salaryRate" ||
		key === "oldRate" ||
		key === "newRate"
	) {
		if (typeof value === "number" || typeof value === "string") {
			return formatAuditPercent(value);
		}
		return null;
	}

	if (key === "rateBasisPoints" && typeof value === "number" && Number.isFinite(value)) {
		return formatAuditPercent(value / 100);
	}

	if (key === "specialty" && typeof value === "string") {
		const normalized = value.trim().toLowerCase();
		return SPECIALTY_LABELS[normalized] ?? value.trim();
	}

	if (key === "status" && typeof value === "string") {
		const normalized = value.trim().toLowerCase();
		return STATUS_LABELS[normalized] ?? value.trim();
	}

	if (
		(key === "startTime" || key === "oldTime" || key === "newTime" || key === "scheduledTime") &&
		typeof value === "string"
	) {
		const parsed = new Date(value);
		if (!Number.isNaN(parsed.getTime())) {
			return formatInClinicTz(parsed, resolveClinicTimeZone(clinicTimezone), "DD.MM.YYYY HH:mm");
		}
		return value;
	}

	if (typeof value === "string") return value;
	if (typeof value === "number" && Number.isFinite(value)) return String(value);
	if (typeof value === "boolean") return value ? "Да" : "Нет";
	return null;
}

const DIFF_FIELD_LABELS: Readonly<Record<string, string>> = {
	discountPercent: "Скидка",
	amountKopecks: "Сумма",
	oldAmountKopecks: "Прежняя сумма",
	newAmountKopecks: "Новая сумма",
	originalAmountKopecks: "Исходная сумма",
	finalAmountKopecks: "Итоговая сумма",
	commissionPercent: "Ставка",
	commissionPct: "Ставка",
	salaryRate: "Ставка",
	rateBasisPoints: "Ставка",
	specialty: "Специализация",
	status: "Статус",
	startTime: "Время приёма",
	oldTime: "Прежнее время",
	newTime: "Новое время",
	scheduledTime: "Время приёма",
	icdCode: "Код МКБ-10",
	name: "Название",
	title: "Название",
	price: "Цена",
	priceKopecks: "Цена",
	role: "Роль",
};

export function formatAuditDiffEntries(
	state: Record<string, unknown> | null | undefined,
	clinicTimezone?: string | null,
): AuditDiffDisplayEntry[] {
	if (!state) return [];
	const hasCommissionPct =
		state.commissionPercent !== undefined || state.commissionPct !== undefined;
	const entries: AuditDiffDisplayEntry[] = [];

	for (const [key, rawValue] of Object.entries(state)) {
		if (HIDDEN_DIFF_KEYS.has(key)) continue;
		if (key === "rateBasisPoints" && hasCommissionPct) continue;
		const label = DIFF_FIELD_LABELS[key];
		if (!label) continue;
		const displayKey = key === "priceKopecks" ? "amountKopecks" : key;
		const value = formatDiffScalarValue(displayKey, rawValue, clinicTimezone);
		if (value !== null) {
			entries.push({ label, value });
		}
	}

	return entries;
}

export interface AuditReportRowInput {
	readonly timestamp: string;
	readonly actionLabel: string;
	readonly entityType: string;
	readonly actorName: string;
	readonly actorRoleLabel: string;
	readonly ipAddress?: string | null | undefined;
	readonly amountText?: string | null | undefined;
	readonly discountPercent?: number | null | undefined;
	readonly reasonText?: string | null | undefined;
}

export function buildAuditReportMarkdown(
	rows: readonly AuditReportRowInput[],
	clinicTimezone?: string | null,
): { fileName: string; content: string } {
	const tz = resolveClinicTimeZone(clinicTimezone);
	const lines: string[] = [
		"# Журнал действий персонала",
		"",
		`Сформирован: ${formatInClinicTz(new Date(), tz, "DD.MM.YYYY HH:mm")}`,
		`Записей в выборке: ${rows.length}`,
		"",
		"| Время | Событие | Раздел | Сотрудник | Роль | IP | Сумма | Скидка | Причина |",
		"|---|---|---|---|---|---|---|---|---|",
	];
	for (const row of rows) {
		const dt = new Date(row.timestamp);
		const timeStr = Number.isNaN(dt.getTime())
			? row.timestamp || "—"
			: formatInClinicTz(dt, tz, "DD.MM.YYYY HH:mm");
		const cols = [
			timeStr,
			row.actionLabel,
			formatAuditEntityType(row.entityType),
			row.actorName,
			row.actorRoleLabel,
			row.ipAddress ?? "—",
			row.amountText ?? "—",
			typeof row.discountPercent === "number"
				? formatAuditPercent(row.discountPercent)
				: "—",
			(row.reasonText ?? "—").replace(/\|/g, "\\|"),
		];
		lines.push(`| ${cols.join(" | ")} |`);
	}
	return {
		fileName: `dente-audit-report-${getClinicTodayYmd(tz)}.md`,
		content: lines.join("\n"),
	};
}
