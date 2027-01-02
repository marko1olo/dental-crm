/**
 * @file actionTaskMaterializer.ts
 * @description Zero-DDL SSOT materializer & deterministic auto-resolver for clinic
 * operational tasks stored in `proactive_clinical_alerts` (`uq_proactive_clinical_alerts_org_domain_dedupe`).
 *
 * Strictly executes inside caller-provided `tx: TenantDb` (zero global `db` inside `tx`)
 * and enforces Mandate 8e (`canCloseShiftWithoutBlocking: true`) & Mandate 8n
 * (`solo_doctor` receives zero foreign corporate role tasks).
 */

import {
	formatDateTimeRu,
	formatShortEntityCode,
	isValidUuid,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicDayBoundsUtc,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { and, asc, eq, gt, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	imagingStudies,
	labOrders,
	organizations,
	patientInvoices,
	patients,
	payments,
	proactiveClinicalAlerts,
	treatmentItems,
	users,
	visitDiaries,
	visits,
	type ProactiveClinicalAlertSeverity,
} from "../../db/schema.js";
import { createApiLogger } from "../../observability/logger.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxLabOrderSql,
	isNotSandboxVisitSql,
} from "../finance/trainingSandboxIsolation.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
import {
	classifyZtlLookAheadUrgency,
	LAB_ORDER_STATUS_RU_MAP,
} from "../daemons/ztlLookAheadDaemon.js";
import { resolveDefaultAlertTargetRoles } from "../daemons/proactiveAlertsRepository.js";

const taskMaterializerLogger = createApiLogger("actionTaskMaterializer");

export type ActionTaskCode =
	| "UNMATCHED_IMAGING"
	| "MISSING_EMR_DIARY"
	| "UNBILLED_COMPLETED_VISIT"
	| "ZTL_OVERDUE";

export interface MaterializeActionTasksOptions {
	readonly now?: Date | undefined;
	readonly timezone?: string | undefined;
	readonly ztlLookAheadHours?: number | undefined;
	readonly maxPerDomain?: number | undefined;
}

export interface MaterializedDomainStats {
	readonly active: number;
	readonly upserted: number;
	readonly autoResolved: number;
}

export interface MaterializeActionTasksResult {
	readonly organizationId: string;
	readonly clinicMode: string;
	readonly isSoloDoctorMode: boolean;
	readonly canCloseShiftWithoutBlocking: true;
	readonly unmatchedImaging: MaterializedDomainStats;
	readonly missingEmrDiary: MaterializedDomainStats;
	readonly unbilledVisits: MaterializedDomainStats;
	readonly ztlOverdue: MaterializedDomainStats;
}

const ACTIVE_LAB_ORDER_STATUSES = [
	"draft",
	"sent",
	"in_progress",
	"shipped",
	"ready",
	"refitting",
] as const;

const KEYSET_BATCH_SIZE = 250;
const UPSERT_BATCH_SIZE = 100;
const EMR_DIARY_LOOKBACK_DAYS = 30;
const UNBILLED_VISIT_LOOKBACK_DAYS = 30;
const MS_PER_HOUR = 60 * 60_000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

const EXPLICIT_FREE_EXAM_RE =
	/(?:бесплатн\p{L}*|осмотр\s+по\s+гаранти\p{L}*|гарантийный\s+осмотр|контрольный\s+осмотр\s+бесплат\p{L}*|без\s+оплаты|\b0\s*(?:₽|руб\.?))/iu;

function isSoloMode(clinicMode: string | null | undefined): boolean {
	return clinicMode === "solo_doctor";
}

export function filterRolesForClinicMode(
	roles: readonly string[],
	soloMode: boolean,
): string[] {
	if (soloMode) {
		return ["doctor"];
	}
	return [...roles];
}

export function isExplicitFreeExamAppointment(appt: {
	readonly reason?: string | null | undefined;
	readonly comment?: string | null | undefined;
	readonly clinicalStage?: string | null | undefined;
}): boolean {
	const haystack = [appt.reason, appt.comment, appt.clinicalStage]
		.filter((part): part is string => typeof part === "string" && part.trim().length > 0)
		.join(" ");
	if (!haystack) return false;
	return EXPLICIT_FREE_EXAM_RE.test(haystack);
}

interface TaskAlertRecord {
	readonly alertDomain: "unmatched_imaging" | "emr_savior" | "ztl_lookahead";
	readonly dedupeKey: string;
	readonly patientId: string | null;
	readonly appointmentId: string | null;
	readonly visitId: string | null;
	readonly severity: ProactiveClinicalAlertSeverity;
	readonly title: string;
	readonly message: string;
	readonly payloadJson: Record<string, unknown>;
	readonly expiresAt: Date;
}

async function upsertTaskAlertsBatchInTx(
	tx: TenantDb,
	organizationId: string,
	records: readonly TaskAlertRecord[],
	now: Date,
): Promise<number> {
	if (records.length === 0) return 0;
	const deduped = new Map<string, TaskAlertRecord>();
	for (const record of records) {
		deduped.set(`${record.alertDomain}\0${record.dedupeKey}`, record);
	}
	const rows = Array.from(deduped.values()).map((record) => ({
		organizationId,
		alertDomain: record.alertDomain,
		dedupeKey: record.dedupeKey,
		patientId: record.patientId && isValidUuid(record.patientId) ? record.patientId : null,
		appointmentId:
			record.appointmentId && isValidUuid(record.appointmentId)
				? record.appointmentId
				: null,
		visitId: record.visitId && isValidUuid(record.visitId) ? record.visitId : null,
		severity: record.severity,
		title: record.title.slice(0, 300),
		message: record.message.slice(0, 4000),
		payloadJson: record.payloadJson,
		status: "active" as const,
		expiresAt: record.expiresAt,
		updatedAt: now,
	}));

	for (let offset = 0; offset < rows.length; offset += UPSERT_BATCH_SIZE) {
		const chunk = rows.slice(offset, offset + UPSERT_BATCH_SIZE);
		await tx
			.insert(proactiveClinicalAlerts)
			.values(chunk)
			.onConflictDoUpdate({
				target: [
					proactiveClinicalAlerts.organizationId,
					proactiveClinicalAlerts.alertDomain,
					proactiveClinicalAlerts.dedupeKey,
				],
				set: {
					severity: sql`excluded.severity`,
					title: sql`excluded.title`,
					message: sql`excluded.message`,
					payloadJson: sql`excluded.payload_json`,
					status: sql`CASE WHEN ${proactiveClinicalAlerts.status} = 'resolved' THEN 'active' ELSE ${proactiveClinicalAlerts.status} END`,
					expiresAt: sql`excluded.expires_at`,
					updatedAt: sql`excluded.updated_at`,
				},
			});
	}
	return rows.length;
}

async function resolveMissingAlertsByPrefixInTx(
	tx: TenantDb,
	organizationId: string,
	alertDomain: "unmatched_imaging" | "emr_savior" | "ztl_lookahead",
	dedupePrefix: string,
	activeKeys: ReadonlySet<string>,
	now: Date,
	windowStart?: Date | undefined,
): Promise<number> {
	let lastId: string | null = null;
	let totalResolved = 0;

	while (true) {
		const conditions = [
			eq(proactiveClinicalAlerts.organizationId, organizationId),
			eq(proactiveClinicalAlerts.alertDomain, alertDomain),
			inArray(proactiveClinicalAlerts.status, ["active", "acknowledged"]),
			sql`${proactiveClinicalAlerts.dedupeKey} LIKE ${`${dedupePrefix}%`}`,
		];
		if (windowStart) {
			conditions.push(gte(proactiveClinicalAlerts.createdAt, windowStart));
		}
		if (lastId) {
			conditions.push(gt(proactiveClinicalAlerts.id, lastId));
		}

		const page = await tx
			.select({
				id: proactiveClinicalAlerts.id,
				dedupeKey: proactiveClinicalAlerts.dedupeKey,
			})
			.from(proactiveClinicalAlerts)
			.where(and(...conditions))
			.orderBy(asc(proactiveClinicalAlerts.id))
			.limit(KEYSET_BATCH_SIZE);

		if (page.length === 0) break;

		const staleIds = page
			.filter((row) => !activeKeys.has(row.dedupeKey))
			.map((row) => row.id);

		if (staleIds.length > 0) {
			const resolved = await tx
				.update(proactiveClinicalAlerts)
				.set({
					status: "resolved",
					updatedAt: now,
				})
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, organizationId),
						inArray(proactiveClinicalAlerts.id, staleIds),
					),
				)
				.returning({ id: proactiveClinicalAlerts.id });
			totalResolved += resolved.length;
		}

		if (page.length < KEYSET_BATCH_SIZE) break;
		const nextLastId = page[page.length - 1]?.id ?? null;
		if (!nextLastId || nextLastId === lastId) break;
		lastId = nextLastId;
	}

	return totalResolved;
}

/**
 * Resolves the unmatched-imaging alert for a specific study inside the caller's TX.
 * Called immediately when a study is manually bound or dismissed.
 */
export async function resolveUnmatchedImagingTaskInTx(
	tx: TenantDb,
	organizationId: string,
	studyId: string,
	reason: "bound" | "dismissed" = "bound",
): Promise<number> {
	if (!isValidUuid(organizationId) || !isValidUuid(studyId)) return 0;
	const now = new Date();
	const updated = await tx
		.update(proactiveClinicalAlerts)
		.set({
			status: "resolved",
			payloadJson: sql`${proactiveClinicalAlerts.payloadJson} || ${JSON.stringify({
				resolvedReason: reason,
				resolvedAt: now.toISOString(),
			})}::jsonb`,
			updatedAt: now,
		})
		.where(
			and(
				eq(proactiveClinicalAlerts.organizationId, organizationId),
				eq(proactiveClinicalAlerts.alertDomain, "unmatched_imaging"),
				eq(proactiveClinicalAlerts.dedupeKey, `study:${studyId}`),
				inArray(proactiveClinicalAlerts.status, ["active", "acknowledged"]),
			),
		)
		.returning({ id: proactiveClinicalAlerts.id });

	return updated.length;
}

/**
 * Reactivates (or creates) an active `unmatched_imaging` task inside the caller's TX
 * when a clinician manually unbinds a study from a patient.
 */
export async function reactivateUnmatchedImagingTaskInTx(
	tx: TenantDb,
	organizationId: string,
	study: {
		readonly id: string;
		readonly title: string;
		readonly modality?: string | null | undefined;
		readonly kind: string;
		readonly toothCode?: string | null | undefined;
		readonly dicomPatientName?: string | null | undefined;
		readonly capturedAt?: Date | null | undefined;
	},
	now = new Date(),
): Promise<number> {
	if (!isValidUuid(organizationId) || !isValidUuid(study.id)) return 0;
	const [orgRow] = await tx
		.select({ clinicMode: organizations.clinicMode })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);
	const clinicMode = orgRow?.clinicMode ?? "one_chair";
	const soloMode = isSoloMode(clinicMode);
	const imagingRoles = [
		...resolveDefaultAlertTargetRoles("unmatched_imaging", clinicMode),
	];
	const label = study.dicomPatientName?.trim() || study.title;
	const modalityLabel = study.modality?.trim() || study.kind.toUpperCase();
	const toothPart = study.toothCode ? `, зуб ${study.toothCode}` : "";
	const capturedAtIso = (study.capturedAt ?? now).toISOString();
	const expiresAt = new Date(now.getTime() + 72 * 60 * 60_000);
	return upsertTaskAlertsBatchInTx(
		tx,
		organizationId,
		[
			{
				alertDomain: "unmatched_imaging",
				dedupeKey: `study:${study.id}`,
				patientId: null,
				appointmentId: null,
				visitId: null,
				severity: "info",
				title: "Снимок ждёт привязки к пациенту",
				message: `Исследование отвязано от карты (${modalityLabel}${toothPart}: ${label}) — выберите нужного пациента.`,
				payloadJson: {
					taskCode: "UNMATCHED_IMAGING" satisfies ActionTaskCode,
					targetRoles: filterRolesForClinicMode(imagingRoles, soloMode),
					studyId: study.id,
					modality: modalityLabel,
					bindingStatus: "unassigned",
					bindingConfidence: 0,
					toothCode: study.toothCode ?? null,
					capturedAt: capturedAtIso,
					unboundAt: now.toISOString(),
					actionKind: "open_imaging_bind_drawer",
					actionLabel: "Привязать к пациенту",
					canCloseShiftWithoutBlocking: true,
				},
				expiresAt,
			},
		],
		now,
	);
}

/**
 * Auto-resolves `emr_savior` alerts whose underlying visits are now signed or
 * have a non-empty summary/diary entry inside the caller's TX.
 */
export async function resolveFilledEmrAlertsInTx(
	tx: TenantDb,
	organizationId: string,
	now = new Date(),
): Promise<number> {
	if (!isValidUuid(organizationId)) return 0;

	let lastId: string | null = null;
	let totalResolved = 0;

	while (true) {
		const conditions = [
			eq(proactiveClinicalAlerts.organizationId, organizationId),
			eq(proactiveClinicalAlerts.alertDomain, "emr_savior"),
			inArray(proactiveClinicalAlerts.status, ["active", "acknowledged"]),
			sql`${proactiveClinicalAlerts.dedupeKey} LIKE 'emr_savior_%'`,
		];
		if (lastId) {
			conditions.push(gt(proactiveClinicalAlerts.id, lastId));
		}

		const openAlerts = await tx
			.select({
				id: proactiveClinicalAlerts.id,
				dedupeKey: proactiveClinicalAlerts.dedupeKey,
				visitId: proactiveClinicalAlerts.visitId,
			})
			.from(proactiveClinicalAlerts)
			.where(and(...conditions))
			.orderBy(asc(proactiveClinicalAlerts.id))
			.limit(KEYSET_BATCH_SIZE);

		if (openAlerts.length === 0) break;

		const visitIds = Array.from(
			new Set(
				openAlerts
					.map((a) => a.visitId ?? a.dedupeKey.replace(/^emr_savior_/, ""))
					.filter((id): id is string => isValidUuid(id)),
			),
		);

		const visitById = new Map<string, { id: string; status: string; doctorSummary: string | null }>();
		const filledDiaryVisitIds = new Set<string>();

		if (visitIds.length > 0) {
			const visitRows = await tx
				.select({
					id: visits.id,
					status: visits.status,
					doctorSummary: visits.doctorSummary,
				})
				.from(visits)
				.where(
					and(
						eq(visits.organizationId, organizationId),
						inArray(visits.id, visitIds),
					),
				)
				.limit(visitIds.length);

			for (const v of visitRows) {
				visitById.set(v.id, v);
			}

			const diaryRows = await tx
				.select({
					visitId: visitDiaries.visitId,
					content: visitDiaries.content,
					treatmentDescription: visitDiaries.treatmentDescription,
				})
				.from(visitDiaries)
				.where(
					and(
						eq(visitDiaries.organizationId, organizationId),
						inArray(visitDiaries.visitId, visitIds),
					),
				);

			for (const d of diaryRows) {
				if (d.content.trim().length > 0 || (d.treatmentDescription?.trim().length ?? 0) > 0) {
					filledDiaryVisitIds.add(d.visitId);
				}
			}
		}

		const resolvedAlertIds: string[] = [];
		for (const alert of openAlerts) {
			const vid = alert.visitId ?? alert.dedupeKey.replace(/^emr_savior_/, "");
			const visit = visitById.get(vid);
			const isResolved =
				!visit ||
				visit.status === "signed" ||
				visit.status === "voided" ||
				(visit.doctorSummary?.trim().length ?? 0) > 0 ||
				filledDiaryVisitIds.has(vid);
			if (isResolved) {
				resolvedAlertIds.push(alert.id);
			}
		}

		if (resolvedAlertIds.length > 0) {
			const updated = await tx
				.update(proactiveClinicalAlerts)
				.set({
					status: "resolved",
					payloadJson: sql`${proactiveClinicalAlerts.payloadJson} || ${JSON.stringify({
						resolvedReason: "visit_diary_filled",
						resolvedAt: now.toISOString(),
					})}::jsonb`,
					updatedAt: now,
				})
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, organizationId),
						inArray(proactiveClinicalAlerts.id, resolvedAlertIds),
					),
				)
				.returning({ id: proactiveClinicalAlerts.id });
			totalResolved += updated.length;
		}

		if (openAlerts.length < KEYSET_BATCH_SIZE) break;
		const nextLastId = openAlerts[openAlerts.length - 1]?.id ?? null;
		if (!nextLastId || nextLastId === lastId) break;
		lastId = nextLastId;
	}

	return totalResolved;
}

/**
 * Auto-resolves `ztl_lookahead` alerts whose dedupeKeys are no longer active.
 */
export async function resolveClearedZtlAlertsInTx(
	tx: TenantDb,
	organizationId: string,
	activeDedupeKeys: ReadonlySet<string>,
	now = new Date(),
): Promise<number> {
	if (!isValidUuid(organizationId)) return 0;
	return resolveMissingAlertsByPrefixInTx(
		tx,
		organizationId,
		"ztl_lookahead",
		"ztl_alert_",
		activeDedupeKeys,
		now,
	);
}

/**
 * Materializes & auto-resolves all Phase-A Zero-DDL action tasks for an organization
 * inside the caller-supplied PG18 transaction.
 */
export async function materializeActionTasksInTx(
	tx: TenantDb,
	organizationId: string,
	options?: MaterializeActionTasksOptions | undefined,
): Promise<MaterializeActionTasksResult> {
	const now = options?.now ?? new Date();
	const expiresAt = new Date(now.getTime() + 72 * 60 * 60_000);
	const maxPerDomain = Math.max(1, Math.min(200, options?.maxPerDomain ?? 100));
	const lookAheadHours = options?.ztlLookAheadHours ?? 48;

	const [orgRow] = await tx
		.select({ clinicMode: organizations.clinicMode })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const clinicMode = orgRow?.clinicMode ?? "one_chair";
	const soloMode = isSoloMode(clinicMode);

	const rawTz =
		options?.timezone?.trim() ||
		(await clinicTimeZone(organizationId, tx)) ||
		DEFAULT_CLINIC_TIMEZONE;
	const orgTz = isValidIanaTimeZone(rawTz) ? rawTz : DEFAULT_CLINIC_TIMEZONE;
	const { startUtc, endUtc } = getClinicDayBoundsUtc(
		getClinicTodayYmd(orgTz, now),
		orgTz,
	);

	// ─── 1. UNMATCHED_IMAGING ────────────────────────────────────────────────
	const pendingStudies = await tx
		.select({
			id: imagingStudies.id,
			title: imagingStudies.title,
			modality: imagingStudies.modality,
			kind: imagingStudies.kind,
			toothCode: imagingStudies.toothCode,
			bindingStatus: imagingStudies.bindingStatus,
			bindingConfidence: imagingStudies.bindingConfidence,
			dicomPatientName: imagingStudies.dicomPatientName,
			capturedAt: imagingStudies.capturedAt,
		})
		.from(imagingStudies)
		.where(
			and(
				eq(imagingStudies.organizationId, organizationId),
				inArray(imagingStudies.bindingStatus, ["unassigned", "pending_review"]),
				ne(imagingStudies.status, "failed"),
				sql`(${imagingStudies.patientId} is null or not exists (select 1 from patients p_sb where p_sb.id = ${imagingStudies.patientId} and p_sb.is_training_sandbox = true))`,
				sql`(${imagingStudies.visitId} is null or not exists (select 1 from visits v_sb where v_sb.id = ${imagingStudies.visitId} and v_sb.is_training_sandbox = true))`,
			),
		)
		.orderBy(asc(imagingStudies.capturedAt), asc(imagingStudies.id))
		.limit(maxPerDomain);

	const activeImagingKeys = new Set<string>();
	const imagingAlertRecords: TaskAlertRecord[] = [];
	const imagingRoles = [
		...resolveDefaultAlertTargetRoles("unmatched_imaging", clinicMode),
	];
	for (const study of pendingStudies) {
		const dedupeKey = `study:${study.id}`;
		activeImagingKeys.add(dedupeKey);
		const label = study.dicomPatientName?.trim() || study.title;
		const modalityLabel = study.modality?.trim() || study.kind.toUpperCase();
		const toothPart = study.toothCode ? `, зуб ${study.toothCode}` : "";
		imagingAlertRecords.push({
			alertDomain: "unmatched_imaging",
			dedupeKey,
			patientId: null,
			appointmentId: null,
			visitId: null,
			severity: study.bindingStatus === "pending_review" ? "warning" : "info",
			title: "Снимок ждёт привязки к пациенту",
			message: `Проверьте снимок (${modalityLabel}${toothPart}: ${label}) и выберите нужную карту пациента.`,
			payloadJson: {
				taskCode: "UNMATCHED_IMAGING" satisfies ActionTaskCode,
				targetRoles: imagingRoles,
				studyId: study.id,
				modality: modalityLabel,
				bindingStatus: study.bindingStatus,
				bindingConfidence: study.bindingConfidence,
				toothCode: study.toothCode,
				capturedAt: study.capturedAt.toISOString(),
				actionKind: "open_imaging_bind_drawer",
				actionLabel: "Привязать к пациенту",
				canCloseShiftWithoutBlocking: true,
			},
			expiresAt,
		});
	}
	await upsertTaskAlertsBatchInTx(tx, organizationId, imagingAlertRecords, now);
	let resolvedImaging = 0;
	if (pendingStudies.length < maxPerDomain) {
		resolvedImaging = await resolveMissingAlertsByPrefixInTx(
			tx,
			organizationId,
			"unmatched_imaging",
			"study:",
			activeImagingKeys,
			now,
		);
	} else {
		taskMaterializerLogger.warn(
			{ organizationId, maxPerDomain, count: pendingStudies.length },
			"[actionTaskMaterializer] unmatched_imaging hit maxPerDomain cap; skipping auto-resolve to avoid closing open tasks",
		);
	}

	// ─── 2. MISSING_EMR_DIARY (incl. >24h overdue escalation) ────────────────
	const emrLookbackStartUtc = new Date(startUtc.getTime() - EMR_DIARY_LOOKBACK_DAYS * MS_PER_DAY);
	const draftVisits = await tx
		.select({
			visitId: visits.id,
			patientId: visits.patientId,
			appointmentId: visits.appointmentId,
			patientFullName: patients.fullName,
			doctorUserId: appointments.doctorUserId,
			createdAt: visits.createdAt,
		})
		.from(visits)
		.leftJoin(patients, eq(visits.patientId, patients.id))
		.leftJoin(appointments, eq(visits.appointmentId, appointments.id))
		.where(
			and(
				eq(visits.organizationId, organizationId),
				// PG18 visit_status enum contains strictly ["draft", "signed", "voided"].
				eq(visits.status, "draft"),
				gte(visits.createdAt, emrLookbackStartUtc),
				lt(visits.createdAt, endUtc),
				or(isNull(visits.doctorSummary), eq(visits.doctorSummary, "")),
				isNotSandboxVisitSql(),
			),
		)
		.orderBy(asc(visits.createdAt), asc(visits.id))
		.limit(maxPerDomain);

	const draftVisitIds = draftVisits.map((v) => v.visitId);
	const filledDiarySet = new Set<string>();
	if (draftVisitIds.length > 0) {
		const diaries = await tx
			.select({
				visitId: visitDiaries.visitId,
				content: visitDiaries.content,
				treatmentDescription: visitDiaries.treatmentDescription,
			})
			.from(visitDiaries)
			.where(
				and(
					eq(visitDiaries.organizationId, organizationId),
					inArray(visitDiaries.visitId, draftVisitIds),
				),
			);
		for (const d of diaries) {
			if (
				d.content.trim().length > 0 ||
				(d.treatmentDescription?.trim().length ?? 0) > 0
			) {
				filledDiarySet.add(d.visitId);
			}
		}
	}

	const activeEmrKeys = new Set<string>();
	const emrAlertRecords: TaskAlertRecord[] = [];
	const emrCurrentRoles = filterRolesForClinicMode(["doctor"], soloMode);
	const emrEscalatedRoles = filterRolesForClinicMode(["doctor", "head_doctor"], soloMode);
	for (const v of draftVisits) {
		if (filledDiarySet.has(v.visitId)) continue;
		const dedupeKey = `emr_savior_${v.visitId}`;
		activeEmrKeys.add(dedupeKey);
		const patientLabel = v.patientFullName?.trim() || "пациента";
		const ageMs = Math.max(0, now.getTime() - v.createdAt.getTime());
		const isOverdue24h = ageMs >= MS_PER_DAY;
		const ageHours = Math.floor(ageMs / MS_PER_HOUR);
		emrAlertRecords.push({
			alertDomain: "emr_savior",
			dedupeKey,
			patientId: v.patientId,
			appointmentId: v.appointmentId,
			visitId: v.visitId,
			severity: isOverdue24h ? "critical" : "warning",
			title: isOverdue24h
				? "Просрочена медкарта приёма (>24 ч)"
				: "Медкарта приёма не заполнена",
			message: isOverdue24h
				? `Дневник визита для ${patientLabel} не заполнен уже ${ageHours} ч.`
				: `Заполните дневник визита для ${patientLabel}, чтобы завершить запись смены.`,
			payloadJson: {
				taskCode: "MISSING_EMR_DIARY" satisfies ActionTaskCode,
				targetRoles: isOverdue24h ? emrEscalatedRoles : emrCurrentRoles,
				assigneeUserId: v.doctorUserId ?? null,
				visitId: v.visitId,
				patientId: v.patientId,
				appointmentId: v.appointmentId,
				escalationLevel: isOverdue24h ? "overdue_24h" : "shift_current",
				visibilityPhase: isOverdue24h ? "escalated" : "realtime",
				ageHours,
				actionKind: "open_visit_diary",
				actionLabel: "Заполнить дневник",
				canCloseShiftWithoutBlocking: true,
			},
			expiresAt,
		});
	}
	const emrUpserted = await upsertTaskAlertsBatchInTx(tx, organizationId, emrAlertRecords, now);
	let resolvedEmr = 0;
	if (draftVisits.length < maxPerDomain) {
		resolvedEmr = await resolveMissingAlertsByPrefixInTx(
			tx,
			organizationId,
			"emr_savior",
			"emr_savior_",
			activeEmrKeys,
			now,
			emrLookbackStartUtc,
		);
	} else {
		taskMaterializerLogger.warn(
			{ organizationId, maxPerDomain, count: draftVisits.length },
			"[actionTaskMaterializer] emr_savior hit maxPerDomain cap; skipping auto-resolve to avoid closing open tasks",
		);
	}

	// ─── 3. UNBILLED_COMPLETED_VISIT ─────────────────────────────────────────
	const unbilledLookbackStartUtc = new Date(
		startUtc.getTime() - UNBILLED_VISIT_LOOKBACK_DAYS * MS_PER_DAY,
	);
	const completedAppts = await tx
		.select({
			appointmentId: appointments.id,
			patientId: appointments.patientId,
			patientFullName: patients.fullName,
			doctorUserId: appointments.doctorUserId,
			startsAt: appointments.startsAt,
			reason: appointments.reason,
			comment: appointments.comment,
			clinicalStage: appointments.clinicalStage,
		})
		.from(appointments)
		.leftJoin(patients, eq(appointments.patientId, patients.id))
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				eq(appointments.status, "completed"),
				gte(appointments.startsAt, unbilledLookbackStartUtc),
				lt(appointments.startsAt, endUtc),
				isNotSandboxAppointmentSql(),
			),
		)
		.orderBy(asc(appointments.startsAt), asc(appointments.id))
		.limit(maxPerDomain);

	const completedApptIds = completedAppts.map((a) => a.appointmentId);
	const visitsByApptId = new Map<string, string[]>();
	const apptVisitIds: string[] = [];
	if (completedApptIds.length > 0) {
		const linkedVisits = await tx
			.select({ id: visits.id, appointmentId: visits.appointmentId })
			.from(visits)
			.where(
				and(
					eq(visits.organizationId, organizationId),
					inArray(visits.appointmentId, completedApptIds),
				),
			)
			.orderBy(asc(visits.createdAt), asc(visits.id))
			.limit(completedApptIds.length * 4);
		for (const lv of linkedVisits) {
			if (!lv.appointmentId) continue;
			const bucket = visitsByApptId.get(lv.appointmentId);
			if (bucket) bucket.push(lv.id);
			else visitsByApptId.set(lv.appointmentId, [lv.id]);
			apptVisitIds.push(lv.id);
		}
	}

	const billedVisitIds = new Set<string>();
	const hasAnyItemVisitIds = new Set<string>();
	const pricedVisitIds = new Set<string>();
	if (apptVisitIds.length > 0) {
		const invRows = await tx
			.select({ visitId: patientInvoices.visitId })
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.organizationId, organizationId),
					inArray(patientInvoices.visitId, apptVisitIds),
					ne(patientInvoices.status, "voided"),
				),
			)
			.groupBy(patientInvoices.visitId)
			.orderBy(asc(patientInvoices.visitId));
		const payRows = await tx
			.select({ visitId: payments.visitId })
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, organizationId),
					inArray(payments.visitId, apptVisitIds),
					eq(payments.status, "paid"),
				),
			)
			.groupBy(payments.visitId)
			.orderBy(asc(payments.visitId));
		const itemRows = await tx
			.select({
				visitId: treatmentItems.visitId,
				hasPricedItem: sql<boolean>`bool_or((coalesce(${treatmentItems.priceKopecks}, 0)::bigint - coalesce(${treatmentItems.discountKopecks}, 0)::bigint) > 0)`,
			})
			.from(treatmentItems)
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					inArray(treatmentItems.visitId, apptVisitIds),
					ne(treatmentItems.status, "cancelled"),
				),
			)
			.groupBy(treatmentItems.visitId)
			.orderBy(asc(treatmentItems.visitId));

		for (const inv of invRows) {
			if (inv.visitId) billedVisitIds.add(inv.visitId);
		}
		for (const pay of payRows) {
			if (pay.visitId) billedVisitIds.add(pay.visitId);
		}
		for (const item of itemRows) {
			if (!item.visitId) continue;
			hasAnyItemVisitIds.add(item.visitId);
			if (item.hasPricedItem) {
				pricedVisitIds.add(item.visitId);
			}
		}
	}

	const activeUnbilledKeys = new Set<string>();
	const unbilledAlertRecords: TaskAlertRecord[] = [];
	const billingRoles = filterRolesForClinicMode(
		["senior_admin", "registrar"],
		soloMode,
	);
	for (const appt of completedAppts) {
		const visitIds = visitsByApptId.get(appt.appointmentId) ?? [];
		const unbilledVisitIds = visitIds.filter((vid) => !billedVisitIds.has(vid));
		const unbilledPricedVisitId =
			unbilledVisitIds.find((vid) => pricedVisitIds.has(vid)) ?? null;
		const hasAnyBilledVisit = visitIds.some((vid) => billedVisitIds.has(vid));
		const hasAnyZeroOnlyItems = visitIds.some((vid) => hasAnyItemVisitIds.has(vid));

		if (!unbilledPricedVisitId) {
			if (hasAnyBilledVisit) continue;
			// Explicitly zero-priced treatment items (e.g. warranty checkup) are free and must not alert.
			if (hasAnyZeroOnlyItems) continue;
			// Completed appointments without priced items tagged as explicit free exam are excluded.
			if (isExplicitFreeExamAppointment(appt)) continue;
		}

		const targetVisitId =
			unbilledPricedVisitId ?? unbilledVisitIds[0] ?? visitIds[0] ?? null;
		const hasPricedItems = unbilledPricedVisitId !== null;
		const hasAnyItems = targetVisitId
			? hasAnyItemVisitIds.has(targetVisitId)
			: hasAnyZeroOnlyItems;

		const dedupeKey = `unbilled_appt_${appt.appointmentId}`;
		activeUnbilledKeys.add(dedupeKey);
		const patientLabel = appt.patientFullName?.trim() || "пациента";
		unbilledAlertRecords.push({
			alertDomain: "emr_savior",
			dedupeKey,
			patientId: appt.patientId,
			appointmentId: appt.appointmentId,
			visitId: targetVisitId,
			severity: "warning",
			title: hasPricedItems
				? "Приём завершён без счёта"
				: "Приём завершён без позиций и счёта",
			message: hasPricedItems
				? `Выставьте счёт за завершённый приём (${patientLabel}, ${formatDateTimeRu(appt.startsAt, orgTz)}).`
				: `Укажите выполненные услуги или отметьте бесплатный осмотр (${patientLabel}, ${formatDateTimeRu(appt.startsAt, orgTz)}).`,
			payloadJson: {
				taskCode: "UNBILLED_COMPLETED_VISIT" satisfies ActionTaskCode,
				targetRoles: billingRoles,
				visitId: targetVisitId,
				appointmentId: appt.appointmentId,
				patientId: appt.patientId,
				hasTreatmentItems: hasAnyItems,
				actionKind: "open_visit_billing",
				actionLabel: "Выставить счёт",
				canCloseShiftWithoutBlocking: true,
			},
			expiresAt,
		});
	}
	const unbilledUpserted = await upsertTaskAlertsBatchInTx(
		tx,
		organizationId,
		unbilledAlertRecords,
		now,
	);
	let resolvedUnbilled = 0;
	if (completedAppts.length < maxPerDomain) {
		resolvedUnbilled = await resolveMissingAlertsByPrefixInTx(
			tx,
			organizationId,
			"emr_savior",
			"unbilled_appt_",
			activeUnbilledKeys,
			now,
			unbilledLookbackStartUtc,
		);
	} else {
		taskMaterializerLogger.warn(
			{ organizationId, maxPerDomain, count: completedAppts.length },
			"[actionTaskMaterializer] unbilled_appt hit maxPerDomain cap; skipping auto-resolve to avoid closing open tasks",
		);
	}

	// ─── 4. ZTL_OVERDUE / LOOKAHEAD ──────────────────────────────────────────
	const windowEnd = new Date(now.getTime() + lookAheadHours * 60 * 60_000);
	const upcomingAppts = await tx
		.select({
			appointmentId: appointments.id,
			patientId: appointments.patientId,
			doctorUserId: appointments.doctorUserId,
			startsAt: appointments.startsAt,
			patientFullName: patients.fullName,
			doctorFullName: users.fullName,
		})
		.from(appointments)
		.leftJoin(patients, eq(appointments.patientId, patients.id))
		.leftJoin(users, eq(appointments.doctorUserId, users.id))
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				gte(appointments.startsAt, now),
				lte(appointments.startsAt, windowEnd),
				inArray(appointments.status, ["planned", "confirmed"]),
				isNotSandboxAppointmentSql(),
			),
		)
		.orderBy(asc(appointments.startsAt), asc(appointments.id))
		.limit(maxPerDomain);

	const upcomingPatientIds = Array.from(
		new Set(
			upcomingAppts
				.map((a) => a.patientId)
				.filter((id): id is string => typeof id === "string" && isValidUuid(id)),
		),
	);

	const activeOrdersByPatient = new Map<
		string,
		Array<{
			id: string;
			status: string;
			toothFdi: string | null;
			material: string | null;
			dueDate: Date | null;
		}>
	>();
	const labOrderLimit = maxPerDomain * 2;
	let orderRowsCount = 0;

	if (upcomingPatientIds.length > 0) {
		const orderRows = await tx
			.select({
				id: labOrders.id,
				patientId: labOrders.patientId,
				status: labOrders.status,
				toothFdi: labOrders.toothFdi,
				material: labOrders.material,
				dueDate: labOrders.dueDate,
			})
			.from(labOrders)
			.where(
				and(
					eq(labOrders.organizationId, organizationId),
					inArray(labOrders.patientId, upcomingPatientIds),
					inArray(labOrders.status, [...ACTIVE_LAB_ORDER_STATUSES]),
					isNotSandboxLabOrderSql(),
				),
			)
			.orderBy(asc(labOrders.dueDate), asc(labOrders.id))
			.limit(labOrderLimit);
		orderRowsCount = orderRows.length;

		for (const order of orderRows) {
			const list = activeOrdersByPatient.get(order.patientId);
			if (list) list.push(order);
			else activeOrdersByPatient.set(order.patientId, [order]);
		}
	}

	const activeZtlKeys = new Set<string>();
	const ztlAlertRecords: TaskAlertRecord[] = [];
	const ztlRoles = [
		...resolveDefaultAlertTargetRoles("ztl_lookahead", clinicMode),
	];

	for (const appt of upcomingAppts) {
		if (!appt.patientId) continue;
		const orders = activeOrdersByPatient.get(appt.patientId) ?? [];
		const hoursUntil = Math.max(
			0,
			Math.round((appt.startsAt.getTime() - now.getTime()) / (60 * 60_000)),
		);
		const { urgency, cascadeStage } = classifyZtlLookAheadUrgency(hoursUntil);
		const patientLabel = appt.patientFullName?.trim() || "";
		const patientPart = patientLabel ? ` для ${patientLabel}` : "";
		const timeFormatted = formatDateTimeRu(appt.startsAt, orgTz);

		for (const order of orders) {
			const dedupeKey = `ztl_alert_${appt.appointmentId}_${order.id}`;
			activeZtlKeys.add(dedupeKey);
			const statusRu = LAB_ORDER_STATUS_RU_MAP[order.status] ?? order.status;
			const shortCode = formatShortEntityCode(order.id, 8);
			const toothInfo = order.toothFdi ? `зуб ${order.toothFdi}` : "конструкция";
			const materialInfo = order.material ? ` (${order.material})` : "";
			const severity: ProactiveClinicalAlertSeverity =
				urgency === "CRITICAL"
					? "critical"
					: urgency === "HIGH"
						? "warning"
						: "info";

			ztlAlertRecords.push({
				alertDomain: "ztl_lookahead",
				dedupeKey,
				patientId: appt.patientId,
				appointmentId: appt.appointmentId,
				visitId: null,
				severity,
				title: "Контроль готовности лабораторной работы",
				message: `Через ${hoursUntil} ч (${timeFormatted}) приём${patientPart}. Наряд #${shortCode} (${toothInfo}${materialInfo}) в статусе «${statusRu}».`,
				payloadJson: {
					taskCode: "ZTL_OVERDUE" satisfies ActionTaskCode,
					targetRoles: ztlRoles,
					assigneeUserId: appt.doctorUserId ?? null,
					labOrderId: order.id,
					cascadeStage,
					urgency,
					dueDate: order.dueDate ? order.dueDate.toISOString() : null,
					actionKind: "open_lab_order",
					actionLabel: "Проверить наряд",
					canCloseShiftWithoutBlocking: true,
				},
				expiresAt,
			});
		}
	}
	let ztlUpserted = await upsertTaskAlertsBatchInTx(tx, organizationId, ztlAlertRecords, now);

	let resolvedZtl = 0;
	if (upcomingAppts.length < maxPerDomain && orderRowsCount < labOrderLimit) {
		resolvedZtl = await resolveMissingAlertsByPrefixInTx(
			tx,
			organizationId,
			"ztl_lookahead",
			"ztl_alert_",
			activeZtlKeys,
			now,
		);
	} else {
		taskMaterializerLogger.warn(
			{
				organizationId,
				maxPerDomain,
				labOrderLimit,
				upcomingApptsCount: upcomingAppts.length,
				orderRowsCount,
			},
			"[actionTaskMaterializer] ztl_alert hit query cap; skipping auto-resolve to avoid closing open tasks",
		);
	}

	// 4b. Overdue lab orders even without an appointment inside the 48h window
	const overdueOrders = await tx
		.select({
			id: labOrders.id,
			patientId: labOrders.patientId,
			doctorId: labOrders.doctorId,
			status: labOrders.status,
			toothFdi: labOrders.toothFdi,
			material: labOrders.material,
			dueDate: labOrders.dueDate,
		})
		.from(labOrders)
		.where(
			and(
				eq(labOrders.organizationId, organizationId),
				lt(labOrders.dueDate, now),
				inArray(labOrders.status, [...ACTIVE_LAB_ORDER_STATUSES]),
				isNotSandboxLabOrderSql(),
			),
		)
		.orderBy(asc(labOrders.dueDate), asc(labOrders.id))
		.limit(maxPerDomain);

	const activeOverdueKeys = new Set<string>();
	const overdueAlertRecords: TaskAlertRecord[] = [];
	for (const order of overdueOrders) {
		const dedupeKey = `ztl_overdue_${order.id}`;
		activeOverdueKeys.add(dedupeKey);
		const statusRu = LAB_ORDER_STATUS_RU_MAP[order.status] ?? order.status;
		const shortCode = formatShortEntityCode(order.id, 8);
		const toothInfo = order.toothFdi ? `зуб ${order.toothFdi}` : "конструкция";
		const materialInfo = order.material ? ` (${order.material})` : "";
		overdueAlertRecords.push({
			alertDomain: "ztl_lookahead",
			dedupeKey,
			patientId: order.patientId,
			appointmentId: null,
			visitId: null,
			severity: "critical",
			title: "Просрочен срок лабораторной работы",
			message: `Наряд #${shortCode} (${toothInfo}${materialInfo}) в статусе «${statusRu}» просрочен по дате готовности. Уточните статус в лаборатории.`,
			payloadJson: {
				taskCode: "ZTL_OVERDUE" satisfies ActionTaskCode,
				targetRoles: ztlRoles,
				assigneeUserId: order.doctorId ?? null,
				labOrderId: order.id,
				cascadeStage: "overdue",
				urgency: "CRITICAL",
				dueDate: order.dueDate ? order.dueDate.toISOString() : null,
				actionKind: "open_lab_order",
				actionLabel: "Проверить наряд",
				canCloseShiftWithoutBlocking: true,
			},
			expiresAt,
		});
	}
	ztlUpserted += await upsertTaskAlertsBatchInTx(tx, organizationId, overdueAlertRecords, now);

	let resolvedOverdue = 0;
	if (overdueOrders.length < maxPerDomain) {
		resolvedOverdue = await resolveMissingAlertsByPrefixInTx(
			tx,
			organizationId,
			"ztl_lookahead",
			"ztl_overdue_",
			activeOverdueKeys,
			now,
		);
	} else {
		taskMaterializerLogger.warn(
			{ organizationId, maxPerDomain, count: overdueOrders.length },
			"[actionTaskMaterializer] ztl_overdue hit maxPerDomain cap; skipping auto-resolve to avoid closing open tasks",
		);
	}

	return {
		organizationId,
		clinicMode,
		isSoloDoctorMode: soloMode,
		canCloseShiftWithoutBlocking: true,
		unmatchedImaging: {
			active: activeImagingKeys.size,
			upserted: pendingStudies.length,
			autoResolved: resolvedImaging,
		},
		missingEmrDiary: {
			active: activeEmrKeys.size,
			upserted: emrUpserted,
			autoResolved: resolvedEmr,
		},
		unbilledVisits: {
			active: activeUnbilledKeys.size,
			upserted: unbilledUpserted,
			autoResolved: resolvedUnbilled,
		},
		ztlOverdue: {
			active: activeZtlKeys.size + activeOverdueKeys.size,
			upserted: ztlUpserted,
			autoResolved: resolvedZtl + resolvedOverdue,
		},
	};
}

/**
 * Convenience wrapper opening a tenant write transaction for standalone materialization.
 */
export async function materializeOrganizationActionTasks(
	organizationId: string,
	options?: MaterializeActionTasksOptions | undefined,
): Promise<MaterializeActionTasksResult> {
	return withTenantWriteCtx(organizationId, async (tx) =>
		materializeActionTasksInTx(tx, organizationId, options),
	);
}
