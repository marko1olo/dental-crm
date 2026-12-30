/**
 * ztlLookAheadDaemon.ts — 08:00 AM Proactive ZTL (Dental Lab) Look-Ahead Daemon.
 *
 * Scans upcoming orthopedic appointments scheduled in the next 24–48 hours.
 * Cross-references dental lab orders (lab_orders) for each patient.
 * If a lab order is not marked as 'received' or 'completed' (e.g., 'sent', 'in_progress', 'shipped', 'refitting'),
 * generates proactive alert cards for clinic administrators with 1-click actions:
 * [Написать технику в WA] | [Перенести пациента].
 *
 * Implements 3-tier look-ahead cascade:
 * - 48h Look-Ahead (hoursUntil > 24 && <= 48): Gentle reminder to check with lab technician.
 * - 24h Look-Ahead (hoursUntil > 4 && <= 24): High priority warning to verify courier dispatch.
 * - Same Day / Morning of shift (hoursUntil <= 4): Critical alert to avert patient chair collision.
 */

import { formatDateTimeRu, formatShortEntityCode } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { and, eq, gte, inArray, lte, or } from "drizzle-orm";
import { withTenantReadCtx } from "../../db/rls.js";
import { listActiveOrganizationIds } from "../../db/tenantIterator.js";
import { appointments, labOrders, patients, users } from "../../db/schema.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";

const logger = createApiLogger("ztlLookAheadDaemon");

export interface ZtlLookAheadAlert {
	readonly id: string;
	readonly organizationId: string;
	readonly appointmentId: string;
	readonly patientId: string;
	readonly patientFullName: string;
	readonly patientPhone: string | null;
	readonly doctorId: string | null;
	readonly doctorName: string;
	readonly appointmentStartsAt: string;
	readonly hoursUntilAppointment: number;
	readonly labOrderId: string;
	readonly labOrderStatus: string;
	readonly labOrderStatusRu: string;
	readonly toothFdi: string | null;
	readonly material: string | null;
	readonly dueDate: string | null;
	readonly urgency: "LOW" | "HIGH" | "CRITICAL";
	readonly cascadeStage: "48h_reminder" | "24h_warning" | "same_day_critical";
	readonly message: string;
	readonly suggestedActions: Array<{
		readonly actionId: string;
		readonly title: string;
		readonly payload: Record<string, unknown>;
	}>;
	readonly createdAt: string;
}

export const LAB_ORDER_STATUS_RU_MAP: Readonly<Record<string, string>> = {
	draft: "Черновик (не отправлен)",
	sent: "Отправлен в лабораторию",
	in_progress: "В работе (нанесение керамики / фрезеровка)",
	ready: "Готово в ЗТЛ (ожидает курьера)",
	shipped: "В пути из ЗТЛ",
	received: "Принят в клинике (готов к установке)",
	ready_in_clinic: "В клинике (готов к установке)",
	fitting: "На примерке",
	refitting: "На переделке / коррекции",
	rejected_remake: "Гарантийная переделка",
	completed: "Установлен / Завершен",
	cancelled: "Отменен",
};

export function classifyZtlLookAheadUrgency(hoursUntil: number): {
	urgency: ZtlLookAheadAlert["urgency"];
	cascadeStage: ZtlLookAheadAlert["cascadeStage"];
} {
	if (hoursUntil <= 4) {
		return { urgency: "CRITICAL", cascadeStage: "same_day_critical" };
	}
	if (hoursUntil <= 24) {
		return { urgency: "HIGH", cascadeStage: "24h_warning" };
	}
	return { urgency: "LOW", cascadeStage: "48h_reminder" };
}

/**
 * Executes the 08:00 AM ZTL Look-Ahead scan for a given organization or all organizations.
 * Implements 3-tier look-ahead cascade:
 * - 48h Look-Ahead (hoursUntil > 24 && <= 48): Gentle reminder to check with lab technician.
 * - 24h Look-Ahead (hoursUntil > 4 && <= 24): High priority warning to verify courier dispatch.
 * - Same Day / Morning of shift (hoursUntil <= 4): Critical alert to avert patient chair collision.
 */
export async function runZtlLookAheadScan(options?: {
	organizationId?: string | undefined;
	lookAheadHours?: number | undefined;
	now?: Date | undefined;
	timezone?: string | undefined;
}): Promise<ZtlLookAheadAlert[]> {
	try {
		const now = options?.now ?? new Date();
		const lookAheadHours = options?.lookAheadHours ?? 48;
		const windowEnd = new Date(now.getTime() + lookAheadHours * 60 * 60 * 1000);

		// Query appointments within the look-ahead window
		const conditions = [
			gte(appointments.startsAt, now),
			lte(appointments.startsAt, windowEnd),
			or(
				eq(appointments.status, "planned"),
				eq(appointments.status, "confirmed"),
			),
		];

		const targetOrgId = options?.organizationId;
		const orgIdsToScan = targetOrgId
			? [targetOrgId]
			: await listActiveOrganizationIds();

		const orgTzByOrg = new Map<string, string>();
		const upcomingAppointments: Array<{
			appointmentId: string;
			organizationId: string;
			patientId: string | null;
			doctorUserId: string | null;
			startsAt: Date;
			endsAt: Date;
			reason: string | null;
			comment: string | null;
			patientFullName: string | null;
			patientPhone: string | null;
			doctorFullName: string | null;
		}> = [];
		for (const orgId of orgIdsToScan) {
			const rows = await withTenantReadCtx(orgId, async (tx) => {
				const orgTz =
					options?.timezone?.trim() ||
					(await clinicTimeZone(orgId, tx)) ||
					DEFAULT_CLINIC_TIMEZONE;
				orgTzByOrg.set(orgId, orgTz);
				return tx
					.select({
						appointmentId: appointments.id,
						organizationId: appointments.organizationId,
						patientId: appointments.patientId,
						doctorUserId: appointments.doctorUserId,
						startsAt: appointments.startsAt,
						endsAt: appointments.endsAt,
						reason: appointments.reason,
						comment: appointments.comment,
						patientFullName: patients.fullName,
						patientPhone: patients.phone,
						doctorFullName: users.fullName,
					})
					.from(appointments)
					.leftJoin(patients, eq(appointments.patientId, patients.id))
					.leftJoin(users, eq(appointments.doctorUserId, users.id))
					.where(and(...conditions, eq(appointments.organizationId, orgId)))
					.limit(500);
			});
			upcomingAppointments.push(...rows);
		}

		const patientIds = Array.from(
			new Set(
				upcomingAppointments
					.map((appt) => appt.patientId)
					.filter((id): id is string => typeof id === "string" && id.length > 0),
			),
		);

		if (patientIds.length === 0) {
			return [];
		}

		const activeStatuses = ["draft", "sent", "in_progress", "shipped", "ready", "refitting"];
		const orgIdsWithAppts = Array.from(
			new Set(upcomingAppointments.map((appt) => appt.organizationId)),
		);
		const labOrderRows: Array<{
			id: string;
			organizationId: string;
			patientId: string | null;
			status: string;
			toothFdi: string | null;
			material: string | null;
			dueDate: Date | null;
			doctorName: string | null;
			clinicalNotes: string | null;
			priceKopecks: bigint | null;
		}> = [];
		for (const orgId of orgIdsWithAppts) {
			const rows = await withTenantReadCtx(orgId, (tx) =>
				tx
					.select({
						id: labOrders.id,
						organizationId: labOrders.organizationId,
						patientId: labOrders.patientId,
						status: labOrders.status,
						toothFdi: labOrders.toothFdi,
						material: labOrders.material,
						dueDate: labOrders.dueDate,
						doctorName: labOrders.doctorName,
						clinicalNotes: labOrders.clinicalNotes,
						priceKopecks: labOrders.priceKopecks,
					})
					.from(labOrders)
					.where(
						and(
							eq(labOrders.organizationId, orgId),
							inArray(labOrders.patientId, patientIds),
							inArray(labOrders.status, activeStatuses),
						),
					),
			);
			labOrderRows.push(...rows);
		}

		const ordersByOrgPatient = new Map<string, typeof labOrderRows>();
		for (const order of labOrderRows) {
			const key = `${order.organizationId}:${order.patientId}`;
			const bucket = ordersByOrgPatient.get(key);
			if (bucket) {
				bucket.push(order);
			} else {
				ordersByOrgPatient.set(key, [order]);
			}
		}

		const alerts: ZtlLookAheadAlert[] = [];

		for (const appt of upcomingAppointments) {
			if (!appt.patientId) continue;

			const orders = ordersByOrgPatient.get(`${appt.organizationId}:${appt.patientId}`) ?? [];

			if (orders.length === 0) {
				continue;
			}

			const patientFullName = appt.patientFullName?.trim() || "";
			const doctorName = appt.doctorFullName?.trim() || "";

			const hoursUntil = Math.max(
				0,
				Math.round((appt.startsAt.getTime() - now.getTime()) / (1000 * 60 * 60)),
			);

			const orgTz =
				orgTzByOrg.get(appt.organizationId) ??
				options?.timezone ??
				DEFAULT_CLINIC_TIMEZONE;
			const timeFormatted = formatDateTimeRu(appt.startsAt, orgTz);

			for (const order of orders) {
				const statusRu = LAB_ORDER_STATUS_RU_MAP[order.status] ?? order.status;
				const toothInfo = order.toothFdi ? `зуб ${order.toothFdi}` : "конструкция";
				const materialInfo = order.material ? ` (${order.material})` : "";

				const { urgency, cascadeStage } = classifyZtlLookAheadUrgency(hoursUntil);
				let message = "";

				const patientPart = patientFullName ? ` у ${patientFullName}` : "";
				const shortCode = formatShortEntityCode(order.id, 8);
				if (urgency === "CRITICAL") {
					message = `Срочно: приём сегодня через ${hoursUntil} ч (${timeFormatted})${patientPart}. Наряд ЗТЛ #${shortCode} (${toothInfo}${materialInfo}) в статусе «${statusRu}». Свяжитесь с лабораторией или предупредите пациента до выезда.`;
				} else if (urgency === "HIGH") {
					message = `Завтра примерка через ${hoursUntil} ч (${timeFormatted})${patientPart}. Наряд ЗТЛ #${shortCode} (${toothInfo}${materialInfo}) в статусе «${statusRu}». Проверьте отправку курьером из лаборатории.`;
				} else {
					message = `Напоминание: через ${hoursUntil} ч (${timeFormatted}) приём${patientPart}. Работа (${toothInfo}${materialInfo}) ещё в лаборатории («${statusRu}»). Уточните готовность у техника.`;
				}

				alerts.push({
					id: `ztl_alert_${appt.appointmentId}_${order.id}`,
					organizationId: appt.organizationId,
					appointmentId: appt.appointmentId,
					patientId: appt.patientId,
					patientFullName,
					patientPhone: appt.patientPhone,
					doctorId: appt.doctorUserId,
					doctorName,
					appointmentStartsAt: appt.startsAt.toISOString(),
					hoursUntilAppointment: hoursUntil,
					labOrderId: order.id,
					labOrderStatus: order.status,
					labOrderStatusRu: statusRu,
					toothFdi: order.toothFdi,
					material: order.material,
					dueDate: order.dueDate ? order.dueDate.toISOString() : null,
					urgency,
					cascadeStage,
					message,
					suggestedActions: [
						{
							actionId: "contact_lab_tech",
							title: "Написать технику в WhatsApp",
							payload: {
								labOrderId: order.id,
								patientId: appt.patientId,
								patientName: patientFullName,
								toothFdi: order.toothFdi,
							},
						},
						{
							actionId: "reschedule_patient",
							title: "Перенести прием пациента",
							payload: {
								appointmentId: appt.appointmentId,
								patientId: appt.patientId,
								patientName: patientFullName,
								patientPhone: appt.patientPhone,
							},
						},
					],
					createdAt: now.toISOString(),
				});
			}
		}

		return alerts;
	} catch (err: unknown) {
		logger.error(
			{ err: safeLogError(err), organizationId: options?.organizationId },
			"[ztlLookAheadDaemon] Failed to run ZTL look-ahead scan",
		);
		return [];
	}
}
