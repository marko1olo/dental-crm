import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	proactiveClinicalAlerts,
	type ProactiveClinicalAlertRow,
	type ProactiveClinicalAlertSeverity,
	type ProactiveClinicalAlertStatus,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { TaskQueueService } from "../tasks/TaskQueueService.js";
import type { WeeklyRetentionSummary } from "./abandonedTreatmentHunterDaemon.js";
import type { EmrSaviorDraftAlert } from "./emrSaviorDaemon.js";
import type { SanpinAndInventoryAuditDigest } from "./sanpinDaemon/types.js";
import type { SomaticRadarAlert } from "./somaticRadar/types.js";
import type { ZtlLookAheadAlert } from "./ztlLookAheadDaemon.js";

const logger = createApiLogger("proactiveAlertsRepository");

export type ProactiveAlertDomain =
	| "somatic_radar"
	| "ztl_lookahead"
	| "emr_savior"
	| "sanpin_inventory"
	| "weekly_retention";

export interface ProactiveAlertUpsertItem {
	readonly organizationId: string;
	readonly alertDomain: ProactiveAlertDomain;
	readonly dedupeKey: string;
	readonly patientId?: string | null | undefined;
	readonly appointmentId?: string | null | undefined;
	readonly visitId?: string | null | undefined;
	readonly severity: ProactiveClinicalAlertSeverity;
	readonly title: string;
	readonly message: string;
	readonly payloadJson: Record<string, unknown>;
	readonly expiresAt?: Date | null | undefined;
}

const TENANT_UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(val: string | null | undefined): val is string {
	return typeof val === "string" && TENANT_UUID_RE.test(val.trim());
}

function normalizeUrgencyToSeverity(
	urgency: string | undefined,
): ProactiveClinicalAlertSeverity {
	if (urgency === "CRITICAL") return "critical";
	if (urgency === "HIGH" || urgency === "WARNING") return "warning";
	return "info";
}

export async function upsertProactiveClinicalAlerts(
	organizationId: string,
	items: readonly ProactiveAlertUpsertItem[],
): Promise<number> {
	if (!isUuid(organizationId) || items.length === 0) return 0;

	const now = new Date();
	const defaultExpiry = new Date(now.getTime() + 48 * 60 * 60_000);

	return withTenantWriteCtx(organizationId, async (tx) => {
		let written = 0;
		for (const item of items) {
			if (item.organizationId !== organizationId) continue;
			await tx
				.insert(proactiveClinicalAlerts)
				.values({
					organizationId,
					alertDomain: item.alertDomain,
					dedupeKey: item.dedupeKey,
					patientId: isUuid(item.patientId) ? item.patientId : null,
					appointmentId: isUuid(item.appointmentId) ? item.appointmentId : null,
					visitId: isUuid(item.visitId) ? item.visitId : null,
					severity: item.severity,
					title: item.title.slice(0, 300),
					message: item.message.slice(0, 4000),
					payloadJson: item.payloadJson,
					status: "active",
					expiresAt: item.expiresAt ?? defaultExpiry,
					updatedAt: now,
				})
				.onConflictDoUpdate({
					target: [
						proactiveClinicalAlerts.organizationId,
						proactiveClinicalAlerts.alertDomain,
						proactiveClinicalAlerts.dedupeKey,
					],
					set: {
						severity: item.severity,
						title: item.title.slice(0, 300),
						message: item.message.slice(0, 4000),
						payloadJson: item.payloadJson,
						expiresAt: item.expiresAt ?? defaultExpiry,
						updatedAt: now,
					},
				});
			written += 1;
		}
		return written;
	});
}

async function persistGroupedItems(
	items: readonly ProactiveAlertUpsertItem[],
): Promise<number> {
	const byOrg = new Map<string, ProactiveAlertUpsertItem[]>();
	for (const item of items) {
		if (!isUuid(item.organizationId)) continue;
		const bucket = byOrg.get(item.organizationId);
		if (bucket) bucket.push(item);
		else byOrg.set(item.organizationId, [item]);
	}

	let total = 0;
	for (const [orgId, orgItems] of byOrg.entries()) {
		total += await upsertProactiveClinicalAlerts(orgId, orgItems);
	}
	return total;
}

export async function persistSomaticAlerts(
	alerts: readonly SomaticRadarAlert[],
): Promise<number> {
	return persistGroupedItems(
		alerts.map((a) => ({
			organizationId: a.organizationId,
			alertDomain: "somatic_radar",
			dedupeKey: a.id || `${a.appointmentId}:${a.category}`,
			patientId: a.patientId,
			appointmentId: a.appointmentId,
			severity: normalizeUrgencyToSeverity(a.urgency),
			title: a.threatTitleRu,
			message: a.clinicalAlertMessage,
			payloadJson: { ...a },
		})),
	);
}

export async function persistZtlAlerts(
	alerts: readonly ZtlLookAheadAlert[],
): Promise<number> {
	return persistGroupedItems(
		alerts.map((a) => ({
			organizationId: a.organizationId,
			alertDomain: "ztl_lookahead",
			dedupeKey: a.id || `${a.appointmentId}:${a.labOrderId}`,
			patientId: a.patientId,
			appointmentId: a.appointmentId,
			severity: normalizeUrgencyToSeverity(a.urgency),
			title: `Контроль ЗТЛ (${a.cascadeStage})`,
			message: a.message,
			payloadJson: { ...a },
		})),
	);
}

export async function persistEmrAlerts(
	alerts: readonly EmrSaviorDraftAlert[],
): Promise<number> {
	return persistGroupedItems(
		alerts.map((a) => ({
			organizationId: a.organizationId,
			alertDomain: "emr_savior",
			dedupeKey: a.id || `emr:${a.visitId}`,
			patientId: a.patientId,
			visitId: a.visitId,
			severity: "warning",
			title: `Незаполненный дневник приёма (${a.patientFullName})`,
			message: a.renderedDiaryText.slice(0, 1000),
			payloadJson: { ...a },
		})),
	);
}

export async function persistSanpinDigests(
	digests: readonly SanpinAndInventoryAuditDigest[],
): Promise<number> {
	return persistGroupedItems(
		digests.map((d) => ({
			organizationId: d.organizationId,
			alertDomain: "sanpin_inventory",
			dedupeKey: `${d.organizationId}:${d.scanDate}`,
			severity:
				d.summary.expiredPacksCount > 0 || d.summary.discrepantSurgicalActsCount > 0
					? "critical"
					: "info",
			title: `СанПиН и расходники (${d.scanDate})`,
			message: `Истекшие крафт-пакеты: ${d.summary.expiredPacksCount}, расхождения актов: ${d.summary.discrepantSurgicalActsCount}`,
			payloadJson: { ...d },
		})),
	);
}

export async function persistRetentionSummaries(
	summaries: readonly WeeklyRetentionSummary[],
): Promise<number> {
	const count = await persistGroupedItems(
		summaries.map((s) => ({
			organizationId: s.organizationId,
			alertDomain: "weekly_retention",
			dedupeKey: `${s.organizationId}:${s.scanDate}`,
			severity: s.totalAbandonedPatientsCount > 0 ? "warning" : "info",
			title: `Воронка удержания (${s.scanDate})`,
			message: `Незавершённых пациентов: ${s.totalAbandonedPatientsCount}, потенциал: ${s.totalEstimatedLostRevenueRub} ₽`,
			payloadJson: { ...s },
		})),
	);

	// Постановка задач дожима в персистентную очередь PG18 system_background_jobs (без RAM-кэша)
	for (const summary of summaries) {
		if (!isUuid(summary.organizationId)) continue;
		for (const candidate of summary.topPriorityPatients) {
			if (!candidate.planId) continue;
			try {
				await TaskQueueService.enqueue({
					organizationId: summary.organizationId,
					queueName: "revenue_autopilot",
					taskName: "revenue.plan_followup_candidate",
					payload: {
						planId: candidate.planId,
						patientId: candidate.patientId,
						funnelKind: candidate.funnelKind,
						estimatedLostRevenueKopecks: candidate.estimatedLostRevenueKopecks,
						scanDate: summary.scanDate,
					},
					idempotencyKey: `retention:${summary.organizationId}:${candidate.planId}:${summary.scanDate}`,
				});
			} catch (err: unknown) {
				logger.warn(
					{
						err: safeLogError(err),
						organizationId: summary.organizationId,
						planId: candidate.planId,
					},
					"[persistRetentionSummaries] Failed to enqueue plan follow-up job",
				);
			}
		}
	}

	return count;
}

export async function listProactiveClinicalAlerts(
	organizationId: string,
	options?:
		| {
				readonly domain?: ProactiveAlertDomain | undefined;
				readonly status?: ProactiveClinicalAlertStatus | undefined;
				readonly includeExpired?: boolean | undefined;
				readonly limit?: number | undefined;
		  }
		| undefined,
): Promise<ProactiveClinicalAlertRow[]> {
	if (!isUuid(organizationId)) return [];
	const now = new Date();
	const targetStatus = options?.status ?? "active";
	const limit = Math.max(1, Math.min(200, options?.limit ?? 100));

	return withTenantReadCtx(organizationId, async (tx) => {
		const conditions = [
			eq(proactiveClinicalAlerts.organizationId, organizationId),
			eq(proactiveClinicalAlerts.status, targetStatus),
		];
		if (options?.domain) {
			conditions.push(eq(proactiveClinicalAlerts.alertDomain, options.domain));
		}
		if (!options?.includeExpired) {
			const expiryCond = or(
				isNull(proactiveClinicalAlerts.expiresAt),
				gt(proactiveClinicalAlerts.expiresAt, now),
			);
			if (expiryCond) conditions.push(expiryCond);
		}
		return tx
			.select()
			.from(proactiveClinicalAlerts)
			.where(and(...conditions))
			.orderBy(desc(proactiveClinicalAlerts.createdAt))
			.limit(limit);
	});
}

export async function countActiveProactiveAlertsByDomain(
	organizationId: string,
): Promise<Record<string, number>> {
	if (!isUuid(organizationId)) return {};
	const now = new Date();
	return withTenantReadCtx(organizationId, async (tx) => {
		const rows = await tx
			.select({
				domain: proactiveClinicalAlerts.alertDomain,
				count: sql<number>`count(*)::int`,
			})
			.from(proactiveClinicalAlerts)
			.where(
				and(
					eq(proactiveClinicalAlerts.organizationId, organizationId),
					eq(proactiveClinicalAlerts.status, "active"),
					or(
						isNull(proactiveClinicalAlerts.expiresAt),
						gt(proactiveClinicalAlerts.expiresAt, now),
					),
				),
			)
			.groupBy(proactiveClinicalAlerts.alertDomain);

		const result: Record<string, number> = {};
		for (const row of rows) {
			result[row.domain] = Number(row.count ?? 0);
		}
		return result;
	});
}

export async function acknowledgeProactiveClinicalAlert(
	organizationId: string,
	alertId: string,
	userId: string | null,
): Promise<ProactiveClinicalAlertRow | null> {
	if (!isUuid(organizationId) || !isUuid(alertId)) return null;
	const now = new Date();
	return withTenantWriteCtx(organizationId, async (tx) => {
		const [updated] = await tx
			.update(proactiveClinicalAlerts)
			.set({
				status: "acknowledged",
				acknowledgedAt: now,
				acknowledgedByUserId: isUuid(userId) ? userId : null,
				updatedAt: now,
			})
			.where(
				and(
					eq(proactiveClinicalAlerts.id, alertId),
					eq(proactiveClinicalAlerts.organizationId, organizationId),
				),
			)
			.returning();
		return updated ?? null;
	});
}

export function isSomaticRadarAlertPayload(
	value: unknown,
): value is SomaticRadarAlert {
	return (
		typeof value === "object" &&
		value !== null &&
		"appointmentId" in value &&
		"threatTitleRu" in value
	);
}

export function isZtlLookAheadAlertPayload(
	value: unknown,
): value is ZtlLookAheadAlert {
	return (
		typeof value === "object" &&
		value !== null &&
		"labOrderId" in value &&
		"cascadeStage" in value
	);
}

export function isEmrSaviorDraftAlertPayload(
	value: unknown,
): value is EmrSaviorDraftAlert {
	return (
		typeof value === "object" &&
		value !== null &&
		"visitId" in value &&
		"renderedDiaryText" in value
	);
}

export function isWeeklyRetentionSummaryPayload(
	value: unknown,
): value is WeeklyRetentionSummary {
	return (
		typeof value === "object" &&
		value !== null &&
		"totalAbandonedPatientsCount" in value &&
		"topPriorityPatients" in value
	);
}

export function isSanpinAuditDigestPayload(
	value: unknown,
): value is SanpinAndInventoryAuditDigest {
	return (
		typeof value === "object" &&
		value !== null &&
		"sanpinAlerts" in value &&
		"inventoryDiscrepancyAlerts" in value
	);
}

export function safeLogAlertPersistenceError(
	err: unknown,
	domain: ProactiveAlertDomain,
): void {
	logger.warn(
		{ err: safeLogError(err), domain },
		`[proactiveAlertsRepository] Failed to persist ${domain} alerts`,
	);
}
