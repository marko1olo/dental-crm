import { getClinicDayBoundsUtc, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	resolveValidIanaTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { and, asc, eq, gte, lt } from "drizzle-orm";
import type { TenantDb } from "../../../../db/rls.js";
import {
	bactericidalEquipments,
	bactericidalIrradiatorLogs,
	medicalWasteLogs,
	temperatureHumidityEquipments,
	temperatureHumidityLogs,
} from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import {
	getDefaultBactericidalEquipments,
	getDefaultTemperatureHumidityEquipments,
} from "../shiftAutofillCalculators.js";
import { buildCanonicalShiftWasteRecords } from "../../wasteModules/canonicalShiftWasteRecords.js";

export async function executeShiftBactericidalAndClimateLogs(
	tx: TenantDb,
	organizationId: string,
	todayStr: string,
	operatorId: string | null,
) {
	const tz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
	const effectiveDateStr = wallClockToUtcInTimeZone(todayStr, 8, 0, tz)
		? todayStr
		: getClinicTodayYmd(tz);
	const dayBounds = getClinicDayBoundsUtc(effectiveDateStr, tz);

	let activeEquips = await tx
		.select()
		.from(bactericidalEquipments)
		.where(and(eq(bactericidalEquipments.organizationId, organizationId), eq(bactericidalEquipments.isCommissioned, true)))
		.orderBy(asc(bactericidalEquipments.id))
		.for("update");

	if (activeEquips.length === 0) {
		activeEquips = await tx.insert(bactericidalEquipments).values(getDefaultBactericidalEquipments(organizationId)).returning();
	}
	if (activeEquips.length > 0) {
		const existingBactLogs = await tx
			.select({ equipmentId: bactericidalIrradiatorLogs.equipmentId })
			.from(bactericidalIrradiatorLogs)
			.where(
				and(
					eq(bactericidalIrradiatorLogs.organizationId, organizationId),
					eq(bactericidalIrradiatorLogs.date, effectiveDateStr),
				),
			);
		const alreadyLoggedBactIds = new Set(existingBactLogs.map((r) => r.equipmentId));
		const equipsToLog = activeEquips.filter((e) => !alreadyLoggedBactIds.has(e.id));

		if (equipsToLog.length > 0) {
			const sessStart =
				wallClockToUtcInTimeZone(effectiveDateStr, 8, 0, tz) ?? dayBounds.startUtc;
			const sessEnd =
				wallClockToUtcInTimeZone(effectiveDateStr, 8, 30, tz) ??
				new Date(sessStart.getTime() + 30 * 60_000);
			const bactLogsToInsert = equipsToLog.map((bactEquip) => {
				const currentHours = Number(bactEquip.totalOperatingHours || 0);
				const nextHours = (currentHours + 0.5).toFixed(2);
				return {
					organizationId,
					equipmentId: bactEquip.id,
					date: effectiveDateStr,
					sessionStartTime: sessStart,
					sessionEndTime: sessEnd,
					durationMinutes: 30,
					operatingMode: "continuous_presence" as const,
					cumulativeHoursAfterSession: nextHours,
					operatorId,
					notes: "Автопилот смены: предсменная дезинфекция воздуха",
				};
			});
			await tx.insert(bactericidalIrradiatorLogs).values(bactLogsToInsert);
			for (const bactEquip of equipsToLog) {
				const currentHours = Number(bactEquip.totalOperatingHours || 0);
				const nextHours = (currentHours + 0.5).toFixed(2);
				await tx
					.update(bactericidalEquipments)
					.set({ totalOperatingHours: nextHours, updatedAt: new Date() })
					.where(and(eq(bactericidalEquipments.id, bactEquip.id), eq(bactericidalEquipments.organizationId, organizationId)));
			}
		}
	}

	let tempEquips = await tx.select().from(temperatureHumidityEquipments).where(eq(temperatureHumidityEquipments.organizationId, organizationId));
	if (tempEquips.length === 0) {
		tempEquips = await tx.insert(temperatureHumidityEquipments).values(getDefaultTemperatureHumidityEquipments(organizationId)).returning();
	}
	if (tempEquips.length > 0) {
		const existingTempLogs = await tx
			.select({ equipmentId: temperatureHumidityLogs.equipmentId })
			.from(temperatureHumidityLogs)
			.where(
				and(
					eq(temperatureHumidityLogs.organizationId, organizationId),
					eq(temperatureHumidityLogs.measurementDate, effectiveDateStr),
					eq(temperatureHumidityLogs.measurementPeriod, "morning"),
				),
			);
		const alreadyLoggedTempIds = new Set(existingTempLogs.map((r) => r.equipmentId));
		const tempToInsert = tempEquips.filter((te) => !alreadyLoggedTempIds.has(te.id));
		if (tempToInsert.length > 0) {
			await tx.insert(temperatureHumidityLogs).values(
				tempToInsert.map((te) => ({
					organizationId,
					equipmentId: te.id,
					measurementDate: effectiveDateStr,
					measurementPeriod: "morning" as const,
					temperatureCelsius: te.equipmentType.includes("refrigerator") ? "4.2" : "21.5",
					relativeHumidityPercent: te.equipmentType.includes("refrigerator") ? null : "48",
					isWithinNorm: true,
					deviationReason: null,
					operatorId,
					notes: "Автопилот смены: норма микроклимата",
				})),
			);
		}
	}

	const [existingWasteDay] = await tx
		.select({ id: medicalWasteLogs.id })
		.from(medicalWasteLogs)
		.where(
			and(
				eq(medicalWasteLogs.organizationId, organizationId),
				gte(medicalWasteLogs.logDate, dayBounds.startUtc),
				lt(medicalWasteLogs.logDate, dayBounds.endUtc),
			),
		)
		.limit(1);
	if (!existingWasteDay) {
		const wasteDate = wallClockToUtcInTimeZone(effectiveDateStr, 18, 0, tz) ?? dayBounds.startUtc;
		const wasteRecords = buildCanonicalShiftWasteRecords({
			organizationId,
			logDate: wasteDate,
			operatorId,
			dateStr: effectiveDateStr,
			defaultOperatorName: "Медсестра ЦСО",
		});
		await tx.insert(medicalWasteLogs).values(wasteRecords);
	}
}
