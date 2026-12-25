import { getClinicDayBoundsUtc, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	formatDateKeyInTimeZone,
	parseStrictFiniteNumber,
	resolveValidIanaTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { TenantDb } from "../../../../db/rls.js";
import {
	bactericidalEquipments,
	bactericidalIrradiatorLogs,
	medicalWasteLogs,
	temperatureHumidityEquipments,
	temperatureHumidityLogs,
	users,
} from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import {
	getDefaultBactericidalEquipments,
	getDefaultTemperatureHumidityEquipments,
} from "../shiftAutofillCalculators.js";
import { buildCanonicalShiftWasteRecords } from "../../wasteModules/canonicalShiftWasteRecords.js";
import { chunkBatchRows } from "../../../../routes/treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";

/**
 * Пакетное заполнение журналов бакламп, термогигрометров и медотходов сразу для набора дат
 * (устраняет 8N SQL round-trips при ретроспективном автозаполнении batchDays).
 */
export async function executeBatchShiftBactericidalAndClimateLogs(
	tx: TenantDb,
	organizationId: string,
	rawDates: readonly string[],
	operatorId: string | null,
	preloadedTimeZone?: string,
) {
	if (rawDates.length === 0) return;

	const tz = resolveValidIanaTimeZone(
		preloadedTimeZone ?? (await clinicTimeZone(organizationId, tx)),
	);
	const fallbackToday = getClinicTodayYmd(tz);
	const uniqueSortedDates = Array.from(
		new Set(
			rawDates.map((d) =>
				wallClockToUtcInTimeZone(d, 8, 0, tz) ? d : fallbackToday,
			),
		),
	).sort((a, b) => a.localeCompare(b));
	if (uniqueSortedDates.length === 0) return;

	const boundsByDate = new Map(
		uniqueSortedDates.map((dateStr) => [dateStr, getClinicDayBoundsUtc(dateStr, tz)]),
	);

	// 1. Бактерицидные облучатели: 1 SELECT equipments + 1 SELECT existing logs + 1 batch INSERT + 1 UPDATE FROM VALUES
	let activeEquips = await tx
		.select()
		.from(bactericidalEquipments)
		.where(
			and(
				eq(bactericidalEquipments.organizationId, organizationId),
				eq(bactericidalEquipments.isCommissioned, true),
			),
		)
		.orderBy(asc(bactericidalEquipments.id))
		.for("update");

	if (activeEquips.length === 0) {
		activeEquips = await tx
			.insert(bactericidalEquipments)
			.values(getDefaultBactericidalEquipments(organizationId))
			.returning();
	}

	if (activeEquips.length > 0) {
		const existingBactLogs: Array<{ equipmentId: string; date: string }> = [];
		for (const chunkDates of chunkBatchRows(uniqueSortedDates)) {
			const rows = await tx
				.select({
					equipmentId: bactericidalIrradiatorLogs.equipmentId,
					date: bactericidalIrradiatorLogs.date,
				})
				.from(bactericidalIrradiatorLogs)
				.where(
					and(
						eq(bactericidalIrradiatorLogs.organizationId, organizationId),
						inArray(bactericidalIrradiatorLogs.date, chunkDates),
					),
				);
			existingBactLogs.push(...rows);
		}
		const existingBactKeys = new Set(
			existingBactLogs.map((r) => `${r.date}:${r.equipmentId}`),
		);

		const runningHoursByEquip = new Map<string, number>(
			activeEquips.map((e) => {
				const parsedHours = parseStrictFiniteNumber(e.totalOperatingHours);
				if (parsedHours === null) {
					throw new RangeError(
						`Некорректная наработка бактерицидного оборудования ${e.id}: ${String(e.totalOperatingHours)}`,
					);
				}
				return [e.id, parsedHours];
			}),
		);
		const dirtyEquipIds = new Set<string>();
		const bactLogsToInsert: Array<typeof bactericidalIrradiatorLogs.$inferInsert> = [];

		for (const dateStr of uniqueSortedDates) {
			const dayBounds = boundsByDate.get(dateStr);
			if (!dayBounds) continue;
			const sessStart =
				wallClockToUtcInTimeZone(dateStr, 8, 0, tz) ?? dayBounds.startUtc;
			const sessEnd =
				wallClockToUtcInTimeZone(dateStr, 8, 30, tz) ??
				new Date(sessStart.getTime() + 30 * 60_000);
			for (const bactEquip of activeEquips) {
				if (existingBactKeys.has(`${dateStr}:${bactEquip.id}`)) continue;
				const currentHours = runningHoursByEquip.get(bactEquip.id) ?? 0;
				const nextHoursNum = Number((currentHours + 0.5).toFixed(2));
				const nextHoursStr = nextHoursNum.toFixed(2);
				runningHoursByEquip.set(bactEquip.id, nextHoursNum);
				dirtyEquipIds.add(bactEquip.id);
				bactLogsToInsert.push({
					organizationId,
					equipmentId: bactEquip.id,
					date: dateStr,
					sessionStartTime: sessStart,
					sessionEndTime: sessEnd,
					durationMinutes: 30,
					operatingMode: "continuous_presence" as const,
					cumulativeHoursAfterSession: nextHoursStr,
					operatorId,
					notes: "Автопилот смены: предсменная дезинфекция воздуха",
				});
			}
		}

		if (bactLogsToInsert.length > 0) {
			for (const chunk of chunkBatchRows(bactLogsToInsert)) {
				await tx.insert(bactericidalIrradiatorLogs).values(chunk);
			}
		}

		const equipUpdates = Array.from(dirtyEquipIds)
			.sort((a, b) => a.localeCompare(b))
			.map((id) => ({
				id,
				totalOperatingHours: (runningHoursByEquip.get(id) ?? 0).toFixed(2),
			}));
		const nowEquip = new Date();
		if (equipUpdates.length === 1 && equipUpdates[0]) {
			const upd = equipUpdates[0];
			await tx
				.update(bactericidalEquipments)
				.set({ totalOperatingHours: upd.totalOperatingHours, updatedAt: nowEquip })
				.where(
					and(
						eq(bactericidalEquipments.id, upd.id),
						eq(bactericidalEquipments.organizationId, organizationId),
					),
				);
		} else if (equipUpdates.length > 1) {
			for (const chunk of chunkBatchRows(equipUpdates)) {
				const valuesSql = sql.join(
					chunk.map((u) => sql`(${u.id}::uuid, ${u.totalOperatingHours}::numeric(8,2))`),
					sql`, `,
				);
				await tx.execute(sql`
					UPDATE bactericidal_equipments AS be
					SET
						total_operating_hours = v.total_operating_hours,
						updated_at = ${nowEquip}
					FROM (VALUES ${valuesSql}) AS v(id, total_operating_hours)
					WHERE be.id = v.id
						AND be.organization_id = ${organizationId}::uuid
				`);
			}
		}
	}

	// 2. Термогигрометры: 1 SELECT equipments + 1 SELECT existing logs + 1 batch INSERT
	let tempEquips = await tx
		.select()
		.from(temperatureHumidityEquipments)
		.where(eq(temperatureHumidityEquipments.organizationId, organizationId));
	if (tempEquips.length === 0) {
		tempEquips = await tx
			.insert(temperatureHumidityEquipments)
			.values(getDefaultTemperatureHumidityEquipments(organizationId))
			.returning();
	}
	if (tempEquips.length > 0) {
		const existingTempLogs: Array<{ equipmentId: string; measurementDate: string }> = [];
		for (const chunkDates of chunkBatchRows(uniqueSortedDates)) {
			const rows = await tx
				.select({
					equipmentId: temperatureHumidityLogs.equipmentId,
					measurementDate: temperatureHumidityLogs.measurementDate,
				})
				.from(temperatureHumidityLogs)
				.where(
					and(
						eq(temperatureHumidityLogs.organizationId, organizationId),
						inArray(temperatureHumidityLogs.measurementDate, chunkDates),
						eq(temperatureHumidityLogs.measurementPeriod, "morning"),
					),
				);
			existingTempLogs.push(...rows);
		}
		const existingTempKeys = new Set(
			existingTempLogs.map((r) => `${r.measurementDate}:${r.equipmentId}`),
		);
		const tempToInsert: Array<typeof temperatureHumidityLogs.$inferInsert> = [];
		for (const dateStr of uniqueSortedDates) {
			for (const te of tempEquips) {
				if (existingTempKeys.has(`${dateStr}:${te.id}`)) continue;
				tempToInsert.push({
					organizationId,
					equipmentId: te.id,
					measurementDate: dateStr,
					measurementPeriod: "morning" as const,
					temperatureCelsius: te.equipmentType.includes("refrigerator") ? "4.2" : "21.5",
					relativeHumidityPercent: te.equipmentType.includes("refrigerator") ? null : "48",
					isWithinNorm: true,
					deviationReason: null,
					operatorId,
					notes: "Автопилот смены: норма микроклимата",
				});
			}
		}
		if (tempToInsert.length > 0) {
			for (const chunk of chunkBatchRows(tempToInsert)) {
				await tx.insert(temperatureHumidityLogs).values(chunk);
			}
		}
	}

	// 3. Медицинские отходы: 1 range SELECT + 1 batch INSERT
	let minStartUtc: Date | null = null;
	let maxEndUtc: Date | null = null;
	for (const bounds of boundsByDate.values()) {
		if (!minStartUtc || bounds.startUtc < minStartUtc) minStartUtc = bounds.startUtc;
		if (!maxEndUtc || bounds.endUtc > maxEndUtc) maxEndUtc = bounds.endUtc;
	}
	const existingWasteDates = new Set<string>();
	if (minStartUtc && maxEndUtc) {
		const existingWasteRows = await tx
			.select({ logDate: medicalWasteLogs.logDate })
			.from(medicalWasteLogs)
			.where(
				and(
					eq(medicalWasteLogs.organizationId, organizationId),
					gte(medicalWasteLogs.logDate, minStartUtc),
					lt(medicalWasteLogs.logDate, maxEndUtc),
				),
			);
		for (const row of existingWasteRows) {
			if (row.logDate) {
				existingWasteDates.add(formatDateKeyInTimeZone(new Date(row.logDate), tz));
			}
		}
	}

	let resolvedOperatorName = "";
	if (operatorId) {
		const [staffRow] = await tx
			.select({ fullName: users.fullName })
			.from(users)
			.where(
				and(
					eq(users.id, operatorId),
					eq(users.organizationId, organizationId),
				),
			)
			.limit(1);
		resolvedOperatorName = staffRow?.fullName?.trim() ?? "";
	}

	const wasteToInsert: Array<typeof medicalWasteLogs.$inferInsert> = [];
	for (const dateStr of uniqueSortedDates) {
		if (existingWasteDates.has(dateStr)) continue;
		const dayBounds = boundsByDate.get(dateStr);
		if (!dayBounds) continue;
		const wasteDate = wallClockToUtcInTimeZone(dateStr, 18, 0, tz) ?? dayBounds.startUtc;
		const wasteRecords = buildCanonicalShiftWasteRecords({
			organizationId,
			logDate: wasteDate,
			operatorId,
			dateStr,
			defaultOperatorName: resolvedOperatorName,
		});
		wasteToInsert.push(...wasteRecords);
	}
	if (wasteToInsert.length > 0) {
		for (const chunk of chunkBatchRows(wasteToInsert)) {
			await tx.insert(medicalWasteLogs).values(chunk);
		}
	}
}

export async function executeShiftBactericidalAndClimateLogs(
	tx: TenantDb,
	organizationId: string,
	todayStr: string,
	operatorId: string | null,
	preloadedTimeZone?: string,
) {
	return executeBatchShiftBactericidalAndClimateLogs(
		tx,
		organizationId,
		[todayStr],
		operatorId,
		preloadedTimeZone,
	);
}
