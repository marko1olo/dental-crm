/**
 * apps/api/src/db/settings/staffOffboardingSummary.ts
 *
 * Неблокирующий подсчёт будущих активных записей сотрудника при увольнении/деактивации (8e / 08W-B).
 */

import { and, eq, gte, inArray, or, sql } from "drizzle-orm";
import type { TenantDb } from "../rls.js";
import { appointments } from "../schema.js";

const ACTIVE_FUTURE_APPOINTMENT_STATUSES = [
	"planned",
	"confirmed",
	"arrived",
	"in_treatment",
] as const;

export interface StaffOffboardingSummary {
	readonly futureAppointmentsCount: number;
	readonly telegramUnlinkedCount: number;
	readonly sessionsRevokedCount: number;
}

/**
 * Возвращает количество будущих активных записей, где сотрудник назначен врачом или ассистентом.
 * Никогда не блокирует деактивацию — используется для честной сводки администратору.
 */
export async function countStaffFutureAppointmentsInTx(
	tx: TenantDb,
	organizationId: string,
	staffId: string,
): Promise<number> {
	const now = new Date();
	const [row] = await tx
		.select({
			count: sql<number>`count(*)::int`,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				or(
					eq(appointments.doctorUserId, staffId),
					eq(appointments.assistantUserId, staffId),
				),
				gte(appointments.startsAt, now),
				inArray(appointments.status, [...ACTIVE_FUTURE_APPOINTMENT_STATUSES]),
			),
		);
	return row?.count ?? 0;
}
