/**
 * apps/api/src/routes/sanpin/temperatureModules/temperatureAutopilotHandler.ts
 * Фиксация нормы температуры и влажности за смену.
 * Мандат 8b: строго <= 120 строк.
 */

import { resolveValidIanaTimeZone, todayDateKeyInTimeZone } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import { onTenantTxCommit, type TenantDb } from "../../../db/rls.js";
import {
	temperatureHumidityEquipments,
	temperatureHumidityLogs,
} from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import type { SanpinStreamContext } from "../sanpinHandlerContext.js";

async function ensureDefaultEquipments(tx: TenantDb, organizationId: string) {
	let equips = await tx
		.select()
		.from(temperatureHumidityEquipments)
		.where(eq(temperatureHumidityEquipments.organizationId, organizationId));

	if (equips.length === 0) {
		const [fridge] = await tx
			.insert(temperatureHumidityEquipments)
			.values({
				organizationId,
				name: "Фармацевтический холодильник Pozis ХФ-250 (№1)",
				equipmentType: "refrigerator_cold",
				location: "ЦСО / Процедурный кабинет",
				meterDeviceName: "Электронный термометр-гигрометр ТМЦ-1",
				meterSerialNumber: "SN-TM-2026-001",
				targetTempMinCelsius: "2.00",
				targetTempMaxCelsius: "8.00",
			})
			.returning();

		const [room] = await tx
			.insert(temperatureHumidityEquipments)
			.values({
				organizationId,
				name: "Кабинет терапевтической стоматологии №1",
				equipmentType: "room_ambient",
				location: "Основной лечебный блок",
				meterDeviceName: "Психрометрический гигрометр ВИТ-2",
				meterSerialNumber: "VIT2-4412",
				targetTempMinCelsius: "15.00",
				targetTempMaxCelsius: "25.00",
				targetHumidityMinPercent: "30.00",
				targetHumidityMaxPercent: "60.00",
			})
			.returning();

		equips = [fridge, room].filter((item): item is NonNullable<typeof item> => Boolean(item));
	}
	return equips;
}

export async function handlePostTemperatureShiftAutopilot({
	tx,
	principal,
	organizationId,
	request: req,
	reply,
}: SanpinStreamContext) {
	const rawBody = req.body;
	const bodyRecord = typeof rawBody === "object" && rawBody !== null ? rawBody : null;
	const rawDate = bodyRecord && "date" in bodyRecord ? bodyRecord.date : undefined;
	const rawPeriod = bodyRecord && "period" in bodyRecord ? bodyRecord.period : undefined;
	const explicitDate = typeof rawDate === "string" && rawDate.length > 0 ? rawDate : null;
	const measurementPeriod: "morning" | "evening" = rawPeriod === "evening" ? "evening" : "morning";
	const operatorId = principal?.userId ?? null;

	const measurementDate =
		explicitDate ??
		todayDateKeyInTimeZone(resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx)));
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:temp_autopilot:${measurementDate}:${measurementPeriod}`}, 0))`,
	);
	const equips = await ensureDefaultEquipments(tx, organizationId);
	const existingLogs = await tx
		.select({ equipmentId: temperatureHumidityLogs.equipmentId })
		.from(temperatureHumidityLogs)
		.where(
			and(
				eq(temperatureHumidityLogs.organizationId, organizationId),
				eq(temperatureHumidityLogs.measurementDate, measurementDate),
				eq(temperatureHumidityLogs.measurementPeriod, measurementPeriod),
			),
		);
	const alreadyLoggedIds = new Set(existingLogs.map((l) => l.equipmentId));
	const equipsToInsert = equips.filter((tEquip) => !alreadyLoggedIds.has(tEquip.id));
	const createdLogs =
		equipsToInsert.length === 0
			? []
			: await tx
					.insert(temperatureHumidityLogs)
					.values(
						equipsToInsert.map((tEquip) => {
							const isFridge = tEquip.equipmentType.includes("refrigerator");
							return {
								organizationId,
								equipmentId: tEquip.id,
								measurementDate,
								measurementPeriod,
								temperatureCelsius: String(isFridge ? 4.2 : 21.5),
								relativeHumidityPercent: isFridge ? null : String(48),
								isWithinNorm: true,
								deviationReason: null,
								operatorId,
								notes: `Фиксация нормы смены (${measurementPeriod === "morning" ? "утро" : "вечер"}): санитарные нормы`,
							};
						}),
					)
					.returning();

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(organizationId, {
			type: "SANPIN_TEMPERATURE_SHIFT_AUTOPILOT",
			payload: { count: createdLogs.length, measurementDate, measurementPeriod },
		});
	});

	return reply.send({ success: true, count: createdLogs.length, logs: createdLogs });
}
