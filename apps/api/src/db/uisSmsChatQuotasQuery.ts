import {
	formatDateKeyInTimeZone,
	kopecksToRubles,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import { toSafeKopecksNumber } from "../core/safeJson.js";
import { db } from "./client.js";
import type { TenantDb } from "./rls.js";
import { clinics, uisSmsChatQuotas } from "./schema.js";

async function resolveClinicQuotaDateKey(
	tx: TenantDb,
	organizationId: string,
	moment: Date,
): Promise<string> {
	const [clinicRow] = await tx
		.select({ timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.limit(1);
	const effectiveTz = resolveValidIanaTimeZone(clinicRow?.timezone);
	return formatDateKeyInTimeZone(moment, effectiveTz);
}

function toSafeQuotaCostKopecks(value: bigint | number | null | undefined): number {
	if (value === null || value === undefined) return 0;
	const safe = toSafeKopecksNumber(value, Number.NaN);
	if (!Number.isFinite(safe)) {
		throw new RangeError(`Invalid SMS quota costKopecks value: ${String(value)}`);
	}
	return safe;
}

export async function getDailySmsQuota(
	organizationId: string,
	tx: TenantDb = db,
	now: Date = new Date(),
) {
	const today = await resolveClinicQuotaDateKey(tx, organizationId, now);

	const [quota] = await tx
		.select()
		.from(uisSmsChatQuotas)
		.where(
			and(
				eq(uisSmsChatQuotas.organizationId, organizationId),
				eq(uisSmsChatQuotas.monthYear, today),
			),
		)
		.limit(1);

	if (quota) {
		const costKopecks = toSafeQuotaCostKopecks(quota.costKopecks);
		return {
			smsSentCount: quota.smsSentCount,
			smsQuotaLimit: quota.smsQuotaLimit,
			remaining: Math.max(0, quota.smsQuotaLimit - quota.smsSentCount),
			costKopecks,
			costRub: kopecksToRubles(costKopecks),
		};
	}

	return {
		smsSentCount: 0,
		smsQuotaLimit: 300,
		remaining: 300,
		costKopecks: 0,
		costRub: 0,
	};
}

/**
 * Ensures the daily SMS quota row exists and acquires a row-level lock
 * (`FOR UPDATE`) inside the active tenant transaction to prevent TOCTOU races.
 */
export async function ensureAndLockDailySmsQuota(
	organizationId: string,
	tx: TenantDb,
	now: Date = new Date(),
) {
	const today = await resolveClinicQuotaDateKey(tx, organizationId, now);

	await tx
		.insert(uisSmsChatQuotas)
		.values({
			organizationId,
			monthYear: today,
			smsSentCount: 0,
			smsQuotaLimit: 300,
			costKopecks: 0n,
		})
		.onConflictDoNothing({
			target: [uisSmsChatQuotas.organizationId, uisSmsChatQuotas.monthYear],
		});

	const [quota] = await tx
		.select({
			smsSentCount: uisSmsChatQuotas.smsSentCount,
			smsQuotaLimit: uisSmsChatQuotas.smsQuotaLimit,
			costKopecks: uisSmsChatQuotas.costKopecks,
		})
		.from(uisSmsChatQuotas)
		.where(
			and(
				eq(uisSmsChatQuotas.organizationId, organizationId),
				eq(uisSmsChatQuotas.monthYear, today),
			),
		)
		.orderBy(asc(uisSmsChatQuotas.id))
		.limit(1)
		.for("update");

	const smsSentCount = quota?.smsSentCount ?? 0;
	const smsQuotaLimit = quota?.smsQuotaLimit ?? 300;
	const costKopecks = toSafeQuotaCostKopecks(quota?.costKopecks);
	return {
		smsSentCount,
		smsQuotaLimit,
		remaining: Math.max(0, smsQuotaLimit - smsSentCount),
		costKopecks,
		costRub: kopecksToRubles(costKopecks),
	};
}

export async function incrementDailySmsQuota(
	organizationId: string,
	tx: TenantDb = db,
	smsCostKopecks = 0,
	now: Date = new Date(),
) {
	const today = await resolveClinicQuotaDateKey(tx, organizationId, now);
	if (
		typeof smsCostKopecks !== "number" ||
		!Number.isFinite(smsCostKopecks) ||
		!Number.isInteger(smsCostKopecks) ||
		!Number.isSafeInteger(smsCostKopecks) ||
		smsCostKopecks < 0
	) {
		throw new RangeError(
			`Invalid smsCostKopecks value (must be non-negative safe integer): ${String(smsCostKopecks)}`,
		);
	}
	const safeCostKopecks = BigInt(smsCostKopecks);

	await tx
		.insert(uisSmsChatQuotas)
		.values({
			organizationId,
			monthYear: today,
			smsSentCount: 1,
			smsQuotaLimit: 300,
			costKopecks: safeCostKopecks,
		})
		.onConflictDoUpdate({
			target: [uisSmsChatQuotas.organizationId, uisSmsChatQuotas.monthYear],
			set: {
				smsSentCount: sql`${uisSmsChatQuotas.smsSentCount} + 1`,
				...(safeCostKopecks > 0n
					? {
							costKopecks: sql`${uisSmsChatQuotas.costKopecks} + ${safeCostKopecks}::bigint`,
						}
					: {}),
			},
		});
}
