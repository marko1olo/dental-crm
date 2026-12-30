import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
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
import type { ZtlLookAheadAlert } from "./ztlLookAheadDaemon.js";

const logger = createApiLogger("proactiveAlertsRepository");

export const PATIENT_REPLY_ALERT_DOMAINS = [
	"patient_reply_opt_out",
	"patient_reply_urgent_pain",
	"patient_reply_opt_out_review",
	"patient_reply_complaint",
	"patient_reply_followup",
] as const;

export type PatientReplyAlertDomain = (typeof PATIENT_REPLY_ALERT_DOMAINS)[number];

export type ProactiveAlertDomain =
	| "ztl_lookahead"
	| "emr_savior"
	| "sanpin_inventory"
	| "weekly_retention"
	| "unmatched_imaging"
	| "duplicate_payment_conflict"
	| PatientReplyAlertDomain;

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

/**
 * Inserts or refreshes a single proactive alert inside a caller-owned PG18 transaction.
 * Never opens a nested transaction or touches global `db`.
 * Re-activates previously resolved rows if a fresh conflict occurs for the same dedupe key.
 */
export async function upsertProactiveClinicalAlertInTx(
	tx: TenantDb,
	item: ProactiveAlertUpsertItem,
	options?: { readonly now?: Date | undefined; readonly reactivateResolved?: boolean | undefined },
): Promise<boolean> {
	if (!isUuid(item.organizationId)) return false;
	const now = options?.now ?? new Date();
	const defaultExpiry = new Date(now.getTime() + 48 * 60 * 60_000);
	const title = item.title.slice(0, 300);
	const message = item.message.slice(0, 4000);
	const expiresAt = item.expiresAt ?? defaultExpiry;

	await tx
		.insert(proactiveClinicalAlerts)
		.values({
			organizationId: item.organizationId,
			alertDomain: item.alertDomain,
			dedupeKey: item.dedupeKey,
			patientId: isUuid(item.patientId) ? item.patientId : null,
			appointmentId: isUuid(item.appointmentId) ? item.appointmentId : null,
			visitId: isUuid(item.visitId) ? item.visitId : null,
			severity: item.severity,
			title,
			message,
			payloadJson: item.payloadJson,
			status: "active",
			expiresAt,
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
				title,
				message,
				payloadJson: item.payloadJson,
				...(options?.reactivateResolved
					? {
							status: sql`CASE WHEN ${proactiveClinicalAlerts.status} = 'resolved' THEN 'active' ELSE ${proactiveClinicalAlerts.status} END`,
						}
					: {}),
				expiresAt,
				updatedAt: now,
			},
		});
	return true;
}

export async function upsertProactiveClinicalAlerts(
	organizationId: string,
	items: readonly ProactiveAlertUpsertItem[],
): Promise<number> {
	if (!isUuid(organizationId) || items.length === 0) return 0;

	const now = new Date();

	return withTenantWriteCtx(organizationId, async (tx) => {
		let written = 0;
		for (const item of items) {
			if (item.organizationId !== organizationId) continue;
			const ok = await upsertProactiveClinicalAlertInTx(tx, item, { now });
			if (ok) written += 1;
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

export interface ListProactiveAlertsOptions {
	readonly domain?: ProactiveAlertDomain | undefined;
	readonly domains?: readonly string[] | undefined;
	readonly status?: ProactiveClinicalAlertStatus | "all" | undefined;
	readonly includeExpired?: boolean | undefined;
	readonly limit?: number | undefined;
}

export async function listProactiveClinicalAlertsInTx(
	tx: TenantDb,
	organizationId: string,
	options?: ListProactiveAlertsOptions | undefined,
): Promise<ProactiveClinicalAlertRow[]> {
	if (!isUuid(organizationId)) return [];
	const now = new Date();
	const targetStatus = options?.status ?? "active";
	const limit = Math.max(1, Math.min(200, options?.limit ?? 100));

	const conditions = [eq(proactiveClinicalAlerts.organizationId, organizationId)];
	if (targetStatus !== "all") {
		conditions.push(eq(proactiveClinicalAlerts.status, targetStatus));
	}
	if (options?.domain) {
		conditions.push(eq(proactiveClinicalAlerts.alertDomain, options.domain));
	} else if (options?.domains && options.domains.length > 0) {
		conditions.push(inArray(proactiveClinicalAlerts.alertDomain, [...options.domains]));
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
}

export async function listProactiveClinicalAlerts(
	organizationId: string,
	options?: ListProactiveAlertsOptions | undefined,
): Promise<ProactiveClinicalAlertRow[]> {
	if (!isUuid(organizationId)) return [];
	return withTenantReadCtx(organizationId, async (tx) =>
		listProactiveClinicalAlertsInTx(tx, organizationId, options),
	);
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

export async function acknowledgeProactiveClinicalAlertInTx(
	tx: TenantDb,
	organizationId: string,
	alertId: string,
	userId: string | null,
	options?: { readonly allowedDomains?: readonly string[] | undefined } | undefined,
): Promise<ProactiveClinicalAlertRow | null> {
	if (!isUuid(organizationId) || !isUuid(alertId)) return null;
	const now = new Date();
	const conditions = [
		eq(proactiveClinicalAlerts.id, alertId),
		eq(proactiveClinicalAlerts.organizationId, organizationId),
	];
	if (options?.allowedDomains && options.allowedDomains.length > 0) {
		conditions.push(inArray(proactiveClinicalAlerts.alertDomain, [...options.allowedDomains]));
	}
	const [updated] = await tx
		.update(proactiveClinicalAlerts)
		.set({
			status: "acknowledged",
			acknowledgedAt: now,
			acknowledgedByUserId: isUuid(userId) ? userId : null,
			updatedAt: now,
		})
		.where(and(...conditions))
		.returning();
	return updated ?? null;
}

export interface ResolveDuplicatePaymentAlertParams {
	readonly organizationId: string;
	readonly invoiceId?: string | null | undefined;
	readonly orderIds: readonly string[];
	readonly resolvedAt?: Date | undefined;
	readonly resolutionNote?: string | undefined;
	readonly resolvedReason?: string | undefined;
}

/**
 * Resolves active `duplicate_payment_conflict` alerts inside a caller-owned PG18 TX
 * strictly for the refunded/reversed transaction (`orderId` / `sberTxId` / `sbpTransactionId`).
 * Preserves existing `payloadJson` metadata (`taskCode`, `targetRoles`, `amountKopecks`, etc.)
 * and never touches already-resolved rows or unrelated orders/domains.
 */
export async function resolveDuplicatePaymentAlertInTx(
	tx: TenantDb,
	params: ResolveDuplicatePaymentAlertParams,
): Promise<number> {
	if (!isUuid(params.organizationId)) return 0;

	const cleanOrderIds = Array.from(
		new Set(
			params.orderIds
				.map((id) => (typeof id === "string" ? id.trim() : ""))
				.filter((id) => id.length > 0),
		),
	);
	if (cleanOrderIds.length === 0) return 0;

	const cleanInvoiceId =
		typeof params.invoiceId === "string" && params.invoiceId.trim().length > 0
			? params.invoiceId.trim()
			: null;
	const resolvedAt = params.resolvedAt ?? new Date();
	const mergePatch: Record<string, unknown> = {
		resolvedReason: params.resolvedReason?.trim() || "duplicate_payment_refunded",
		resolvedAt: resolvedAt.toISOString(),
	};
	if (params.resolutionNote && params.resolutionNote.trim().length > 0) {
		mergePatch.resolutionNote = params.resolutionNote.trim().slice(0, 500);
	}

	const orderSqlList = sql.join(
		cleanOrderIds.map((id) => sql`${id}`),
		sql`, `,
	);
	const payloadOrderMatch = sql`(${proactiveClinicalAlerts.payloadJson}->>'sberTxOrderId' IN (${orderSqlList}) OR ${proactiveClinicalAlerts.payloadJson}->>'sbpTransactionId' IN (${orderSqlList}) OR ${proactiveClinicalAlerts.payloadJson}->>'sberTxId' IN (${orderSqlList}))`;

	const targetMatch = cleanInvoiceId
		? or(
				inArray(
					proactiveClinicalAlerts.dedupeKey,
					cleanOrderIds.map((oid) => `dup_sbp:${cleanInvoiceId}:${oid}`),
				),
				and(
					sql`${proactiveClinicalAlerts.payloadJson}->>'invoiceId' = ${cleanInvoiceId}`,
					payloadOrderMatch,
				),
			)
		: payloadOrderMatch;

	if (!targetMatch) return 0;

	const updated = await tx
		.update(proactiveClinicalAlerts)
		.set({
			status: "resolved",
			payloadJson: sql`coalesce(${proactiveClinicalAlerts.payloadJson}, '{}'::jsonb) || ${JSON.stringify(mergePatch)}::jsonb`,
			updatedAt: resolvedAt,
		})
		.where(
			and(
				eq(proactiveClinicalAlerts.organizationId, params.organizationId),
				eq(proactiveClinicalAlerts.alertDomain, "duplicate_payment_conflict"),
				eq(proactiveClinicalAlerts.status, "active"),
				targetMatch,
			),
		)
		.returning({ id: proactiveClinicalAlerts.id });

	return updated.length;
}

export async function acknowledgeProactiveClinicalAlert(
	organizationId: string,
	alertId: string,
	userId: string | null,
): Promise<ProactiveClinicalAlertRow | null> {
	if (!isUuid(organizationId) || !isUuid(alertId)) return null;
	return withTenantWriteCtx(organizationId, async (tx) =>
		acknowledgeProactiveClinicalAlertInTx(tx, organizationId, alertId, userId),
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
