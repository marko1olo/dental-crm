import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../../../../db/rls.js";
import { clinicSettingsV2 } from "../../../../db/schema.js";
import { isPlainRecord } from "../aggregatorTransport.js";
import { AGGREGATOR_DISPLAY_NAMES_RU, type AggregatorChannel } from "../aggregatorTypes.js";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const FREED_STATUSES = ["cancelled", "no_show"] as const;

export function escapeLikePattern(raw: string): string {
	return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function defaultFallbackTimeZoneForChannel(channel: AggregatorChannel): string {
	if (channel === "idoctor_kz") return "Asia/Almaty";
	if (channel === "one_zero_three_by") return "Europe/Minsk";
	return DEFAULT_CLINIC_TIMEZONE;
}

export function toBigIntKopecks(
	price: number | bigint | null | undefined,
	base: number | bigint | null | undefined,
): bigint {
	const p = typeof price === "bigint" ? price : BigInt(Math.trunc(price ?? 0));
	if (p > 0n) return p;
	const b = typeof base === "bigint" ? base : BigInt(Math.trunc(base ?? 0));
	return b > 0n ? b : 0n;
}

export function extractWorkingWindowForDay(
	workingHours: unknown,
	clinicSchedule: unknown,
	isoWeekday: number,
): { readonly enabled: boolean; readonly startMin: number; readonly endMin: number } {
	// 1. Проверка расписания конкретного врача (users.workingHours)
	if (Array.isArray(workingHours) && workingHours.length > 0) {
		for (const rawItem of workingHours) {
			if (!isPlainRecord(rawItem)) continue;
			if (Number(rawItem.weekday) !== isoWeekday) continue;
			const enabled = Boolean(rawItem.enabled);
			if (!enabled) return { enabled: false, startMin: 0, endMin: 0 };
			const startStr = typeof rawItem.start === "string" ? rawItem.start : "09:00";
			const endStr = typeof rawItem.end === "string" ? rawItem.end : "20:00";
			const [sh = 9, sm = 0] = startStr.split(":").map(Number);
			const [eh = 20, em = 0] = endStr.split(":").map(Number);
			if (
				Number.isFinite(sh) &&
				Number.isFinite(sm) &&
				Number.isFinite(eh) &&
				Number.isFinite(em)
			) {
				const startMin = sh * 60 + sm;
				const endMin = eh * 60 + em;
				return { enabled: endMin > startMin, startMin, endMin };
			}
		}
	}

	// 2. График клиники из organizations.clinicSchedule
	if (isPlainRecord(clinicSchedule)) {
		const weekdayNames = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
		const jsDay = isoWeekday === 7 ? 0 : isoWeekday;
		const key = weekdayNames[jsDay];
		const dayObj = key && isPlainRecord(clinicSchedule[key]) ? clinicSchedule[key] : null;
		if (dayObj) {
			if (dayObj.isWorking === false) {
				return { enabled: false, startMin: 0, endMin: 0 };
			}
			const sStr = typeof dayObj.startsAt === "string" ? dayObj.startsAt : "09:00";
			const eStr = typeof dayObj.endsAt === "string" ? dayObj.endsAt : "20:00";
			const [sh = 9, sm = 0] = sStr.split(":").map(Number);
			const [eh = 20, em = 0] = eStr.split(":").map(Number);
			if (
				Number.isFinite(sh) &&
				Number.isFinite(sm) &&
				Number.isFinite(eh) &&
				Number.isFinite(em)
			) {
				return {
					enabled: eh * 60 + em > sh * 60 + sm,
					startMin: sh * 60 + sm,
					endMin: eh * 60 + em,
				};
			}
		}
	}

	if (isoWeekday === 6) return { enabled: true, startMin: 10 * 60, endMin: 18 * 60 };
	if (isoWeekday === 7) return { enabled: true, startMin: 10 * 60, endMin: 16 * 60 };
	return { enabled: true, startMin: 9 * 60, endMin: 20 * 60 };
}

export function eventIdempKey(
	channel: AggregatorChannel,
	externalBookingId: string,
	eventType: string,
): string {
	return `aggregator-evt:${channel}:${externalBookingId}:${eventType}`;
}

export async function findAggregatorEventInTx(
	tx: TenantDb,
	organizationId: string,
	evtKey: string,
): Promise<{ readonly valueJson: unknown } | null> {
	const [existing] = await tx
		.select({
			valueJson: clinicSettingsV2.valueJson,
		})
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, organizationId),
				eq(clinicSettingsV2.scopeType, "org"),
				eq(clinicSettingsV2.scopeId, organizationId),
				eq(clinicSettingsV2.settingKey, evtKey),
			),
		)
		.limit(1);
	return existing ?? null;
}

export async function recordAggregatorEventInTx(
	tx: TenantDb,
	organizationId: string,
	evtKey: string,
	payload: Record<string, unknown>,
): Promise<void> {
	const now = new Date();
	await tx
		.insert(clinicSettingsV2)
		.values({
			organizationId,
			scopeType: "org",
			scopeId: organizationId,
			settingKey: evtKey,
			valueJson: payload,
			valueVersion: 1,
			createdAt: now,
			updatedAt: now,
		})
		.onConflictDoNothing({
			target: [
				clinicSettingsV2.organizationId,
				clinicSettingsV2.scopeType,
				clinicSettingsV2.scopeId,
				clinicSettingsV2.settingKey,
			],
		});
}

export function formatBookingChannelLabel(channel: AggregatorChannel): string {
	return AGGREGATOR_DISPLAY_NAMES_RU[channel];
}
