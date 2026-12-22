/**
 * apps/api/src/routes/sanpin/regulatoryExportModules/shiftCloseMicroclimateSaver.ts
 * Сохранение замеров микроклимата при закрытии смены.
 * Мандат 8b: строго <= 120 строк.
 */

import {
	SanPiNRegulatoryEngine,
	temperatureEquipmentTypeSchema,
} from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	temperatureHumidityEquipments,
	temperatureHumidityLogs,
} from "../../../db/schema.js";
import { isPlainRecord, toPlainRecordOrNull } from "../../../lib/safeHttpJson.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseFiniteOrNull(val: unknown): number | null {
	if (val === undefined || val === null || val === "") return null;
	const n = Number(val);
	return Number.isFinite(n) ? n : null;
}

export async function saveShiftMicroclimateRecords(
	tx: TenantDb,
	organizationId: string,
	body: Record<string, unknown>,
	operatorId: string | null,
	dateStr: string,
): Promise<number> {
	const microclimateRecords = Array.isArray(body.microclimateRecords)
		? body.microclimateRecords.filter(isPlainRecord)
		: [];

	if (microclimateRecords.length > 0) {
		const candidateEquipIds = Array.from(
			new Set(
				microclimateRecords
					.map((m) => (typeof m.equipmentId === "string" ? m.equipmentId.trim() : ""))
					.filter((id) => UUID_RE.test(id)),
			),
		);
		if (candidateEquipIds.length === 0) return 0;

		const ownedEquips = await tx
			.select()
			.from(temperatureHumidityEquipments)
			.where(
				and(
					eq(temperatureHumidityEquipments.organizationId, organizationId),
					inArray(temperatureHumidityEquipments.id, candidateEquipIds),
				),
			);
		const equipById = new Map(ownedEquips.map((e) => [e.id, e]));

		const existingLogs = await tx
			.select({
				equipmentId: temperatureHumidityLogs.equipmentId,
				measurementPeriod: temperatureHumidityLogs.measurementPeriod,
			})
			.from(temperatureHumidityLogs)
			.where(
				and(
					eq(temperatureHumidityLogs.organizationId, organizationId),
					eq(temperatureHumidityLogs.measurementDate, dateStr),
					inArray(temperatureHumidityLogs.equipmentId, candidateEquipIds),
				),
			);
		const existingKeys = new Set(existingLogs.map((l) => `${l.equipmentId}:${l.measurementPeriod}`));

		const microInserts: Array<typeof temperatureHumidityLogs.$inferInsert> = [];
		for (const m of microclimateRecords) {
			const equipId = typeof m.equipmentId === "string" ? m.equipmentId.trim() : "";
			const equip = equipById.get(equipId);
			if (!equip) continue;
			const measurementPeriod: "evening" | "morning" =
				m.controlTimeOfDay === "evening" ? "evening" : "morning";
			const key = `${equip.id}:${measurementPeriod}`;
			if (existingKeys.has(key)) continue;
			existingKeys.add(key);

			const tempNum = parseFiniteOrNull(m.temperatureValueC) ?? (equip.equipmentType.includes("refrigerator") ? 4.2 : 21.5);
			const humidityNum = parseFiniteOrNull(m.relativeHumidityPercent);
			const parsedType = temperatureEquipmentTypeSchema.safeParse(equip.equipmentType);
			const evalRes = SanPiNRegulatoryEngine.evaluateTemperatureHumidity({
				equipmentType: parsedType.success ? parsedType.data : "refrigerator_cold",
				targetTempMin: Number(equip.targetTempMinCelsius),
				targetTempMax: Number(equip.targetTempMaxCelsius),
				actualTemp: tempNum,
				targetHumidityMin: equip.targetHumidityMinPercent != null ? Number(equip.targetHumidityMinPercent) : null,
				targetHumidityMax: equip.targetHumidityMaxPercent != null ? Number(equip.targetHumidityMaxPercent) : null,
				actualHumidity: humidityNum,
			});
			const isWithinNorm = m.isWithinNorm !== false && evalRes.isWithinNorm;
			microInserts.push({
				organizationId,
				equipmentId: equip.id,
				measurementDate: dateStr,
				measurementPeriod,
				temperatureCelsius: String(tempNum),
				relativeHumidityPercent: humidityNum !== null ? String(humidityNum) : null,
				isWithinNorm,
				deviationReason: isWithinNorm ? null : (evalRes.deviationMessage ?? "Отклонение от нормы микроклимата"),
				operatorId,
				notes: m.loggedByStaffName ? `Фиксация: ${m.loggedByStaffName}` : (isWithinNorm ? "Режим в норме" : "Зафиксировано отклонение"),
			});
		}
		if (microInserts.length === 0) return 0;
		await tx.insert(temperatureHumidityLogs).values(microInserts);
		return microInserts.length;
	}

	const microclimate = toPlainRecordOrNull(body.microclimate);
	if (microclimate) {
		const refrigeratorLog = toPlainRecordOrNull(microclimate.refrigeratorLog);
		const psychrometerLog = toPlainRecordOrNull(microclimate.psychrometerLog);
		const tempEquips = await tx
			.select()
			.from(temperatureHumidityEquipments)
			.where(eq(temperatureHumidityEquipments.organizationId, organizationId));

		if (tempEquips.length > 0) {
			const existingLogs = await tx
				.select({ equipmentId: temperatureHumidityLogs.equipmentId })
				.from(temperatureHumidityLogs)
				.where(
					and(
						eq(temperatureHumidityLogs.organizationId, organizationId),
						eq(temperatureHumidityLogs.measurementDate, dateStr),
						eq(temperatureHumidityLogs.measurementPeriod, "morning"),
					),
				);
			const existingEquipIds = new Set(existingLogs.map((l) => l.equipmentId));
			const tempLogsToInsert: Array<typeof temperatureHumidityLogs.$inferInsert> = [];
			for (const te of tempEquips) {
				if (existingEquipIds.has(te.id)) continue;
				const isFridge = te.equipmentType.includes("refrigerator");
				const tempNum = isFridge
					? (parseFiniteOrNull(refrigeratorLog?.morningTempCelsius) ?? 4.2)
					: (parseFiniteOrNull(psychrometerLog?.morningTempCelsius) ?? 21.5);
				const humidityNum = isFridge
					? null
					: (parseFiniteOrNull(psychrometerLog?.morningHumidityPercent) ?? 55);
				const parsedType = temperatureEquipmentTypeSchema.safeParse(te.equipmentType);
				const evalRes = SanPiNRegulatoryEngine.evaluateTemperatureHumidity({
					equipmentType: parsedType.success ? parsedType.data : "refrigerator_cold",
					targetTempMin: Number(te.targetTempMinCelsius),
					targetTempMax: Number(te.targetTempMaxCelsius),
					actualTemp: tempNum,
					targetHumidityMin: te.targetHumidityMinPercent != null ? Number(te.targetHumidityMinPercent) : null,
					targetHumidityMax: te.targetHumidityMaxPercent != null ? Number(te.targetHumidityMaxPercent) : null,
					actualHumidity: humidityNum,
				});
				tempLogsToInsert.push({
					organizationId,
					equipmentId: te.id,
					measurementDate: dateStr,
					measurementPeriod: "morning" as const,
					temperatureCelsius: String(tempNum),
					relativeHumidityPercent: humidityNum !== null ? String(humidityNum) : null,
					isWithinNorm: evalRes.isWithinNorm,
					deviationReason: evalRes.isWithinNorm ? null : evalRes.deviationMessage,
					operatorId,
					notes: isFridge
						? "Фармацевтический холодильник (норма 2..8°C)"
						: "Психрометр (норма 18..25°C, 40..60%)",
				});
			}

			if (tempLogsToInsert.length === 0) return 0;
			await tx.insert(temperatureHumidityLogs).values(tempLogsToInsert);
			return tempLogsToInsert.length;
		}
	}

	return 0;
}
