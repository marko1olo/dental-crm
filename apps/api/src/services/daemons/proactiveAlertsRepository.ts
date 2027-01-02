import { formatKopecksToRub } from "@dental/shared";
import { and, asc, desc, eq, gt, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import {
	organizations,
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
	| "password_recovery_request"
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
	if (!hasNonEmptyTargetRoles(item.payloadJson)) {
		throw new RangeError(
			`Proactive alert "${item.alertDomain}:${item.dedupeKey}" requires non-empty payloadJson.targetRoles (fail-closed 323-FZ / 08P).`,
		);
	}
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

function hasNonEmptyTargetRoles(payload: Record<string, unknown>): boolean {
	const raw = payload.targetRoles;
	return Array.isArray(raw) && raw.some((entry) => typeof entry === "string" && entry.trim().length > 0);
}

/**
 * Resolves explicit default `payloadJson.targetRoles` for daemon-persisted alerts
 * aligned with `ROLE_ALLOWED_ALERT_DOMAINS` and `solo_doctor` (`["doctor"]`).
 */
export function resolveDefaultAlertTargetRoles(
	domain: ProactiveAlertDomain,
	clinicMode: string | null | undefined,
): readonly string[] {
	if (clinicMode === "solo_doctor") {
		return ["doctor"];
	}
	switch (domain) {
		case "unmatched_imaging":
			return [
				"registrar",
				"senior_admin",
				"administrator",
				"admin",
				"doctor",
				"head_doctor",
				"assistant",
				"senior_nurse",
				"manager",
			];
		case "ztl_lookahead":
			return [
				"doctor",
				"head_doctor",
				"senior_admin",
				"administrator",
				"registrar",
				"assistant",
				"senior_nurse",
				"dental_technician",
				"curator",
				"manager",
				"admin",
			];
		case "emr_savior":
			// 323-ФЗ ст. 13: черновики дневника приёма видны только врачам и главврачу.
			return ["doctor", "head_doctor"];
		case "sanpin_inventory":
			return [
				"senior_nurse",
				"assistant",
				"senior_admin",
				"head_doctor",
				"manager",
				"owner",
			];
		case "weekly_retention":
			return ["manager", "marketer", "owner"];
		case "password_recovery_request":
			return ["owner", "senior_admin", "administrator", "admin"];
		default:
			return ["owner"];
	}
}

async function persistGroupedItems(
	items: readonly ProactiveAlertUpsertItem[],
	defaultDomain?: ProactiveAlertDomain,
): Promise<number> {
	const byOrg = new Map<string, ProactiveAlertUpsertItem[]>();
	for (const item of items) {
		if (!isUuid(item.organizationId)) continue;
		const bucket = byOrg.get(item.organizationId);
		if (bucket) bucket.push(item);
		else byOrg.set(item.organizationId, [item]);
	}

	const now = new Date();
	let total = 0;
	for (const [orgId, orgItems] of byOrg.entries()) {
		total += await withTenantWriteCtx(orgId, async (tx) => {
			let orgClinicMode: string | null = null;
			const needsModeLookup = orgItems.some((item) => !hasNonEmptyTargetRoles(item.payloadJson));
			if (needsModeLookup) {
				const [orgRow] = await tx
					.select({ clinicMode: organizations.clinicMode })
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.limit(1);
				orgClinicMode = orgRow?.clinicMode ?? null;
			}
			let written = 0;
			for (const item of orgItems) {
				if (item.organizationId !== orgId) continue;
				const payloadJson = hasNonEmptyTargetRoles(item.payloadJson)
					? item.payloadJson
					: {
							...item.payloadJson,
							targetRoles: [
								...resolveDefaultAlertTargetRoles(
									defaultDomain ?? item.alertDomain,
									orgClinicMode,
								),
							],
						};
				const ok = await upsertProactiveClinicalAlertInTx(
					tx,
					{ ...item, payloadJson },
					{ now },
				);
				if (ok) written += 1;
			}
			return written;
		});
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
		"ztl_lookahead",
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
			message: "Не заполнен дневник приёма — откройте медкарту, проверьте и подпишите запись.",
			payloadJson: { ...a },
		})),
		"emr_savior",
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
			message: `Истекшие стерильные упаковки: ${d.summary.expiredPacksCount}, расхождения актов: ${d.summary.discrepantSurgicalActsCount}`,
			payloadJson: { ...d },
		})),
		"sanpin_inventory",
	);
}

export async function persistRetentionSummaries(
	summaries: readonly WeeklyRetentionSummary[],
): Promise<number> {
	const count = await persistGroupedItems(
		summaries.map((s) => {
			const lostKopecks = Number.isFinite(s.totalEstimatedLostRevenueKopecks)
				? BigInt(Math.trunc(s.totalEstimatedLostRevenueKopecks))
				: 0n;
			return {
				organizationId: s.organizationId,
				alertDomain: "weekly_retention",
				dedupeKey: `${s.organizationId}:${s.scanDate}`,
				severity: s.totalAbandonedPatientsCount > 0 ? "warning" : "info",
				title: `Воронка удержания (${s.scanDate})`,
				message: `Незавершённых пациентов: ${s.totalAbandonedPatientsCount}, потенциал: ${formatKopecksToRub(lostKopecks)}`,
				payloadJson: { ...s },
			};
		}),
		"weekly_retention",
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

export const ROLE_ALERT_ALIAS_MAP: Readonly<Record<string, string>> = {
	call_center: "call_center_operator",
	callcenter: "call_center_operator",
	operator: "call_center_operator",
	marketing: "marketer",
	smm: "marketer",
	financier: "accountant",
	finance: "accountant",
	bookkeeper: "accountant",
	lab_technician: "dental_technician",
	chief_doctor: "head_doctor",
	director: "owner",
};

export const SOLO_ALLOWED_ALERT_DOMAINS: readonly string[] = [
	"unmatched_imaging",
	"emr_savior",
	"ztl_lookahead",
	"sanpin_inventory",
	"implant_osseointegration",
	"post_op_care",
	"patient_reply_urgent_pain",
	"patient_reply_complaint",
	"patient_reply_followup",
	"patient_reply_opt_out",
	"patient_reply_opt_out_review",
	"duplicate_payment_conflict",
	"weekly_retention",
];

export const ROLE_ALLOWED_ALERT_DOMAINS: Readonly<Record<string, readonly string[]>> = {
	doctor: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"implant_osseointegration",
		"post_op_care",
		"patient_reply_urgent_pain",
	],
	head_doctor: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"sanpin_inventory",
		"implant_osseointegration",
		"post_op_care",
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
		"duplicate_payment_conflict",
		"refund_spike",
		"no_show_spike",
		"conversion_drop",
		"lost_handoff_sla",
	],
	senior_admin: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"sanpin_inventory",
		"post_op_care",
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
		"duplicate_payment_conflict",
		"password_recovery_request",
	],
	administrator: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"post_op_care",
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
		"duplicate_payment_conflict",
		"password_recovery_request",
	],
	registrar: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"post_op_care",
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
		"duplicate_payment_conflict",
	],
	assistant: [
		"unmatched_imaging",
		"ztl_lookahead",
		"sanpin_inventory",
		"implant_osseointegration",
		"post_op_care",
	],
	senior_nurse: [
		"unmatched_imaging",
		"ztl_lookahead",
		"sanpin_inventory",
		"implant_osseointegration",
		"post_op_care",
	],
	dental_technician: ["ztl_lookahead"],
	curator: [
		"emr_savior",
		"ztl_lookahead",
		"implant_osseointegration",
		"post_op_care",
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
	],
	manager: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"sanpin_inventory",
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
		"duplicate_payment_conflict",
		"refund_spike",
		"no_show_spike",
		"conversion_drop",
		"lost_handoff_sla",
		"nps_shield",
		"weekly_retention",
	],
	accountant: ["emr_savior", "duplicate_payment_conflict", "refund_spike"],
	marketer: [
		"weekly_retention",
		"nps_shield",
		"conversion_drop",
		"no_show_spike",
		"lost_handoff_sla",
	],
	call_center_operator: [
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
	],
	network_callcenter: [
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
	],
	system_admin: ["backup_restore_drill", "fleet_health"],
	admin: [
		"unmatched_imaging",
		"emr_savior",
		"ztl_lookahead",
		"sanpin_inventory",
		"implant_osseointegration",
		"post_op_care",
		"patient_reply_urgent_pain",
		"patient_reply_complaint",
		"patient_reply_followup",
		"patient_reply_opt_out",
		"patient_reply_opt_out_review",
		"duplicate_payment_conflict",
		"password_recovery_request",
	],
};

export interface AlertVisibilityPolicy {
	readonly allowedDomains: readonly string[];
	readonly matchRoles: readonly string[];
}

/**
 * Single source of truth (SSOT) for proactive alert visibility shared between
 * the AI Copilot (`get_clinic_operations_snapshot`) and HTTP (`/api/clinical/ops-alerts*`).
 * Returns `null` only for non-solo `owner` (sees all non-expired domains and targetRoles).
 */
export function resolveAlertVisibilityPolicy(
	rawRole: string,
	soloMode: boolean,
): AlertVisibilityPolicy | null {
	const normalizedRaw = rawRole.trim().toLowerCase();
	const canonicalRole = ROLE_ALERT_ALIAS_MAP[normalizedRaw] ?? normalizedRaw;
	if (!canonicalRole) {
		return { allowedDomains: [], matchRoles: [] };
	}
	if (soloMode) {
		const matchRoles =
			canonicalRole === "owner"
				? ["doctor", "owner"]
				: canonicalRole === "doctor" || canonicalRole === "solo_doctor"
					? ["doctor"]
					: [canonicalRole];
		return { allowedDomains: SOLO_ALLOWED_ALERT_DOMAINS, matchRoles };
	}
	if (canonicalRole === "owner") {
		return null;
	}
	const allowedDomains = ROLE_ALLOWED_ALERT_DOMAINS[canonicalRole] ?? [];
	const roleSet = new Set<string>([canonicalRole]);
	if (normalizedRaw !== canonicalRole) {
		roleSet.add(normalizedRaw);
	}
	if (canonicalRole === "administrator") {
		roleSet.add("registrar");
	}
	return { allowedDomains, matchRoles: Array.from(roleSet) };
}

function canPolicyReadEmrDiaryText(visibility: AlertVisibilityPolicy): boolean {
	return visibility.matchRoles.some((roleName) => {
		const lower = roleName.trim().toLowerCase();
		return lower === "doctor" || lower === "head_doctor" || lower === "owner";
	});
}

export function buildAlertVisibilitySqlConditions(
	visibility: AlertVisibilityPolicy | null,
): { readonly empty: true } | { readonly empty: false; readonly conditions: SQL[] } {
	if (visibility === null) {
		return { empty: false, conditions: [] };
	}
	if (visibility.allowedDomains.length === 0 || visibility.matchRoles.length === 0) {
		return { empty: true };
	}
	const roleSqlValues = sql.join(
		visibility.matchRoles.map((roleName) => sql`${roleName}`),
		sql`, `,
	);
	const conditions: SQL[] = [
		inArray(proactiveClinicalAlerts.alertDomain, [...visibility.allowedDomains]),
		// Fail-closed: rows missing or holding empty `targetRoles` are hidden from non-owner roles (323-ФЗ / 08P).
		sql`CASE WHEN jsonb_typeof(${proactiveClinicalAlerts.payloadJson}->'targetRoles') = 'array' AND jsonb_array_length(${proactiveClinicalAlerts.payloadJson}->'targetRoles') > 0 THEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(${proactiveClinicalAlerts.payloadJson}->'targetRoles') AS target_role WHERE lower(target_role) IN (${roleSqlValues})) ELSE false END`,
	];
	if (!canPolicyReadEmrDiaryText(visibility)) {
		// 323-ФЗ ст. 13: черновики дневника врача (renderedDiaryText) недоступны неклиническим ролям.
		conditions.push(
			sql`NOT (${proactiveClinicalAlerts.alertDomain} = 'emr_savior' AND ${proactiveClinicalAlerts.payloadJson} ? 'renderedDiaryText')`,
		);
	}
	return {
		empty: false,
		conditions,
	};
}

/**
 * Exact row-level mirror of `buildAlertVisibilitySqlConditions` + expiry check.
 * Fail-closed: rows with missing or empty `payloadJson.targetRoles` are hidden from non-owner roles.
 */
export function isAlertRowVisibleToPolicy(
	row: Pick<ProactiveClinicalAlertRow, "alertDomain" | "payloadJson" | "expiresAt">,
	visibility: AlertVisibilityPolicy | null,
	options?: { readonly now?: Date | undefined; readonly includeExpired?: boolean | undefined },
): boolean {
	const now = options?.now ?? new Date();
	if (!options?.includeExpired && row.expiresAt && row.expiresAt.getTime() <= now.getTime()) {
		return false;
	}
	if (visibility === null) {
		return true;
	}
	if (visibility.allowedDomains.length === 0 || visibility.matchRoles.length === 0) {
		return false;
	}
	if (!visibility.allowedDomains.includes(row.alertDomain)) {
		return false;
	}
	if (
		row.alertDomain === "emr_savior" &&
		"renderedDiaryText" in row.payloadJson &&
		!canPolicyReadEmrDiaryText(visibility)
	) {
		return false;
	}
	const rawTargetRoles = row.payloadJson.targetRoles;
	if (!Array.isArray(rawTargetRoles) || rawTargetRoles.length === 0) {
		return false;
	}
	const allowedRoleSet = new Set(
		visibility.matchRoles.map((role) => role.trim().toLowerCase()),
	);
	return rawTargetRoles.some(
		(entry) => typeof entry === "string" && allowedRoleSet.has(entry.trim().toLowerCase()),
	);
}

const ALERT_SEVERITY_RANK_SQL = sql<number>`CASE ${proactiveClinicalAlerts.severity} WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END`;

export interface ListProactiveAlertsOptions {
	readonly domain?: ProactiveAlertDomain | undefined;
	readonly domains?: readonly string[] | undefined;
	readonly excludeDomains?: readonly string[] | undefined;
	readonly visibility?: AlertVisibilityPolicy | null | undefined;
	readonly status?: ProactiveClinicalAlertStatus | "all" | undefined;
	readonly includeExpired?: boolean | undefined;
	readonly orderBySeverity?: boolean | undefined;
	readonly now?: Date | undefined;
	readonly limit?: number | undefined;
}

export async function listProactiveClinicalAlertsInTx(
	tx: TenantDb,
	organizationId: string,
	options?: ListProactiveAlertsOptions | undefined,
): Promise<ProactiveClinicalAlertRow[]> {
	if (!isUuid(organizationId)) return [];
	const now = options?.now ?? new Date();
	const targetStatus = options?.status ?? "active";
	const limit = Math.max(1, Math.min(200, options?.limit ?? 100));

	const conditions: SQL[] = [eq(proactiveClinicalAlerts.organizationId, organizationId)];
	if (targetStatus !== "all") {
		conditions.push(eq(proactiveClinicalAlerts.status, targetStatus));
	}
	if (options?.domain) {
		conditions.push(eq(proactiveClinicalAlerts.alertDomain, options.domain));
	} else if (options?.domains && options.domains.length > 0) {
		conditions.push(inArray(proactiveClinicalAlerts.alertDomain, [...options.domains]));
	}
	if (options?.excludeDomains && options.excludeDomains.length > 0) {
		conditions.push(notInArray(proactiveClinicalAlerts.alertDomain, [...options.excludeDomains]));
	}
	if (options?.visibility !== undefined) {
		const visibilitySql = buildAlertVisibilitySqlConditions(options.visibility);
		if (visibilitySql.empty) {
			return [];
		}
		conditions.push(...visibilitySql.conditions);
	}
	if (!options?.includeExpired) {
		const expiryCond = or(
			isNull(proactiveClinicalAlerts.expiresAt),
			gt(proactiveClinicalAlerts.expiresAt, now),
		);
		if (expiryCond) conditions.push(expiryCond);
	}
	const orderCols = options?.orderBySeverity
		? [asc(ALERT_SEVERITY_RANK_SQL), desc(proactiveClinicalAlerts.createdAt), desc(proactiveClinicalAlerts.id)]
		: [desc(proactiveClinicalAlerts.createdAt), desc(proactiveClinicalAlerts.id)];
	return tx
		.select()
		.from(proactiveClinicalAlerts)
		.where(and(...conditions))
		.orderBy(...orderCols)
		.limit(limit);
}

export async function countProactiveClinicalAlertsInTx(
	tx: TenantDb,
	organizationId: string,
	options?: Omit<ListProactiveAlertsOptions, "limit" | "orderBySeverity"> | undefined,
): Promise<number> {
	if (!isUuid(organizationId)) return 0;
	const now = options?.now ?? new Date();
	const targetStatus = options?.status ?? "active";
	const conditions: SQL[] = [eq(proactiveClinicalAlerts.organizationId, organizationId)];
	if (targetStatus !== "all") {
		conditions.push(eq(proactiveClinicalAlerts.status, targetStatus));
	}
	if (options?.domain) {
		conditions.push(eq(proactiveClinicalAlerts.alertDomain, options.domain));
	} else if (options?.domains && options.domains.length > 0) {
		conditions.push(inArray(proactiveClinicalAlerts.alertDomain, [...options.domains]));
	}
	if (options?.excludeDomains && options.excludeDomains.length > 0) {
		conditions.push(notInArray(proactiveClinicalAlerts.alertDomain, [...options.excludeDomains]));
	}
	if (options?.visibility !== undefined) {
		const visibilitySql = buildAlertVisibilitySqlConditions(options.visibility);
		if (visibilitySql.empty) {
			return 0;
		}
		conditions.push(...visibilitySql.conditions);
	}
	if (!options?.includeExpired) {
		const expiryCond = or(
			isNull(proactiveClinicalAlerts.expiresAt),
			gt(proactiveClinicalAlerts.expiresAt, now),
		);
		if (expiryCond) conditions.push(expiryCond);
	}
	const [row] = await tx
		.select({ count: sql<number>`count(*)::int` })
		.from(proactiveClinicalAlerts)
		.where(and(...conditions));
	return Number(row?.count ?? 0);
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
	options?:
		| {
				readonly allowedDomains?: readonly string[] | undefined;
				readonly onlyActive?: boolean | undefined;
		  }
		| undefined,
): Promise<ProactiveClinicalAlertRow | null> {
	if (!isUuid(organizationId) || !isUuid(alertId)) return null;
	const now = new Date();
	const conditions = [
		eq(proactiveClinicalAlerts.id, alertId),
		eq(proactiveClinicalAlerts.organizationId, organizationId),
	];
	if (options?.onlyActive) {
		conditions.push(eq(proactiveClinicalAlerts.status, "active"));
	}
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
