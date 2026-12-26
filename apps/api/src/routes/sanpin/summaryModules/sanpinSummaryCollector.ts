/**
 * apps/api/src/routes/sanpin/summaryModules/sanpinSummaryCollector.ts
 * Сборщик аналитической сводки журналов СанПиН.
 * Мандат 8b: строго <= 120 строк.
 */

import { getClinicDayBoundsUtc } from "@dental/shared/time/clinicTime";
import { resolveValidIanaTimeZone } from "@dental/shared";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { type TenantDb, withTenantReadCtx } from "../../../db/rls.js";
import {
	sterilizationLogs,
	sterilizerEquipments,
} from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";

export async function collectSanpinSummary(
	organizationId: string,
	todayStr: string,
	existingTx?: TenantDb,
	explicitClinicTz?: string | null,
) {
	const runSummaryQueries = async (tx: TenantDb) => {
		const tz = resolveValidIanaTimeZone(
			explicitClinicTz ?? (await clinicTimeZone(organizationId, tx)),
		);
		const dayBounds = getClinicDayBoundsUtc(todayStr, tz);
		const startOfDay = dayBounds.startUtc;
		const endOfDay = dayBounds.endUtc;

		const [steril] = await tx.select({
			totalCyclesToday: sql<number>`count(*)::int`,
			passedToday: sql<number>`count(*) filter (where ${sterilizationLogs.status} = 'passed')::int`,
		}).from(sterilizationLogs).where(
			and(
				eq(sterilizationLogs.organizationId, organizationId),
				gte(sterilizationLogs.timestamp, startOfDay),
				lt(sterilizationLogs.timestamp, endOfDay),
			),
		);

		const [sterilizerFleet] = await tx.select({
			totalEquipments: sql<number>`count(*)::int`,
			activeEquipments: sql<number>`count(*) filter (where ${sterilizerEquipments.status} = 'active')::int`,
			inMaintenance: sql<number>`count(*) filter (where ${sterilizerEquipments.status} = 'in_maintenance')::int`,
			decommissioned: sql<number>`count(*) filter (where ${sterilizerEquipments.status} = 'decommissioned')::int`,
			verificationExpired: sql<number>`count(*) filter (where ${sterilizerEquipments.verificationExpiryDate} < ${todayStr} and ${sterilizerEquipments.status} = 'active')::int`,
		}).from(sterilizerEquipments).where(eq(sterilizerEquipments.organizationId, organizationId));

		return {
			sterilStats: steril,
			sterilizerFleetStats: sterilizerFleet,
		};
	};

	const {
		sterilStats,
		sterilizerFleetStats,
	} = existingTx
		? await runSummaryQueries(existingTx)
		: await withTenantReadCtx(organizationId, runSummaryQueries);

	return {
		date: todayStr,
		sterilization: {
			totalCyclesToday: sterilStats?.totalCyclesToday || 0,
			passedToday: sterilStats?.passedToday || 0,
			fleet: {
				totalEquipments: sterilizerFleetStats?.totalEquipments || 0,
				activeEquipments: sterilizerFleetStats?.activeEquipments || 0,
				inMaintenance: sterilizerFleetStats?.inMaintenance || 0,
				decommissioned: sterilizerFleetStats?.decommissioned || 0,
				verificationExpired: sterilizerFleetStats?.verificationExpired || 0,
			},
		},
	};
}
