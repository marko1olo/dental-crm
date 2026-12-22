/**
 * apps/api/src/routes/sanpin/wasteModules/medicalWasteQuickShiftHandler.ts
 * Фиксация пакета отходов смены (Класс А и Б).
 * Мандат 8b: строго <= 120 строк.
 */

import { getClinicDayBoundsUtc } from "@dental/shared/time/clinicTime";
import {
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { onTenantTxCommit } from "../../../db/rls.js";
import { medicalWasteLogs } from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import type { SanpinStreamContext } from "../sanpinHandlerContext.js";

export async function handlePostMedicalWasteQuickShiftBundle({
	tx,
	principal,
	organizationId,
	reply,
}: SanpinStreamContext) {
	const responsibleStaffId = principal?.userId ?? null;
	const tz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
	const todayKey = todayDateKeyInTimeZone(tz);
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:waste_quick:${todayKey}`}, 0))`,
	);
	const dayBounds = getClinicDayBoundsUtc(todayKey, tz);
	const existingToday = await tx
		.select()
		.from(medicalWasteLogs)
		.where(
			and(
				eq(medicalWasteLogs.organizationId, organizationId),
				gte(medicalWasteLogs.logDate, dayBounds.startUtc),
				lt(medicalWasteLogs.logDate, dayBounds.endUtc),
			),
		);
	if (existingToday.length > 0) {
		return reply.code(200).send({
			message: "Отходы текущей смены уже зафиксированы",
			deduplicated: true,
			records: existingToday,
		});
	}
	const now = wallClockToUtcInTimeZone(todayKey, 18, 0, tz) ?? dayBounds.startUtc;
	const newLogs = await tx
		.insert(medicalWasteLogs)
		.values([
			{
				organizationId,
				operationType: "accumulation",
				logDate: now,
				wasteClass: "class_A",
				wasteDescription: "Эпидемиологически безопасные отходы смены (упаковка стоматологических материалов, картон, бумага, чистые бахилы)",
				packageType: "white_bag",
				packageCount: 1,
				weightKg: "3.200",
				volumeLiters: "40.00",
				disinfectionMethod: "none_centralized",
				disinfectantUsed: null,
				responsibleStaffId,
				notes: "Фиксация отходов смены Класса А (брутто 3.25 кг, тара 0.05 кг, нетто 3.20 кг)",
			},
			{
				organizationId,
				operationType: "accumulation",
				logDate: now,
				wasteClass: "class_B",
				wasteDescription: "Мягкие эпидемиологически опасные отходы смены (перчатки, маски, салфетки, валики, слюноотсосы)",
				packageType: "yellow_bag",
				packageCount: 1,
				weightKg: "2.500",
				volumeLiters: "30.00",
				disinfectionMethod: "chemical_soaking",
				disinfectantUsed: "Бриллиант Классик 2% (экспозиция 60 мин)",
				responsibleStaffId,
				notes: "Фиксация отходов смены (брутто 2.55 кг, тара 0.05 кг, нетто 2.50 кг)",
			},
			{
				organizationId,
				operationType: "accumulation",
				logDate: now,
				wasteClass: "class_B",
				wasteDescription: "Острые эпидемиологически опасные отходы смены (пустые карпулы анестетиков, инъекционные иглы, скальпели)",
				packageType: "yellow_sharps_container",
				packageCount: 1,
				weightKg: "0.800",
				volumeLiters: "2.00",
				disinfectionMethod: "steam_autoclave",
				disinfectantUsed: "Аппаратное автоклавирование 134°C (5 мин, 2.15 бар)",
				responsibleStaffId,
				notes: "Фиксация острых отходов смены в желтом непрокалываемом контейнере (брутто 0.95 кг, тара 0.15 кг, нетто 0.80 кг)",
			},
		])
		.returning();

	onTenantTxCommit(() => {
		for (const log of newLogs) {
			wsBroker.broadcastToOrganization(organizationId, {
				type: "SANPIN_WASTE_LOG_ADDED",
				payload: log,
			});
		}
	});

	return reply.code(201).send({
		message: "Отходы смены (Класс А и Класс Б) зафиксированы",
		records: newLogs,
	});
}
