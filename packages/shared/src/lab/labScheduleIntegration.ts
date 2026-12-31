/**
 * labScheduleIntegration.ts — Клиническая связка нарядов ЗТЛ с расписанием и визитами.
 *
 * Требования:
 * 1. В слоте записи пациента (Schedule Grid) и в карточке приёма (Visit) отображается статус наряда ЗТЛ:
 *    - «В лаборатории» (желтый / янтарный)
 *    - «Поступил в клинику» (зеленый / изумрудный)
 *    - «Просрочен» (красный / rose)
 * 2. Врач и администратор ДО визита видят, поступила ли работа из лаборатории!
 */

import { z } from "zod";
import { getClinicWallClockParts, resolveClinicTimeZone } from "../time/clinicTime.js";
import { formatShortEntityCode } from "../utils/idGenerators.js";

export const appointmentLabBadgeStateSchema = z.enum([
	"in_lab",          // «В лаборатории» — в производстве у техника, срок еще не наступил
	"in_transit",      // «В пути» — отправлен лабораторией курьером, ожидается в клинике
	"ready_in_clinic", // «Поступил в клинику» — работа доставлена в клинику, готова к примерке/фиксации
	"overdue",         // «Просрочен» — плановый срок сдачи ЗТЛ истек, работа не поступила в клинику
]);
export type AppointmentLabBadgeState = z.infer<typeof appointmentLabBadgeStateSchema>;

export interface AppointmentLabStatusInfo {
	readonly state: AppointmentLabBadgeState;
	readonly labelRu: string;
	readonly shortLabelRu: string;
	readonly readinessText?: string;
	readonly badgeClass: string;
	readonly borderClass: string;
	readonly textClass: string;
	readonly bgClass: string;
	readonly orderId?: string | undefined;
	readonly orderNumber?: string | undefined;
	readonly toothFdi?: string | null;
	readonly workTypeRu?: string | null;
	readonly materialRu?: string | null;
	readonly colorVita?: string | null;
	readonly dueDateIso?: string | null;
	readonly isOverdue: boolean;
	readonly daysOverdue: number;
}

export interface MinimalLabOrderForSchedule {
	readonly id?: string | null | undefined;
	readonly orderNumber?: string | number | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly toothFdi?: string | null | undefined;
	readonly material?: string | null | undefined;
	readonly colorVita?: string | null | undefined;
	readonly status?: string | null | undefined;
	readonly stage?: string | null | undefined;
	readonly dueDate?: string | Date | null | undefined;
	readonly expectedDate?: string | Date | null | undefined;
	readonly receivedDate?: string | Date | null | undefined;
	readonly workType?: string | null | undefined;
	readonly workTypeRu?: string | null | undefined;
}

/**
 * Формирует явный индикатор клинической готовности работы из ЗТЛ.
 * Например: «Работа из ЗТЛ доставлена: Коронка цирконий зуб 46»
 */
export function formatLabReadinessIndicator(order: {
	readonly workType?: string | null | undefined;
	readonly workTypeRu?: string | null | undefined;
	readonly material?: string | null | undefined;
	readonly toothFdi?: string | null | undefined;
}): string {
	const workType = order.workTypeRu || order.workType || order.material || "Конструкция";
	const tooth = order.toothFdi ? ` зуб ${order.toothFdi}` : "";
	return `Работа из ЗТЛ доставлена: ${workType}${tooth}`;
}

const YMD_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Нормализует дату к началу календарного дня в `clinicTimezone` (без host OS TZ),
 * сохраняя чистые даты `YYYY-MM-DD` без сдвига пояса.
 */
function normalizeDateToUtcMidnight(
	d: Date | string | number,
	clinicTimezone?: string | undefined,
): number {
	if (typeof d === "string") {
		const trimmed = d.trim();
		const match = YMD_DATE_ONLY_RE.exec(trimmed);
		if (match) {
			const year = Number.parseInt(match[1] ?? "", 10);
			const month = Number.parseInt(match[2] ?? "", 10);
			const day = Number.parseInt(match[3] ?? "", 10);
			const probe = Date.UTC(year, month - 1, day);
			const probeDate = new Date(probe);
			if (
				probeDate.getUTCFullYear() === year &&
				probeDate.getUTCMonth() === month - 1 &&
				probeDate.getUTCDate() === day
			) {
				return probe;
			}
			return 0;
		}
	}
	const dateObj = typeof d === "string" || typeof d === "number" ? new Date(d) : d;
	if (Number.isNaN(dateObj.getTime())) return 0;
	const parts = getClinicWallClockParts(dateObj, resolveClinicTimeZone(clinicTimezone));
	return Date.UTC(parts.year, parts.month - 1, parts.day);
}

function toSafeIsoString(d: Date | string | null | undefined): string | null {
	if (!d) return null;
	const dateObj = d instanceof Date ? d : new Date(d);
	return Number.isNaN(dateObj.getTime()) ? null : dateObj.toISOString();
}

/**
 * Оценивает статус наряда ЗТЛ для отображения в слоте записи календаря и в карте приёма.
 */
export function evaluateAppointmentLabStatus(
	order: MinimalLabOrderForSchedule | null | undefined,
	referenceDate: Date | string = new Date(),
	clinicTimezone?: string | undefined,
): AppointmentLabStatusInfo | null {
	if (!order) return null;

	const rawStatus = (order.status || "").toLowerCase().trim();
	const rawStage = (order.stage || "").toLowerCase().trim();

	// Закрытые или отмененные наряды не требуют индикатора в текущем расписании
	if (
		rawStatus === "completed" ||
		rawStatus === "cancelled" ||
		rawStatus === "installed" ||
		rawStatus === "delivered_to_patient" ||
		rawStage === "patient_fixation"
	) {
		return null;
	}

	const orderId = order.id || undefined;
	const explicitOrderNumber =
		order.orderNumber !== undefined && order.orderNumber !== null
			? String(order.orderNumber).trim()
			: "";
	const shortOrderCode = formatShortEntityCode(order.id, 6);
	const orderNumber =
		explicitOrderNumber ||
		(shortOrderCode ? `ЗТЛ-${shortOrderCode}` : "ЗТЛ");

	// 1. Статус «Поступил в клинику» (работа уже в клинике, готова к приёму)
	const isReadyInClinic =
		rawStatus === "ready" ||
		rawStatus === "ready_in_clinic" ||
		rawStatus === "delivered_to_clinic" ||
		rawStatus === "received" ||
		rawStatus === "delivered" ||
		rawStatus === "в клинике" ||
		rawStatus === "готов в клинике" ||
		rawStatus === "готовая работа" ||
		rawStatus === "доставлен в клинику" ||
		rawStage === "ready_in_clinic" ||
		rawStage === "ready_fixation" ||
		rawStage === "delivered_to_clinic" ||
		rawStage === "в клинике" ||
		rawStage === "готов в клинике" ||
		rawStage === "готовая работа" ||
		Boolean(order.receivedDate);

	if (isReadyInClinic) {
		const readinessText = formatLabReadinessIndicator({
			workType: order.workType,
			workTypeRu: order.workTypeRu,
			material: order.material,
			toothFdi: order.toothFdi,
		});
		return {
			state: "ready_in_clinic",
			labelRu: "Поступил в клинику",
			shortLabelRu: "В клинике",
			readinessText,
			badgeClass: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40",
			borderClass: "border-emerald-500",
			textClass: "text-emerald-700 dark:text-emerald-300",
			bgClass: "bg-emerald-500/15",
			orderId,
			orderNumber,
			toothFdi: order.toothFdi ?? null,
			workTypeRu: order.workTypeRu ?? order.workType ?? null,
			materialRu: order.material ?? null,
			colorVita: order.colorVita ?? null,
			dueDateIso: toSafeIsoString(order.dueDate),
			isOverdue: false,
			daysOverdue: 0,
		};
	}

	// 2. Проверка дедлайна сдачи ЗТЛ (Due Date)
	const rawDueDate = order.dueDate || order.expectedDate;
	const refMidnight = normalizeDateToUtcMidnight(referenceDate, clinicTimezone);
	const dueMidnight = rawDueDate ? normalizeDateToUtcMidnight(rawDueDate, clinicTimezone) : 0;

	const isOverdue = refMidnight > 0 && dueMidnight > 0 && refMidnight > dueMidnight;
	const daysOverdue = isOverdue
		? Math.max(1, Math.round((refMidnight - dueMidnight) / (24 * 3600 * 1000)))
		: 0;

	if (isOverdue) {
		return {
			state: "overdue",
			labelRu: `Просрочен на ${daysOverdue} дн. (не поступил из ЗТЛ)`,
			shortLabelRu: "Просрочен",
			badgeClass: "bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/50",
			borderClass: "border-rose-500",
			textClass: "text-rose-700 dark:text-rose-300",
			bgClass: "bg-rose-500/20",
			orderId,
			orderNumber,
			toothFdi: order.toothFdi ?? null,
			workTypeRu: order.workTypeRu ?? order.workType ?? null,
			materialRu: order.material ?? null,
			colorVita: order.colorVita ?? null,
			dueDateIso: toSafeIsoString(rawDueDate),
			isOverdue: true,
			daysOverdue,
		};
	}

	// 3. Статус «В пути» (отправлен лабораторией курьером, еще не поступил в клинику)
	const isInTransit =
		rawStatus === "shipped" ||
		rawStatus === "shipped_to_clinic" ||
		rawStatus === "в пути" ||
		rawStatus === "отправлен лабораторией" ||
		rawStage === "shipped" ||
		rawStage === "shipped_to_clinic" ||
		rawStage === "в пути";

	if (isInTransit) {
		return {
			state: "in_transit",
			labelRu: "В пути (курьер везет из ЗТЛ)",
			shortLabelRu: "В пути",
			readinessText: "Работа отправлена лабораторией и находится в пути",
			badgeClass: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40",
			borderClass: "border-sky-500",
			textClass: "text-sky-700 dark:text-sky-300",
			bgClass: "bg-sky-500/15",
			orderId,
			orderNumber,
			toothFdi: order.toothFdi ?? null,
			workTypeRu: order.workTypeRu ?? order.workType ?? null,
			materialRu: order.material ?? null,
			colorVita: order.colorVita ?? null,
			dueDateIso: toSafeIsoString(rawDueDate),
			isOverdue: false,
			daysOverdue: 0,
		};
	}

	// 4. Статус «В лаборатории» (в работе у техника, в пределах планового срока)
	return {
		state: "in_lab",
		labelRu: "В лаборатории (изготавливается)",
		shortLabelRu: "В ЗТЛ",
		badgeClass: "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40",
		borderClass: "border-amber-500",
		textClass: "text-amber-800 dark:text-amber-300",
		bgClass: "bg-amber-500/15",
		orderId,
		orderNumber,
		toothFdi: order.toothFdi ?? null,
		workTypeRu: order.workTypeRu ?? order.workType ?? null,
		materialRu: order.material ?? null,
		colorVita: order.colorVita ?? null,
		dueDateIso: toSafeIsoString(rawDueDate),
		isOverdue: false,
		daysOverdue: 0,
	};
}

/**
 * Находит активный наряд ЗТЛ для пациента и вычисляет его статус готовности к визиту.
 */
export function getPatientActiveLabStatus(
	orders: readonly MinimalLabOrderForSchedule[] | null | undefined,
	patientId: string | null | undefined,
	appointmentDate: Date | string = new Date(),
	clinicTimezone?: string | undefined,
): AppointmentLabStatusInfo | null {
	if (!orders || !patientId) return null;

	const matchingOrders = orders.filter((o) => o && o.patientId === patientId);
	if (matchingOrders.length === 0) return null;

	// Приоритет оценки:
	// 1. Просроченный наряд (overdue) — самый критический алерт для врача/администратора
	// 2. Готовый в клинике (ready_in_clinic)
	// 3. Находящийся в ЗТЛ (in_lab)
	let bestStatus: AppointmentLabStatusInfo | null = null;

	for (const order of matchingOrders) {
		const evaluated = evaluateAppointmentLabStatus(order, appointmentDate, clinicTimezone);
		if (!evaluated) continue;

		if (!bestStatus) {
			bestStatus = evaluated;
			continue;
		}

		if (evaluated.state === "overdue") {
			bestStatus = evaluated;
			break; // Критическая авария — максимальный приоритет
		}

		if (evaluated.state === "ready_in_clinic" && bestStatus.state !== "overdue") {
			bestStatus = evaluated;
		} else if (evaluated.state === "in_transit" && bestStatus.state === "in_lab") {
			bestStatus = evaluated;
		}
	}

	return bestStatus;
}
