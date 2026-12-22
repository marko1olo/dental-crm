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
	bactericidalEquipments,
	emergencyBiohazardLogs,
	medicalWasteLogs,
	preSterilizationCleaningLogs,
	sterilizationLogs,
	sterilizerEquipments,
	temperatureHumidityLogs,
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
		const startOfMonth = getClinicDayBoundsUtc(`${todayStr.slice(0, 7)}-01`, tz).startUtc;

		const [pso] = await tx.select({
			totalToday: sql<number>`count(*)::int`,
			approvedToday: sql<number>`count(*) filter (where ${preSterilizationCleaningLogs.isBatchApproved} = true)::int`,
		}).from(preSterilizationCleaningLogs).where(
			and(
				eq(preSterilizationCleaningLogs.organizationId, organizationId),
				gte(preSterilizationCleaningLogs.timestamp, startOfDay),
				lt(preSterilizationCleaningLogs.timestamp, endOfDay),
			),
		);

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

		const [lamp] = await tx.select({
			totalEquipments: sql<number>`count(*)::int`,
			warningLamps: sql<number>`count(*) filter (where ${bactericidalEquipments.lampStatus} = 'warning_replace_soon')::int`,
			expiredLamps: sql<number>`count(*) filter (where ${bactericidalEquipments.lampStatus} = 'expired_replace_now')::int`,
		}).from(bactericidalEquipments).where(
			and(eq(bactericidalEquipments.organizationId, organizationId), eq(bactericidalEquipments.isCommissioned, true)),
		);

		const waste = await tx.select({
			wasteClass: medicalWasteLogs.wasteClass,
			totalKg: sql<string>`coalesce(sum(${medicalWasteLogs.weightKg}), 0)`,
			totalPackages: sql<number>`coalesce(sum(${medicalWasteLogs.packageCount}), 0)::int`,
		}).from(medicalWasteLogs).where(
			and(eq(medicalWasteLogs.organizationId, organizationId), gte(medicalWasteLogs.logDate, startOfMonth)),
		).groupBy(medicalWasteLogs.wasteClass);

		const [temp] = await tx.select({
			totalChecksToday: sql<number>`count(*)::int`,
			deviationsToday: sql<number>`count(*) filter (where ${temperatureHumidityLogs.isWithinNorm} = false)::int`,
		}).from(temperatureHumidityLogs).where(
			and(eq(temperatureHumidityLogs.organizationId, organizationId), eq(temperatureHumidityLogs.measurementDate, todayStr)),
		);

		const [emergency] = await tx.select({
			totalIncidents: sql<number>`count(*)::int`,
			criticalArvPending: sql<number>`count(*) filter (where ${emergencyBiohazardLogs.arvProphylaxisRecommended} = true and ${emergencyBiohazardLogs.arvProphylaxisStartedWithin72h} = false)::int`,
		}).from(emergencyBiohazardLogs).where(eq(emergencyBiohazardLogs.organizationId, organizationId));

		return {
			psoStats: pso,
			sterilStats: steril,
			sterilizerFleetStats: sterilizerFleet,
			lampStats: lamp,
			wasteStats: waste,
			tempStats: temp,
			emergencyStats: emergency,
		};
	};

	const {
		psoStats,
		sterilStats,
		sterilizerFleetStats,
		lampStats,
		wasteStats,
		tempStats,
		emergencyStats,
	} = existingTx
		? await runSummaryQueries(existingTx)
		: await withTenantReadCtx(organizationId, runSummaryQueries);

	return {
		date: todayStr,
		pso: { totalToday: psoStats?.totalToday || 0, approvedToday: psoStats?.approvedToday || 0 },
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
		bactericidal: {
			totalEquipments: lampStats?.totalEquipments || 0,
			warningLamps: lampStats?.warningLamps || 0,
			expiredLamps: lampStats?.expiredLamps || 0,
		},
		wasteMonth: wasteStats.map((w) => ({ wasteClass: w.wasteClass, totalKg: Number(w.totalKg), totalPackages: w.totalPackages })),
		temperature: { totalChecksToday: tempStats?.totalChecksToday || 0, deviationsToday: tempStats?.deviationsToday || 0 },
		biohazard: { totalIncidents: emergencyStats?.totalIncidents || 0, criticalArvPending: emergencyStats?.criticalArvPending || 0 },
	};
}
