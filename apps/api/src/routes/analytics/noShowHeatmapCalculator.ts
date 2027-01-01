import { parseStrictFiniteNumber } from "@dental/shared";
import { and, eq, gte, lte, sql, type Column } from "drizzle-orm";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import { appointments, organizations } from "../../db/schema.js";
import { inClinicZone } from "../../services/reports/managerReports.js";
import { isNotSandboxAppointmentSql } from "../../services/finance/trainingSandboxIsolation.js";
import {
	hasExplicitClinicScheduleWorkHours,
	resolveClinicScheduleWorkHours,
} from "./executiveKpiDateUtils.js";

export interface HeatmapCell {
	dayOfWeek: number;
	dayName: string;
	hour: number;
	cancelledCount: number;
	noShowCount: number;
	totalLost: number;
}

export interface NoShowHeatmap {
	totalCancelled: number;
	totalNoShow: number;
	peakDay: string | null;
	peakHour: number | null;
	cells: HeatmapCell[];
}

function withDateFilter(
	orgId: string,
	orgCol: Column,
	dateCol?: Column,
	startDate?: Date,
	endDate?: Date,
) {
	const conditions = [eq(orgCol, orgId)];
	if (startDate && dateCol) conditions.push(gte(dateCol, startDate));
	if (endDate && dateCol) conditions.push(lte(dateCol, endDate));
	return and(...conditions);
}

/**
 * 6. No-Show & Cancellation Heatmap
 * Диапазон часов строится по реальному графику клиники и фактическим записям (без жёсткого 8..21).
 */
export async function calculateNoShowHeatmap(
	orgId: string,
	startDate?: Date,
	cohortZone?: string | null,
	executor?: TenantDb,
	endDate?: Date,
	clinicScheduleRaw?: unknown,
): Promise<NoShowHeatmap> {
	const noShowTimeBucket = inClinicZone(
		appointments.startsAt,
		cohortZone ?? null,
	);
	const dowExpr = sql`extract(isodow from ${noShowTimeBucket})::int`;
	const hourExpr = sql`extract(hour from ${noShowTimeBucket})::int`;

	const runQuery = async (tx: TenantDb) => {
		const rows = await tx
			.select({
				dayOfWeek: dowExpr,
				hour: hourExpr,
				status: appointments.status,
				count: sql<number>`count(*)::int`,
			})
			.from(appointments)
			.where(
				and(
					withDateFilter(orgId, appointments.organizationId, appointments.startsAt, startDate, endDate),
					isNotSandboxAppointmentSql(),
					sql`${appointments.status} in ('cancelled', 'no_show')`,
				),
			)
			.groupBy(dowExpr, hourExpr, appointments.status);

		let scheduleRaw = clinicScheduleRaw;
		if (scheduleRaw === undefined) {
			const [orgRow] = await tx
				.select({ clinicSchedule: organizations.clinicSchedule })
				.from(organizations)
				.where(eq(organizations.id, orgId))
				.limit(1);
			scheduleRaw = orgRow?.clinicSchedule ?? null;
		}
		return { noShowRaw: rows, scheduleRaw };
	};

	const { noShowRaw, scheduleRaw } = executor
		? await runQuery(executor)
		: await withTenantReadCtx(orgId, runQuery);

	const DAY_NAMES = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
	const DAY_FULL_NAMES = [
		"Понедельник",
		"Вторник",
		"Среда",
		"Четверг",
		"Пятница",
		"Суббота",
		"Воскресенье",
	];

	const matrix = new Map<string, { cancelled: number; noShow: number }>();
	let totalCancelled = 0;
	let totalNoShow = 0;
	let minHour: number | null = null;
	let maxHour: number | null = null;

	if (hasExplicitClinicScheduleWorkHours(scheduleRaw)) {
		const spec = resolveClinicScheduleWorkHours(scheduleRaw);
		if (spec.workdayEndMinutes > spec.workdayStartMinutes) {
			const startHr = Math.max(0, Math.min(23, Math.floor(spec.workdayStartMinutes / 60)));
			const endHr = Math.max(startHr, Math.min(23, Math.ceil(spec.workdayEndMinutes / 60) - 1));
			minHour = startHr;
			maxHour = endHr;
		}
	}

	for (const row of noShowRaw) {
		const dow = parseStrictFiniteNumber(row.dayOfWeek) ?? 1;
		const hr = Math.max(0, Math.min(23, Math.floor(parseStrictFiniteNumber(row.hour) ?? 0)));
		const rawCnt = parseStrictFiniteNumber(row.count);
		const cnt = rawCnt !== null && rawCnt > 0 ? Math.floor(rawCnt) : 0;
		minHour = minHour === null ? hr : Math.min(minHour, hr);
		maxHour = maxHour === null ? hr : Math.max(maxHour, hr);
		const key = `${dow}_${hr}`;
		let cell = matrix.get(key);
		if (!cell) {
			cell = { cancelled: 0, noShow: 0 };
			matrix.set(key, cell);
		}
		if (row.status === "cancelled") {
			cell.cancelled += cnt;
			totalCancelled += cnt;
		} else if (row.status === "no_show") {
			cell.noShow += cnt;
			totalNoShow += cnt;
		}
	}

	const heatmapCells: HeatmapCell[] = [];
	let peakLost = 0;
	let peakDayIdx: number | null = null;
	let peakHour: number | null = null;

	if (minHour !== null && maxHour !== null) {
		for (let dow = 1; dow <= 7; dow++) {
			for (let hr = minHour; hr <= maxHour; hr++) {
				const key = `${dow}_${hr}`;
				const entry = matrix.get(key) || { cancelled: 0, noShow: 0 };
				const totalLost = entry.cancelled + entry.noShow;
				if (totalLost > peakLost) {
					peakLost = totalLost;
					peakDayIdx = dow - 1;
					peakHour = hr;
				}
				heatmapCells.push({
					dayOfWeek: dow,
					dayName: DAY_NAMES[dow - 1] ?? `День ${dow}`,
					hour: hr,
					cancelledCount: entry.cancelled,
					noShowCount: entry.noShow,
					totalLost,
				});
			}
		}
	}

	return {
		totalCancelled,
		totalNoShow,
		peakDay:
			peakDayIdx !== null ? (DAY_FULL_NAMES[peakDayIdx] ?? null) : null,
		peakHour,
		cells: heatmapCells,
	};
}
