/**
 * apps/api/src/routes/sanpin/regulatoryExportModules/shiftCloseBactericidalSaver.ts
 * Сохранение наработки бактерицидных облучателей и рециркуляторов при закрытии смены.
 * Мандат 8b: строго <= 120 строк.
 */

import { getClinicDayBoundsUtc } from "@dental/shared/time/clinicTime";
import {
	resolveValidIanaTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	bactericidalEquipments,
	bactericidalIrradiatorLogs,
} from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import {
	calculateBactericidalLampResource,
	calculateCumulativeOperatingHours,
} from "../bactericidalModules/bactericidalHoursCalculator.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function saveShiftBactericidalRecords(
	tx: TenantDb,
	organizationId: string,
	body: Record<string, unknown>,
	operatorId: string | null,
	dateStr: string,
	operatorName: string,
	clinicTz?: string | null,
): Promise<number> {
	const tz = resolveValidIanaTimeZone(clinicTz);
	const startTime =
		wallClockToUtcInTimeZone(dateStr, 8, 0, tz) ??
		getClinicDayBoundsUtc(dateStr, tz).startUtc;

	const rawRecords =
		body.bactericidalRecords ??
		body.bactericidalLogs ??
		body.bactericidalIrradiatorLogs;

	if (Array.isArray(rawRecords) && rawRecords.length > 0) {
		const validRecords: Array<{ rec: Record<string, unknown>; equipmentId: string; durationMinutes: number }> = [];
		for (const rec of rawRecords) {
			if (!isPlainRecord(rec)) continue;
			const equipmentId = typeof rec.equipmentId === "string" ? rec.equipmentId.trim() : "";
			if (!equipmentId || !UUID_RE.test(equipmentId)) continue;
			let durationMinutes = 360;
			if (rec.durationMinutes !== undefined && rec.durationMinutes !== null && rec.durationMinutes !== "") {
				const parsedDur = Number(rec.durationMinutes);
				if (!Number.isFinite(parsedDur) || parsedDur <= 0) {
					throw new RangeError("Длительность работы бактерицидного облучателя (durationMinutes) должна быть положительным числом.");
				}
				durationMinutes = Math.round(parsedDur);
			}
			validRecords.push({ rec, equipmentId, durationMinutes });
		}
		if (validRecords.length === 0) return 0;

		const sortedIds = Array.from(new Set(validRecords.map((v) => v.equipmentId))).sort();
		const lockedEquips = await tx
			.select()
			.from(bactericidalEquipments)
			.where(
				and(
					eq(bactericidalEquipments.organizationId, organizationId),
					inArray(bactericidalEquipments.id, sortedIds),
				),
			)
			.orderBy(asc(bactericidalEquipments.id))
			.for("update");
		const equipById = new Map(lockedEquips.map((e) => [e.id, e]));

		const existingLogs = await tx
			.select({ equipmentId: bactericidalIrradiatorLogs.equipmentId })
			.from(bactericidalIrradiatorLogs)
			.where(
				and(
					eq(bactericidalIrradiatorLogs.organizationId, organizationId),
					eq(bactericidalIrradiatorLogs.date, dateStr),
					inArray(bactericidalIrradiatorLogs.equipmentId, sortedIds),
				),
			);
		const alreadyLogged = new Set(existingLogs.map((l) => l.equipmentId));

		let count = 0;
		for (const { rec, equipmentId, durationMinutes } of validRecords) {
			const eqItem = equipById.get(equipmentId);
			if (!eqItem || alreadyLogged.has(eqItem.id)) continue;

			const prevHours = Number(eqItem.totalOperatingHours);
			const newTotalHours = calculateCumulativeOperatingHours(prevHours, durationMinutes);
			const lampLife = calculateBactericidalLampResource(newTotalHours, eqItem.maxLampHours);
			eqItem.totalOperatingHours = String(newTotalHours);
			alreadyLogged.add(eqItem.id);

			await tx
				.update(bactericidalEquipments)
				.set({
					totalOperatingHours: String(newTotalHours),
					lampStatus: lampLife.status,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(bactericidalEquipments.id, eqItem.id),
						eq(bactericidalEquipments.organizationId, organizationId),
					),
				);

			const endTime = new Date(startTime.getTime() + durationMinutes * 60 * 1000);

			await tx.insert(bactericidalIrradiatorLogs).values({
				organizationId,
				equipmentId: eqItem.id,
				date: dateStr,
				sessionStartTime: startTime,
				sessionEndTime: endTime,
				durationMinutes,
				operatingMode: String(rec.operatingMode || "continuous_presence"),
				cumulativeHoursAfterSession: String(newTotalHours),
				operatorId,
				notes: String(rec.notes || `Рециркулятор воздуха. Фиксация смены: ${operatorName}`),
			});
			count++;
		}
		return count;
	}

	const activeEquipments = await tx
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

	if (activeEquipments.length === 0) return 0;

	const existingLogs = await tx
		.select({ equipmentId: bactericidalIrradiatorLogs.equipmentId })
		.from(bactericidalIrradiatorLogs)
		.where(
			and(
				eq(bactericidalIrradiatorLogs.organizationId, organizationId),
				eq(bactericidalIrradiatorLogs.date, dateStr),
			),
		);
	const alreadyLogged = new Set(existingLogs.map((l) => l.equipmentId));

	const durationMinutes = 360;
	let inserted = 0;
	for (const eqItem of activeEquipments) {
		if (alreadyLogged.has(eqItem.id)) continue;
		const prevHours = Number(eqItem.totalOperatingHours);
		const newTotalHours = calculateCumulativeOperatingHours(prevHours, durationMinutes);
		const lampLife = calculateBactericidalLampResource(newTotalHours, eqItem.maxLampHours);

		await tx
			.update(bactericidalEquipments)
			.set({
				totalOperatingHours: String(newTotalHours),
				lampStatus: lampLife.status,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(bactericidalEquipments.id, eqItem.id),
					eq(bactericidalEquipments.organizationId, organizationId),
				),
			);

		const endTime = new Date(startTime.getTime() + durationMinutes * 60 * 1000);

		await tx.insert(bactericidalIrradiatorLogs).values({
			organizationId,
			equipmentId: eqItem.id,
			date: dateStr,
			sessionStartTime: startTime,
			sessionEndTime: endTime,
			durationMinutes,
			operatingMode: "continuous_presence",
			cumulativeHoursAfterSession: String(newTotalHours),
			operatorId,
			notes: `Автоматический учет смены (6 ч / 360 мин). Ответственный: ${operatorName}`,
		});
		inserted++;
	}

	return inserted;
}
