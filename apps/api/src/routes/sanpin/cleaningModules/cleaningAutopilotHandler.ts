/**
 * apps/api/src/routes/sanpin/cleaningModules/cleaningAutopilotHandler.ts
 * Формирование месячного графика генеральных уборок.
 * Мандат 8b: строго <= 120 строк.
 */

import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import {
	resolveValidIanaTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { onTenantTxCommit } from "../../../db/rls.js";
import { generalCleaningLogs } from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import type { SanpinStreamContext } from "../sanpinHandlerContext.js";

const DEFAULT_CLINIC_ROOMS = [
	{ name: "Кабинет № 1 (Терапия)", area: "24.5" },
	{ name: "Кабинет № 2 (Ортопедия)", area: "22.0" },
	{ name: "Операционная / Хирургический кабинет", area: "32.5" },
	{ name: "Стерилизационная (ЦСО)", area: "18.0" },
];

export async function handlePostCleaningAutopilotMonth({
	tx,
	principal,
	organizationId,
	reply,
}: SanpinStreamContext) {
	const now = new Date();
	const tz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
	const localParts = getClinicWallClockParts(now, tz);
	const year = localParts.year;
	const monthNum = localParts.month;

	const daysInMonth = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
	const cleaningDays: number[] = [];
	for (let day = 1; day <= daysInMonth; day += 7) {
		cleaningDays.push(day);
	}

	const monthPrefix = `${year}-${String(monthNum).padStart(2, "0")}`;
	const monthStart = `${monthPrefix}-01`;
	const monthEnd = `${monthPrefix}-${String(daysInMonth).padStart(2, "0")}`;

	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:cleaning_autopilot:${monthStart}`}, 0))`,
	);

	const existing = await tx
		.select({
			scheduledDate: generalCleaningLogs.scheduledDate,
			roomName: generalCleaningLogs.roomName,
		})
		.from(generalCleaningLogs)
		.where(
			and(
				eq(generalCleaningLogs.organizationId, organizationId),
				gte(generalCleaningLogs.scheduledDate, monthStart),
				lte(generalCleaningLogs.scheduledDate, monthEnd),
			),
		);

	const existingKeys = new Set(existing.map((e) => `${e.scheduledDate}::${e.roomName}`));

	const entriesToInsert: Array<typeof generalCleaningLogs.$inferInsert> = [];

	for (const day of cleaningDays) {
		const scheduledDateStr = `${monthPrefix}-${String(day).padStart(2, "0")}`;
		const actualDate =
			wallClockToUtcInTimeZone(scheduledDateStr, 8, 0, tz) ??
			new Date(Date.UTC(year, monthNum - 1, day, 8, 0, 0));

		for (const room of DEFAULT_CLINIC_ROOMS) {
			const key = `${scheduledDateStr}::${room.name}`;
			if (existingKeys.has(key)) continue;

			entriesToInsert.push({
				organizationId,
				cleaningType: "general",
				scheduledDate: scheduledDateStr,
				actualDateTime: actualDate,
				roomName: room.name,
				treatedAreaM2: room.area,
				disinfectantName: "Аламинол 1.5%",
				activeIngredient: "ЧАС + Глутаровый альдегид",
				solutionConcentrationPercent: "1.5",
				applicationMethod: "wiping",
				exposureTimeMinutes: 60,
				uvIrradiationMinutes: 60,
				ventilationMinutes: 15,
				operatorId: principal?.userId ?? null,
				status: "scheduled",
				notes: "График генеральных уборок (интервал 7 дней)",
			});
		}
	}

	const created =
		entriesToInsert.length === 0
			? []
			: await tx.insert(generalCleaningLogs).values(entriesToInsert).returning();

	if (created.length > 0) {
		onTenantTxCommit(() => {
			for (const log of created) {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "SANPIN_CLEANING_ADDED",
					payload: log,
				});
			}
		});
	}

	return reply.code(201).send({
		message: created.length > 0
			? `График генеральных уборок сформирован на месяц (${created.length} записей, интервал 7 дней)`
			: "График генеральных уборок на этот месяц уже сформирован.",
		count: created.length,
	});
}
