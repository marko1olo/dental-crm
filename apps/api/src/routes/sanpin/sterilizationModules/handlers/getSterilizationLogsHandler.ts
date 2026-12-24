/**
 * apps/api/src/routes/sanpin/sterilizationModules/handlers/getSterilizationLogsHandler.ts
 *
 * Обработчик получения журнала стерилизации и циклов автоклавирования.
 * Мандат 8b: строго <= 120 строк.
 */

import { getPeriodStartInTimeZone, resolveValidIanaTimeZone } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { TenantDb } from "../../../../db/rls.js";
import { sterilizationLogs, users } from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";

export async function handleGetSterilizationLogs({
	tx,
	organizationId,
	request: req,
}: {
	tx: TenantDb;
	organizationId: string;
	request: FastifyRequest;
}) {
	const rawQuery =
		typeof req.query === "object" && req.query !== null ? req.query : {};
	const period =
		"period" in rawQuery &&
		(rawQuery.period === "day" ||
			rawQuery.period === "week" ||
			rawQuery.period === "month" ||
			rawQuery.period === "all")
			? rawQuery.period
			: undefined;
	const autoclaveId =
		"autoclaveId" in rawQuery && typeof rawQuery.autoclaveId === "string"
			? rawQuery.autoclaveId
			: undefined;
	const search =
		"search" in rawQuery && typeof rawQuery.search === "string"
			? rawQuery.search
			: undefined;
	const now = new Date();
	let dateThreshold: Date | null = null;

	if (period === "day" || period === "week" || period === "month") {
		const resolvedTz = resolveValidIanaTimeZone(
			await clinicTimeZone(organizationId, tx),
			DEFAULT_CLINIC_TIMEZONE,
		);
		dateThreshold = getPeriodStartInTimeZone(period, resolvedTz, now);
	}

	const conditions = [eq(sterilizationLogs.organizationId, organizationId)];

	if (dateThreshold) {
		conditions.push(gte(sterilizationLogs.timestamp, dateThreshold));
	}

	if (autoclaveId && autoclaveId !== "all") {
		conditions.push(eq(sterilizationLogs.autoclaveId, autoclaveId));
	}

	const logs = await tx
		.select({
			id: sterilizationLogs.id,
			organizationId: sterilizationLogs.organizationId,
			deviceName: sterilizationLogs.deviceName,
			autoclaveId: sterilizationLogs.autoclaveId,
			serialNumber: sterilizationLogs.autoclaveId,
			cycleNumber: sterilizationLogs.cycleNumber,
			temperatureCelsius: sterilizationLogs.temperatureCelsius,
			pressureBar: sterilizationLogs.pressureBar,
			itemsDescription: sql<string>`coalesce(nullif(split_part(${sterilizationLogs.itemsDescription}, ' | ', 1), ''), ${sterilizationLogs.itemsDescription})`,
			operatorId: sterilizationLogs.operatorId,
			operatorName: sql<string>`coalesce(${users.fullName}, 'Медсестра ЦСО')`,
			barcode: sterilizationLogs.barcode,
			status: sterilizationLogs.status,
			passedIndicator: sterilizationLogs.passedIndicator,
			packagingType: sterilizationLogs.packagingType,
			expiresAt: sterilizationLogs.expiresAt,
			indicatorType: sterilizationLogs.indicatorType,
			cycleMode: sterilizationLogs.cycleMode,
			temperatureSet: sterilizationLogs.temperatureSet,
			pressureSet: sterilizationLogs.pressureSet,
			durationMin: sterilizationLogs.durationMin,
			notes: sql<string | null>`case when position(' | ' in coalesce(${sterilizationLogs.itemsDescription}, '')) > 0 then substring(${sterilizationLogs.itemsDescription} from position(' | ' in ${sterilizationLogs.itemsDescription}) + 3) else null end`,
			timestamp: sterilizationLogs.timestamp,
			createdAt: sterilizationLogs.createdAt,
		})
		.from(sterilizationLogs)
		.leftJoin(
			users,
			and(
				eq(users.id, sterilizationLogs.operatorId),
				eq(users.organizationId, organizationId),
			),
		)
		.where(and(...conditions))
		.orderBy(desc(sterilizationLogs.timestamp));

	if (search && search.trim()) {
		const q = search.trim().toLowerCase();
		return logs.filter(
			(l) =>
				l.barcode?.toLowerCase().includes(q) ||
				l.itemsDescription?.toLowerCase().includes(q) ||
				l.deviceName?.toLowerCase().includes(q) ||
				l.operatorName?.toLowerCase().includes(q),
		);
	}

	return logs;
}

export const handleGetSanpinCycles = handleGetSterilizationLogs;
