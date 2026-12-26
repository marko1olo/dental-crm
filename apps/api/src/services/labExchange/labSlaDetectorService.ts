import { formatShortEntityCode, type LabSlaAlertDto } from "@dental/shared";
import { and, asc, eq, gte, lte, notInArray, or } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	appointments,
	dentalLabPartners,
	labOrders,
	proactiveClinicalAlerts,
} from "../../db/schema.js";

const COMPLETED_OR_READY_STATUSES = [
	"received",
	"completed",
	"cancelled",
];

const ACTIVE_APPOINTMENT_STATUSES = ["planned", "confirmed"];

export const LAB_SLA_LOOKAHEAD_HOURS = 24;

export async function scanLabExchangeSlaAlerts(
	tx: TenantDb,
	organizationId: string,
	options?: {
		windowHours?: number | undefined;
		now?: Date | undefined;
		persistAlerts?: boolean | undefined;
	},
): Promise<LabSlaAlertDto[]> {
	const now = options?.now ?? new Date();
	const windowHours = options?.windowHours ?? LAB_SLA_LOOKAHEAD_HOURS;
	const horizonEnd = new Date(now.getTime() + windowHours * 60 * 60 * 1000);

	const rows = await tx
		.select({
			orderId: labOrders.id,
			orderNumber: labOrders.orderNumber,
			orderStatus: labOrders.status,
			toothFdi: labOrders.toothFdi,
			patientId: labOrders.patientId,
			labPartnerId: labOrders.labPartnerId,
			partnerName: dentalLabPartners.name,
			laboratoryName: labOrders.laboratoryName,
			appointmentId: appointments.id,
			appointmentStartsAt: appointments.startsAt,
		})
		.from(labOrders)
		.innerJoin(
			appointments,
			and(
				eq(appointments.organizationId, organizationId),
				or(
					eq(appointments.id, labOrders.linkedAppointmentId),
					eq(appointments.id, labOrders.fittingAppointmentId),
				),
			),
		)
		.leftJoin(
			dentalLabPartners,
			and(
				eq(dentalLabPartners.organizationId, organizationId),
				eq(dentalLabPartners.id, labOrders.labPartnerId),
			),
		)
		.where(
			and(
				eq(labOrders.organizationId, organizationId),
				notInArray(labOrders.status, COMPLETED_OR_READY_STATUSES),
				eq(appointments.isTrainingSandbox, false),
				gte(appointments.startsAt, now),
				lte(appointments.startsAt, horizonEnd),
			),
		)
		.orderBy(asc(appointments.startsAt), asc(labOrders.id));

	// Фильтруем только активные приёмы
	const activeApptRows = await tx
		.select({ id: appointments.id, status: appointments.status })
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				gte(appointments.startsAt, now),
				lte(appointments.startsAt, horizonEnd),
			),
		);
	const activeApptSet = new Set(
		activeApptRows
			.filter((a) => ACTIVE_APPOINTMENT_STATUSES.includes(a.status))
			.map((a) => a.id),
	);

	const alerts: LabSlaAlertDto[] = [];
	for (const row of rows) {
		if (!activeApptSet.has(row.appointmentId)) continue;
		const hoursLeft = Math.max(
			0,
			Math.round(
				((row.appointmentStartsAt.getTime() - now.getTime()) / (60 * 60 * 1000)) *
					10,
			) / 10,
		);
		const severity: "warning" | "critical" =
			hoursLeft <= 6 ? "critical" : "warning";
		const resolvedPartnerName =
			row.partnerName ?? row.laboratoryName ?? "Внешняя лаборатория";
		const orderCode = row.orderNumber ?? formatShortEntityCode(row.orderId, 8);
		const title = `Риск срыва срока ЗТЛ: наряд ${orderCode}`;
		const message = `До приёма осталось ${hoursLeft} ч, но конструкция (${resolvedPartnerName}) ещё в статусе "${row.orderStatus}".`;

		alerts.push({
			labOrderId: row.orderId,
			orderNumber: row.orderNumber,
			labPartnerId: row.labPartnerId,
			labPartnerName: resolvedPartnerName,
			appointmentId: row.appointmentId,
			appointmentStartsAt: row.appointmentStartsAt.toISOString(),
			hoursUntilAppointment: hoursLeft,
			orderStatus: row.orderStatus,
			toothFdi: row.toothFdi,
			severity,
			title,
			message,
		});

		if (options?.persistAlerts !== false) {
			const dedupeKey = `lab_exchange_sla:${row.orderId}:${row.appointmentId}`;
			await tx
				.insert(proactiveClinicalAlerts)
				.values({
					organizationId,
					alertDomain: "ztl_lookahead",
					dedupeKey,
					patientId: row.patientId,
					appointmentId: row.appointmentId,
					severity,
					title,
					message,
					payloadJson: {
						labOrderId: row.orderId,
						orderNumber: row.orderNumber,
						labPartnerId: row.labPartnerId,
						orderStatus: row.orderStatus,
						hoursUntilAppointment: hoursLeft,
					},
					status: "active",
					expiresAt: row.appointmentStartsAt,
				})
				.onConflictDoUpdate({
					target: [
						proactiveClinicalAlerts.organizationId,
						proactiveClinicalAlerts.alertDomain,
						proactiveClinicalAlerts.dedupeKey,
					],
					set: {
						severity,
						title,
						message,
						payloadJson: {
							labOrderId: row.orderId,
							orderNumber: row.orderNumber,
							labPartnerId: row.labPartnerId,
							orderStatus: row.orderStatus,
							hoursUntilAppointment: hoursLeft,
						},
						status: "active",
						expiresAt: row.appointmentStartsAt,
						updatedAt: new Date(),
					},
				});
		}
	}

	return alerts;
}
