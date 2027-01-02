import { type SQL, and, asc, eq, gt, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { SERVER_TIME_HEADER, isValidUuid, parseStrictInteger } from "@dental/shared";
import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import { safeJsonStringify } from "../../../core/safeJson.js";
import { type TenantDb, withTenantReadCtx } from "../../../db/rls.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	appointments,
	chairs,
	clinicalTasks,
	dmsGuaranteeLetters,
	familyGroups,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	syncChangeLog,
	syncEntityVectors,
	syncTombstones,
	toothStates,
	treatmentItems,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
} from "../../../db/schema.js";
import { SYNC_STREAM_CHUNK_SIZE } from "./constants.js";
import type { SyncNodeInfo, SyncPullOptions, SyncPullResult } from "./types.js";

const syncStreamLogger = createApiLogger("syncStreamTransport");
const CURSOR_V1_PREFIX = "keyset:v1:";
const CURSOR_V2_SEQ_PREFIX = "seq:v2:";

const streamKeysetPointSchema = z.object({
	ts: z.string(),
	id: z.string(),
});

const streamIdKeysetPointSchema = z.object({
	id: z.string(),
});

const compositeSyncPullCursorSchema = z.object({
	sinceIso: z.string(),
	vectors: streamKeysetPointSchema.optional(),
	patients: streamKeysetPointSchema.optional(),
	visits: streamKeysetPointSchema.optional(),
	visitDiaries: streamKeysetPointSchema.optional(),
	payments: streamKeysetPointSchema.optional(),
	appointments: streamKeysetPointSchema.optional(),
	toothStates: streamKeysetPointSchema.optional(),
	invoices: streamKeysetPointSchema.optional(),
	tombstones: streamKeysetPointSchema.optional(),
	treatmentPlans: streamKeysetPointSchema.optional(),
	treatmentItems: streamIdKeysetPointSchema.optional(),
	clinicalTasks: streamKeysetPointSchema.optional(),
	serviceCatalogItems: streamIdKeysetPointSchema.optional(),
	chairs: streamIdKeysetPointSchema.optional(),
	users: streamKeysetPointSchema.optional(),
	familyGroups: streamKeysetPointSchema.optional(),
	dmsGuaranteeLetters: streamKeysetPointSchema.optional(),
});

const seqPullCursorSchema = z.object({
	sinceSeq: z.number().int().nonnegative(),
	sinceIso: z.string().optional(),
});

export interface StreamKeysetPoint {
	ts: string;
	id: string;
}

export interface StreamIdKeysetPoint {
	id: string;
}

export interface CompositeSyncPullCursor {
	sinceIso: string;
	vectors?: StreamKeysetPoint | undefined;
	patients?: StreamKeysetPoint | undefined;
	visits?: StreamKeysetPoint | undefined;
	visitDiaries?: StreamKeysetPoint | undefined;
	payments?: StreamKeysetPoint | undefined;
	appointments?: StreamKeysetPoint | undefined;
	toothStates?: StreamKeysetPoint | undefined;
	invoices?: StreamKeysetPoint | undefined;
	tombstones?: StreamKeysetPoint | undefined;
	treatmentPlans?: StreamKeysetPoint | undefined;
	treatmentItems?: StreamIdKeysetPoint | undefined;
	clinicalTasks?: StreamKeysetPoint | undefined;
	serviceCatalogItems?: StreamIdKeysetPoint | undefined;
	chairs?: StreamIdKeysetPoint | undefined;
	users?: StreamKeysetPoint | undefined;
	familyGroups?: StreamKeysetPoint | undefined;
	dmsGuaranteeLetters?: StreamKeysetPoint | undefined;
}

export interface SeqPullCursor {
	sinceSeq: number;
	sinceIso?: string | undefined;
}

export function encodeSyncPullCursor(cursor: CompositeSyncPullCursor): string {
	return `${CURSOR_V1_PREFIX}${Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url")}`;
}

export function encodeSeqPullCursor(cursor: SeqPullCursor): string {
	return `${CURSOR_V2_SEQ_PREFIX}${Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url")}`;
}

export function decodeSeqPullCursor(cursor?: string): SeqPullCursor | null {
	if (!cursor || !cursor.startsWith(CURSOR_V2_SEQ_PREFIX)) return null;
	try {
		const rawJson: unknown = JSON.parse(
			Buffer.from(cursor.slice(CURSOR_V2_SEQ_PREFIX.length), "base64url").toString("utf8"),
		);
		const parsed = seqPullCursorSchema.safeParse(rawJson);
		return parsed.success ? parsed.data : null;
	} catch (err: unknown) {
		syncStreamLogger.warn(
			{ err: safeLogError(err) },
			"[syncStreamTransport] Invalid base64url seq:v2 sync cursor",
		);
		return null;
	}
}

export function decodeSyncPullCursor(
	cursorOrIso?: string,
	sinceIso?: string,
): CompositeSyncPullCursor | null {
	const raw = cursorOrIso || sinceIso;
	if (!raw || raw.startsWith(CURSOR_V2_SEQ_PREFIX)) return null;
	if (raw.startsWith(CURSOR_V1_PREFIX)) {
		try {
			const rawJson: unknown = JSON.parse(
				Buffer.from(raw.slice(CURSOR_V1_PREFIX.length), "base64url").toString("utf8"),
			);
			const parsed = compositeSyncPullCursorSchema.safeParse(rawJson);
			if (parsed.success) {
				return parsed.data;
			}
		} catch (err: unknown) {
			syncStreamLogger.warn(
				{ err: safeLogError(err) },
				"[syncStreamTransport] Invalid base64url sync cursor",
			);
			return null;
		}
	}
	const parsedDate = new Date(raw);
	if (Number.isNaN(parsedDate.getTime())) return null;
	return { sinceIso: parsedDate.toISOString() };
}

function buildTupleKeysetWhere(
	tsColumn: AnyPgColumn | SQL,
	idColumn: AnyPgColumn,
	point: StreamKeysetPoint | undefined,
	fallbackSince: Date,
	isInitialSync: boolean,
): SQL | undefined {
	const tsExpr = sql`${tsColumn}`;
	if (point && isStrictUuid(point.id)) {
		const cursorTs = new Date(point.ts);
		if (!Number.isNaN(cursorTs.getTime())) {
			return or(
				gt(tsExpr, cursorTs),
				and(eq(tsExpr, cursorTs), gt(idColumn, point.id)),
			);
		}
	}
	if (isInitialSync) {
		return undefined;
	}
	return gte(tsExpr, fallbackSince);
}

function buildIdKeysetWhere(
	idColumn: AnyPgColumn,
	point: StreamIdKeysetPoint | undefined,
): SQL | undefined {
	if (point && isStrictUuid(point.id)) {
		return gt(idColumn, point.id);
	}
	return undefined;
}

function extractLastPoint(
	rows: readonly Record<string, unknown>[],
	tsField: string,
	prev: StreamKeysetPoint | undefined,
	fallbackTsField?: string,
): StreamKeysetPoint | undefined {
	if (rows.length === 0) return prev;
	const last = rows[rows.length - 1];
	if (!last || typeof last.id !== "string") return prev;
	const primaryTs = last[tsField];
	const rawTs =
		primaryTs !== null && primaryTs !== undefined
			? primaryTs
			: fallbackTsField
				? last[fallbackTsField]
				: undefined;
	if (!(rawTs instanceof Date) && typeof rawTs !== "string") return prev;
	const dateObj = rawTs instanceof Date ? rawTs : new Date(rawTs);
	if (Number.isNaN(dateObj.getTime())) return prev;
	return { ts: dateObj.toISOString(), id: last.id };
}

function extractLastIdPoint(
	rows: readonly Record<string, unknown>[],
	prev: StreamIdKeysetPoint | undefined,
): StreamIdKeysetPoint | undefined {
	if (rows.length === 0) return prev;
	const last = rows[rows.length - 1];
	if (!last || typeof last.id !== "string") return prev;
	return { id: last.id };
}

function isStrictUuid(value: unknown): value is string {
	return typeof value === "string" && value.trim() === value && isValidUuid(value);
}

function filterValidUuids(ids: Iterable<string>): string[] {
	const out: string[] = [];
	for (const id of ids) {
		if (isStrictUuid(id)) out.push(id);
	}
	return out;
}

const MAX_NODE_REGISTRY_ENTRIES = 1000;
const NODE_REGISTRY_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SYNC_PULL_LIMIT = 200;
const MAX_SYNC_PULL_LIMIT = 1000;
const MAX_AUX_SYNC_WINDOW_ROWS = 5000;

export { SERVER_TIME_HEADER };

export interface SyncStreamConnection {
	nodeId: string;
	organizationId: string;
	send(data: string): void;
	close(): void;
}

export class SyncStreamTransport {
	private static activeConnections = new BoundedTtlMap<string, SyncStreamConnection>({
		maxEntries: MAX_NODE_REGISTRY_ENTRIES,
		touchOnGet: false,
		onEvict: (_nodeId, connection, reason) => {
			if (reason === "capacity") {
				try {
					connection.close();
				} catch (err: unknown) {
					syncStreamLogger.debug(
						{ err: safeLogError(err) },
						"[SyncStreamTransport] Failed to close evicted connection",
					);
				}
			}
		},
	});
	private static nodeRegistry = new BoundedTtlMap<string, SyncNodeInfo>({
		maxEntries: MAX_NODE_REGISTRY_ENTRIES,
		ttlMs: NODE_REGISTRY_TTL_MS,
	});

	private static pruneNodeRegistry(nowMs = Date.now()): void {
		this.nodeRegistry.pruneExpired(nowMs);
		for (const [nodeId, info] of this.nodeRegistry.entries()) {
			if (this.activeConnections.has(nodeId)) continue;
			const lastSeenMs = Date.parse(info.lastSeenAt);
			if (Number.isFinite(lastSeenMs) && nowMs - lastSeenMs > NODE_REGISTRY_TTL_MS) {
				this.nodeRegistry.delete(nodeId);
			}
		}

		while (this.nodeRegistry.size > MAX_NODE_REGISTRY_ENTRIES) {
			let oldestKey: string | null = null;
			let oldestTime = Number.POSITIVE_INFINITY;
			for (const [nodeId, info] of this.nodeRegistry.entries()) {
				if (this.activeConnections.has(nodeId)) continue;
				const lastSeenMs = Date.parse(info.lastSeenAt);
				const score = Number.isFinite(lastSeenMs) ? lastSeenMs : 0;
				if (score < oldestTime) {
					oldestTime = score;
					oldestKey = nodeId;
				}
			}
			if (!oldestKey) break;
			this.nodeRegistry.delete(oldestKey);
		}
	}

	public static registerNodeConnection(connection: SyncStreamConnection): void {
		this.pruneNodeRegistry();
		this.activeConnections.set(connection.nodeId, connection);
		this.nodeRegistry.set(connection.nodeId, {
			nodeId: connection.nodeId,
			organizationId: connection.organizationId,
			status: "online",
			lastSeenAt: new Date().toISOString(),
			pendingMutationsCount: 0,
		});
		this.pruneNodeRegistry();
	}

	public static unregisterNodeConnection(nodeId: string): void {
		this.activeConnections.delete(nodeId);
		const existing = this.nodeRegistry.get(nodeId);
		if (existing) {
			this.nodeRegistry.set(nodeId, {
				...existing,
				status: "offline",
				lastSeenAt: new Date().toISOString(),
			});
		}
		this.pruneNodeRegistry();
	}

	public static broadcastToOrganization(
		organizationId: string,
		payload: Record<string, unknown>,
	): number {
		let deliveredCount = 0;
		const message = safeJsonStringify(payload);
		const deadNodeIds: string[] = [];

		for (const [nodeId, connection] of this.activeConnections) {
			if (connection.organizationId === organizationId) {
				try {
					connection.send(message);
					deliveredCount++;
				} catch (err: unknown) {
					syncStreamLogger.debug(
						{ err: safeLogError(err), nodeId, organizationId },
						"[SyncStreamTransport] Dead branch connection evicted on broadcast error",
					);
					deadNodeIds.push(nodeId);
				}
			}
		}

		for (const deadId of deadNodeIds) {
			this.activeConnections.delete(deadId);
			this.nodeRegistry.delete(deadId);
		}

		return deliveredCount;
	}

	public static chunkBatch<T>(
		items: T[],
		chunkSize = SYNC_STREAM_CHUNK_SIZE,
	): T[][] {
		if (items.length <= chunkSize) {
			return [items];
		}
		const chunks: T[][] = [];
		for (let i = 0; i < items.length; i += chunkSize) {
			chunks.push(items.slice(i, i + chunkSize));
		}
		return chunks;
	}

	private static selectSafePatientsProjection(
		tx: TenantDb,
		organizationId: string,
		whereExpr: SQL | undefined,
		limitCount: number,
		orderByMode: "id" | "updated_at_id",
	) {
		const patientColumns = {
			id: patients.id,
			organizationId: patients.organizationId,
			status: patients.status,
			fullName: patients.fullName,
			birthDate: patients.birthDate,
			phone: patients.phone,
			email: patients.email,
			familyGroupId: patients.familyGroupId,
			homeClinicId: patients.homeClinicId,
			mergedIntoPatientId: patients.mergedIntoPatientId,
			isSynced: patients.isSynced,
			isTrainingSandbox: patients.isTrainingSandbox,
			version: patients.version,
			createdAt: patients.createdAt,
			updatedAt: patients.updatedAt,
		};
		const whereClause = whereExpr
			? and(eq(patients.organizationId, organizationId), whereExpr)
			: eq(patients.organizationId, organizationId);
		return orderByMode === "updated_at_id"
			? tx
					.select(patientColumns)
					.from(patients)
					.where(whereClause)
					.orderBy(asc(patients.updatedAt), asc(patients.id))
					.limit(limitCount)
			: tx
					.select(patientColumns)
					.from(patients)
					.where(whereClause)
					.orderBy(asc(patients.id))
					.limit(limitCount);
	}

	private static selectSafeUsersProjection(
		tx: TenantDb,
		organizationId: string,
		whereExpr: SQL | undefined,
		limitCount: number,
	) {
		return tx
			.select({
				id: users.id,
				organizationId: users.organizationId,
				fullName: users.fullName,
				role: users.role,
				isActive: users.isActive,
				specialties: users.specialties,
				allowedClinicIds: users.allowedClinicIds,
				workingHours: users.workingHours,
				isMedicalWorker: users.isMedicalWorker,
				createdAt: users.createdAt,
			})
			.from(users)
			.where(
				whereExpr
					? and(eq(users.organizationId, organizationId), whereExpr)
					: eq(users.organizationId, organizationId),
			)
			.orderBy(asc(users.createdAt), asc(users.id))
			.limit(limitCount);
	}

	private static selectSafeVisitsProjection(
		tx: TenantDb,
		organizationId: string,
		whereExpr: SQL | undefined,
		limitCount: number,
		orderByMode: "id" | "updated_at_id",
	) {
		const visitColumns = {
			id: visits.id,
			organizationId: visits.organizationId,
			patientId: visits.patientId,
			appointmentId: visits.appointmentId,
			status: visits.status,
			qualityControlStatus: visits.qualityControlStatus,
			revision: visits.revision,
			complaint: visits.complaint,
			anamnesis: visits.anamnesis,
			objectiveStatus: visits.objectiveStatus,
			diagnosis: visits.diagnosis,
			treatmentPlan: visits.treatmentPlan,
			doctorSummary: visits.doctorSummary,
			hygieneIndices: visits.hygieneIndices,
			signedAt: visits.signedAt,
			isTrainingSandbox: visits.isTrainingSandbox,
			createdAt: visits.createdAt,
			updatedAt: visits.updatedAt,
		};
		const whereClause = whereExpr
			? and(eq(visits.organizationId, organizationId), whereExpr)
			: eq(visits.organizationId, organizationId);
		return orderByMode === "updated_at_id"
			? tx
					.select(visitColumns)
					.from(visits)
					.where(whereClause)
					.orderBy(asc(visits.updatedAt), asc(visits.id))
					.limit(limitCount)
			: tx
					.select(visitColumns)
					.from(visits)
					.where(whereClause)
					.orderBy(asc(visits.id))
					.limit(limitCount);
	}

	private static selectSafeVisitDiariesProjection(
		tx: TenantDb,
		organizationId: string,
		whereExpr: SQL | undefined,
		limitCount: number,
		orderByMode: "id" | "updated_at_id",
	) {
		const diaryColumns = {
			id: visitDiaries.id,
			organizationId: visitDiaries.organizationId,
			visitId: visitDiaries.visitId,
			patientId: visitDiaries.patientId,
			draftAuthorId: visitDiaries.draftAuthorId,
			authorId: visitDiaries.authorId,
			doctorId: visitDiaries.doctorId,
			complaint: visitDiaries.complaint,
			anamnesis: visitDiaries.anamnesis,
			statusLocalis: visitDiaries.statusLocalis,
			diagnosisIcd10: visitDiaries.diagnosisIcd10,
			diagnosisTooth: visitDiaries.diagnosisTooth,
			treatmentDescription: visitDiaries.treatmentDescription,
			complications: visitDiaries.complications,
			comorbidities: visitDiaries.comorbidities,
			content: visitDiaries.content,
			isLocked: visitDiaries.isLocked,
			lockedAt: visitDiaries.lockedAt,
			lockedByUserId: visitDiaries.lockedByUserId,
			coSignedByUserId: visitDiaries.coSignedByUserId,
			diaryHash: visitDiaries.diaryHash,
			instrumentTrayBarcode: visitDiaries.instrumentTrayBarcode,
			version: visitDiaries.version,
			isSynced: visitDiaries.isSynced,
			updatedAt: visitDiaries.updatedAt,
			createdAt: visitDiaries.createdAt,
		};
		const whereClause = whereExpr
			? and(eq(visitDiaries.organizationId, organizationId), whereExpr)
			: eq(visitDiaries.organizationId, organizationId);
		return orderByMode === "updated_at_id"
			? tx
					.select(diaryColumns)
					.from(visitDiaries)
					.where(whereClause)
					.orderBy(asc(visitDiaries.updatedAt), asc(visitDiaries.id))
					.limit(limitCount)
			: tx
					.select(diaryColumns)
					.from(visitDiaries)
					.where(whereClause)
					.orderBy(asc(visitDiaries.id))
					.limit(limitCount);
	}

	private static selectSafePaymentsProjection(
		tx: TenantDb,
		organizationId: string,
		whereExpr: SQL | undefined,
		limitCount: number,
		orderByMode: "id" | "updated_at_id",
	) {
		const paymentColumns = {
			id: payments.id,
			organizationId: payments.organizationId,
			clinicId: payments.clinicId,
			patientId: payments.patientId,
			visitId: payments.visitId,
			documentId: payments.documentId,
			parentPaymentId: payments.parentPaymentId,
			invoiceId: payments.invoiceId,
			installmentContractId: payments.installmentContractId,
			clientMutationId: payments.clientMutationId,
			amountKopecks: payments.amountKopecks,
			method: payments.method,
			status: payments.status,
			paidAt: payments.paidAt,
			fiscalReceiptNumber: payments.fiscalReceiptNumber,
			fiscalReceiptIssuedAt: payments.fiscalReceiptIssuedAt,
			fiscalReceiptUrl: payments.fiscalReceiptUrl,
			legacyAdvanceAlreadyFiscalized: payments.legacyAdvanceAlreadyFiscalized,
			legacyFiscalDocNumber: payments.legacyFiscalDocNumber,
			legacyFiscalReceiptDate: payments.legacyFiscalReceiptDate,
			legacyAdvanceRemainingKopecks: payments.legacyAdvanceRemainingKopecks,
			note: payments.note,
			createdAt: payments.createdAt,
			updatedAt: payments.updatedAt,
		};
		const whereClause = whereExpr
			? and(eq(payments.organizationId, organizationId), whereExpr)
			: eq(payments.organizationId, organizationId);
		return orderByMode === "updated_at_id"
			? tx
					.select(paymentColumns)
					.from(payments)
					.where(whereClause)
					.orderBy(asc(payments.updatedAt), asc(payments.id))
					.limit(limitCount)
			: tx
					.select(paymentColumns)
					.from(payments)
					.where(whereClause)
					.orderBy(asc(payments.id))
					.limit(limitCount);
	}

	private static selectSafePatientInvoicesProjection(
		tx: TenantDb,
		organizationId: string,
		whereExpr: SQL | undefined,
		limitCount: number,
		orderByMode: "id" | "updated_at_id",
	) {
		const invoiceColumns = {
			id: patientInvoices.id,
			organizationId: patientInvoices.organizationId,
			clinicId: patientInvoices.clinicId,
			patientId: patientInvoices.patientId,
			treatmentPlanId: patientInvoices.treatmentPlanId,
			visitId: patientInvoices.visitId,
			totalPriceKopecks: patientInvoices.totalPriceKopecks,
			status: patientInvoices.status,
			issuedAt: patientInvoices.issuedAt,
			paidAt: patientInvoices.paidAt,
			isSynced: patientInvoices.isSynced,
			isTrainingSandbox: patientInvoices.isTrainingSandbox,
			version: patientInvoices.version,
			updatedAt: patientInvoices.updatedAt,
			createdAt: patientInvoices.createdAt,
		};
		const whereClause = whereExpr
			? and(eq(patientInvoices.organizationId, organizationId), whereExpr)
			: eq(patientInvoices.organizationId, organizationId);
		return orderByMode === "updated_at_id"
			? tx
					.select(invoiceColumns)
					.from(patientInvoices)
					.where(whereClause)
					.orderBy(asc(patientInvoices.updatedAt), asc(patientInvoices.id))
					.limit(limitCount)
			: tx
					.select(invoiceColumns)
					.from(patientInvoices)
					.where(whereClause)
					.orderBy(asc(patientInvoices.id))
					.limit(limitCount);
	}

	private static selectSafeTreatmentPlansProjection(
		tx: TenantDb,
		organizationId: string,
		whereExpr: SQL | undefined,
		limitCount: number,
		orderByMode: "id" | "updated_at_id",
	) {
		const planColumns = {
			id: treatmentPlans.id,
			organizationId: treatmentPlans.organizationId,
			patientId: treatmentPlans.patientId,
			doctorId: treatmentPlans.doctorId,
			title: treatmentPlans.title,
			name: treatmentPlans.name,
			diagnosisIcd10: treatmentPlans.diagnosisIcd10,
			diagnosisTitle: treatmentPlans.diagnosisTitle,
			status: treatmentPlans.status,
			totalPriceKopecks: treatmentPlans.totalPriceKopecks,
			isSynced: treatmentPlans.isSynced,
			version: treatmentPlans.version,
			approvedAt: treatmentPlans.approvedAt,
			planGroupId: treatmentPlans.planGroupId,
			groupName: treatmentPlans.groupName,
			isAlternative: treatmentPlans.isAlternative,
			alternativeTier: treatmentPlans.alternativeTier,
			alternativeStatus: treatmentPlans.alternativeStatus,
			declinedReason: treatmentPlans.declinedReason,
			activePriceFreezeTokenId: treatmentPlans.activePriceFreezeTokenId,
			priceFreezePolicy: treatmentPlans.priceFreezePolicy,
			priceFrozenUntil: treatmentPlans.priceFrozenUntil,
			discountMode: treatmentPlans.discountMode,
			planDiscountPercent: treatmentPlans.planDiscountPercent,
			planDiscountKopecks: treatmentPlans.planDiscountKopecks,
			isInstallment: treatmentPlans.isInstallment,
			installmentMonths: treatmentPlans.installmentMonths,
			downPaymentKopecks: treatmentPlans.downPaymentKopecks,
			monthlyPaymentKopecks: treatmentPlans.monthlyPaymentKopecks,
			curatorId: treatmentPlans.curatorId,
			curatorName: treatmentPlans.curatorName,
			curatorFunnelStage: treatmentPlans.curatorFunnelStage,
			curatorNextContactDate: treatmentPlans.curatorNextContactDate,
			updatedAt: treatmentPlans.updatedAt,
			createdAt: treatmentPlans.createdAt,
		};
		const whereClause = whereExpr
			? and(eq(treatmentPlans.organizationId, organizationId), whereExpr)
			: eq(treatmentPlans.organizationId, organizationId);
		return orderByMode === "updated_at_id"
			? tx
					.select(planColumns)
					.from(treatmentPlans)
					.where(whereClause)
					.orderBy(asc(treatmentPlans.updatedAt), asc(treatmentPlans.id))
					.limit(limitCount)
			: tx
					.select(planColumns)
					.from(treatmentPlans)
					.where(whereClause)
					.orderBy(asc(treatmentPlans.id))
					.limit(limitCount);
	}

	private static selectSafeFamilyGroupsProjection(
		tx: TenantDb,
		organizationId: string,
		whereExpr: SQL | undefined,
		limitCount: number,
		orderByMode: "id" | "ts_id",
		familyGroupsTsExpr?: SQL,
	) {
		const groupColumns = {
			id: familyGroups.id,
			organizationId: familyGroups.organizationId,
			name: familyGroups.name,
			groupName: familyGroups.groupName,
			headPatientId: familyGroups.headPatientId,
			primaryPatientId: familyGroups.primaryPatientId,
			balanceKopecks: familyGroups.balanceKopecks,
			createdAt: familyGroups.createdAt,
			updatedAt: familyGroups.updatedAt,
		};
		const whereClause = whereExpr
			? and(eq(familyGroups.organizationId, organizationId), whereExpr)
			: eq(familyGroups.organizationId, organizationId);
		return orderByMode === "ts_id" && familyGroupsTsExpr
			? tx
					.select(groupColumns)
					.from(familyGroups)
					.where(whereClause)
					.orderBy(asc(familyGroupsTsExpr), asc(familyGroups.id))
					.limit(limitCount)
			: tx
					.select(groupColumns)
					.from(familyGroups)
					.where(whereClause)
					.orderBy(asc(familyGroups.id))
					.limit(limitCount);
	}

	private static selectSafeDmsLettersProjection(
		tx: TenantDb,
		organizationId: string,
		whereExpr: SQL | undefined,
		limitCount: number,
		orderByMode: "id" | "updated_at_id",
	) {
		const dmsColumns = {
			id: dmsGuaranteeLetters.id,
			organizationId: dmsGuaranteeLetters.organizationId,
			contractId: dmsGuaranteeLetters.contractId,
			patientId: dmsGuaranteeLetters.patientId,
			patientFullName: dmsGuaranteeLetters.patientFullName,
			patientBirthDate: dmsGuaranteeLetters.patientBirthDate,
			policyNumber: dmsGuaranteeLetters.policyNumber,
			insurerKey: dmsGuaranteeLetters.insurerKey,
			insurerName: dmsGuaranteeLetters.insurerName,
			letterNumber: dmsGuaranteeLetters.letterNumber,
			issueDate: dmsGuaranteeLetters.issueDate,
			validFrom: dmsGuaranteeLetters.validFrom,
			validUntil: dmsGuaranteeLetters.validUntil,
			maxCoverageKopecks: dmsGuaranteeLetters.maxCoverageKopecks,
			usedAmountKopecks: dmsGuaranteeLetters.usedAmountKopecks,
			franchisePct: dmsGuaranteeLetters.franchisePct,
			franchiseType: dmsGuaranteeLetters.franchiseType,
			franchiseFixedKopecks: dmsGuaranteeLetters.franchiseFixedKopecks,
			programExclusions: dmsGuaranteeLetters.programExclusions,
			approvedServiceCodes: dmsGuaranteeLetters.approvedServiceCodes,
			approvedTeethFdi: dmsGuaranteeLetters.approvedTeethFdi,
			approvedDiagnosisCodes: dmsGuaranteeLetters.approvedDiagnosisCodes,
			status: dmsGuaranteeLetters.status,
			createdAt: dmsGuaranteeLetters.createdAt,
			updatedAt: dmsGuaranteeLetters.updatedAt,
		};
		const whereClause = whereExpr
			? and(eq(dmsGuaranteeLetters.organizationId, organizationId), whereExpr)
			: eq(dmsGuaranteeLetters.organizationId, organizationId);
		return orderByMode === "updated_at_id"
			? tx
					.select(dmsColumns)
					.from(dmsGuaranteeLetters)
					.where(whereClause)
					.orderBy(asc(dmsGuaranteeLetters.updatedAt), asc(dmsGuaranteeLetters.id))
					.limit(limitCount)
			: tx
					.select(dmsColumns)
					.from(dmsGuaranteeLetters)
					.where(whereClause)
					.orderBy(asc(dmsGuaranteeLetters.id))
					.limit(limitCount);
	}

	/**
	 * Pulls changed clinical & financial entities via READ ONLY transaction (`withTenantReadCtx`)
	 * backed by the monotonic `sync_change_log.seq_id` keyset (SYNC-3), covering all 15 entities,
	 * vectors, and deletion tombstones.
	 */
	public static async pullChanges(
		organizationId: string,
		sinceIso?: string,
		options?: SyncPullOptions,
	): Promise<SyncPullResult> {
		const seqCursor = decodeSeqPullCursor(options?.cursor);
		const legacyCursor = decodeSyncPullCursor(options?.cursor, sinceIso);
		const requestedLimit = options?.limit ?? DEFAULT_SYNC_PULL_LIMIT;
		const limit = Math.max(1, Math.min(Math.trunc(requestedLimit), MAX_SYNC_PULL_LIMIT));
		const queryLimit = limit + 1;

		const explicitSinceSeq =
			options?.sinceSeq !== undefined
				? Math.max(0, Math.trunc(options.sinceSeq))
				: seqCursor?.sinceSeq;
		const parsedSince = legacyCursor
			? new Date(legacyCursor.sinceIso)
			: seqCursor?.sinceIso
				? new Date(seqCursor.sinceIso)
				: sinceIso
					? new Date(sinceIso)
					: new Date(0);
		const since = Number.isNaN(parsedSince.getTime()) ? new Date(0) : parsedSince;
		const isExplicitKeysetV1 = Boolean(options?.cursor?.startsWith(CURSOR_V1_PREFIX));
		const useChangeLogMode =
			!isExplicitKeysetV1 &&
			(explicitSinceSeq !== undefined || (sinceIso !== undefined && since.getTime() > 0));

		const runPullInTx = async (tx: TenantDb): Promise<SyncPullResult> => {
			const serverTimeMs = Date.now();
			const serverTime = new Date(serverTimeMs).toISOString();

			const [seqBoundsRow] = await tx
				.select({
					maxSeq: sql<string>`COALESCE(MAX(${syncChangeLog.seqId}), 0)::text`,
					minSeq: sql<string>`COALESCE(MIN(${syncChangeLog.seqId}), 0)::text`,
				})
				.from(syncChangeLog)
				.where(eq(syncChangeLog.organizationId, organizationId));
			const [tombBoundsRow] = await tx
				.select({
					maxSeq: sql<string>`COALESCE(MAX(${syncTombstones.seqId}), 0)::text`,
				})
				.from(syncTombstones)
				.where(eq(syncTombstones.organizationId, organizationId));
			const logMaxSeqId = parseStrictInteger(seqBoundsRow?.maxSeq ?? "0", 10) ?? 0;
			const tombMaxSeqId = parseStrictInteger(tombBoundsRow?.maxSeq ?? "0", 10) ?? 0;
			const latestSeqId = Math.max(logMaxSeqId, tombMaxSeqId);
			const minSeqId = parseStrictInteger(seqBoundsRow?.minSeq ?? "0", 10) ?? 0;
			const requiresFullSnapshot =
				explicitSinceSeq !== undefined &&
				explicitSinceSeq > 0 &&
				(latestSeqId === 0 ||
					explicitSinceSeq > latestSeqId ||
					(minSeqId > 0 && explicitSinceSeq < minSeqId - 1));

			if (useChangeLogMode && requiresFullSnapshot) {
				return {
					serverTime,
					serverTimeMs,
					nextCursor: null,
					nextSeqId: 0,
					latestSeqId,
					latestSeq: latestSeqId,
					requiresFullSnapshot: true,
					hasMore: false,
					limit,
					patients: [],
					visits: [],
					visitDiaries: [],
					payments: [],
					appointments: [],
					toothStates: [],
					vectors: [],
					tombstones: [],
					invoices: [],
					treatmentPlans: [],
					treatmentItems: [],
					clinicalTasks: [],
					serviceCatalogItems: [],
					chairs: [],
					users: [],
					familyGroups: [],
					dmsGuaranteeLetters: [],
				};
			}

			if (useChangeLogMode) {
				const logWhere =
					explicitSinceSeq !== undefined
						? and(
								eq(syncChangeLog.organizationId, organizationId),
								gt(syncChangeLog.seqId, BigInt(explicitSinceSeq)),
							)
						: and(
								eq(syncChangeLog.organizationId, organizationId),
								gte(syncChangeLog.changedAt, since),
							);

				const rawLogRows = await tx
					.select()
					.from(syncChangeLog)
					.where(logWhere)
					.orderBy(asc(syncChangeLog.seqId))
					.limit(queryLimit);

				const hasMore = rawLogRows.length > limit;
				const pageLogs = rawLogRows.slice(0, limit);
				const pageMaxSeq =
					pageLogs.length > 0
						? Number(pageLogs[pageLogs.length - 1]?.seqId ?? explicitSinceSeq ?? 0)
						: (explicitSinceSeq ?? latestSeqId);
				let pageMaxChangedAt: Date | null = null;
				for (const logRow of pageLogs) {
					if (
						logRow.changedAt instanceof Date &&
						!Number.isNaN(logRow.changedAt.getTime()) &&
						(pageMaxChangedAt === null || logRow.changedAt.getTime() > pageMaxChangedAt.getTime())
					) {
						pageMaxChangedAt = logRow.changedAt;
					}
				}

				const latestOpByEntity = new Map<string, { kind: string; id: string; op: "upsert" | "delete" }>();
				for (const entry of pageLogs) {
					latestOpByEntity.set(`${entry.entityKind}:${entry.entityId}`, {
						kind: entry.entityKind,
						id: entry.entityId,
						op: entry.op,
					});
				}

				const idsByKind = new Map<string, Set<string>>();
				const deletedIds: string[] = [];
				for (const item of latestOpByEntity.values()) {
					if (item.op === "delete") {
						deletedIds.push(item.id);
					} else {
						let bucket = idsByKind.get(item.kind);
						if (!bucket) {
							bucket = new Set<string>();
							idsByKind.set(item.kind, bucket);
						}
						bucket.add(item.id);
					}
				}

				const getIds = (kind: string, extraKind?: string): string[] => {
					const combined = new Set<string>(idsByKind.get(kind) ?? []);
					if (extraKind) {
						for (const id of idsByKind.get(extraKind) ?? []) combined.add(id);
					}
					return filterValidUuids(combined);
				};

				const patientIds = getIds("patient", "patient_administrative_profile");
				const visitIds = getIds("visit");
				const diaryIds = getIds("visit_diary");
				const paymentIds = getIds("payment");
				const apptIds = getIds("appointment");
				const toothIds = getIds("odontogram_state", "tooth_state");
				const invoiceIds = getIds("patient_invoice", "invoice");
				const planIds = getIds("treatment_plan");
				const itemIds = getIds("treatment_item");
				const taskIds = getIds("clinical_task");
				const catalogIds = getIds("service_catalog_item");
				const chairIds = getIds("chair");
				const userIds = getIds("user");
				const familyIds = getIds("family_group");
				const dmsIds = getIds("dms_guarantee_letter");

				const changedPatients =
					patientIds.length > 0
						? await this.selectSafePatientsProjection(
								tx,
								organizationId,
								inArray(patients.id, patientIds),
								patientIds.length,
								"id",
							)
						: [];
				const changedVisits =
					visitIds.length > 0
						? await this.selectSafeVisitsProjection(
								tx,
								organizationId,
								inArray(visits.id, visitIds),
								visitIds.length,
								"id",
							)
						: [];
				const changedDiaries =
					diaryIds.length > 0
						? await this.selectSafeVisitDiariesProjection(
								tx,
								organizationId,
								inArray(visitDiaries.id, diaryIds),
								diaryIds.length,
								"id",
							)
						: [];
				const changedPayments =
					paymentIds.length > 0
						? await this.selectSafePaymentsProjection(
								tx,
								organizationId,
								inArray(payments.id, paymentIds),
								paymentIds.length,
								"id",
							)
						: [];
				const changedAppointments =
					apptIds.length > 0
						? await tx
								.select()
								.from(appointments)
								.where(and(eq(appointments.organizationId, organizationId), inArray(appointments.id, apptIds)))
								.orderBy(asc(appointments.id))
						: [];
				const changedToothStates =
					toothIds.length > 0
						? await tx
								.select()
								.from(toothStates)
								.where(and(eq(toothStates.organizationId, organizationId), inArray(toothStates.id, toothIds)))
								.orderBy(asc(toothStates.id))
						: [];
				const changedInvoices =
					invoiceIds.length > 0
						? await this.selectSafePatientInvoicesProjection(
								tx,
								organizationId,
								inArray(patientInvoices.id, invoiceIds),
								invoiceIds.length,
								"id",
							)
						: [];
				const changedPlans =
					planIds.length > 0
						? await this.selectSafeTreatmentPlansProjection(
								tx,
								organizationId,
								inArray(treatmentPlans.id, planIds),
								planIds.length,
								"id",
							)
						: [];
				const changedItems =
					itemIds.length > 0
						? await tx
								.select()
								.from(treatmentItems)
								.where(and(eq(treatmentItems.organizationId, organizationId), inArray(treatmentItems.id, itemIds)))
								.orderBy(asc(treatmentItems.id))
						: [];
				const changedTasks =
					taskIds.length > 0
						? await tx
								.select({
									id: clinicalTasks.id,
									organizationId: clinicalTasks.organizationId,
									patientId: clinicalTasks.patientId,
									treatmentPlanId: clinicalTasks.treatmentPlanId,
									assignedDoctorId: clinicalTasks.assignedDoctorId,
									taskType: clinicalTasks.taskType,
									status: clinicalTasks.status,
									title: clinicalTasks.title,
									description: clinicalTasks.description,
									dueAt: clinicalTasks.dueAt,
									completedAt: clinicalTasks.completedAt,
									createdAt: clinicalTasks.createdAt,
									updatedAt: clinicalTasks.updatedAt,
								})
								.from(clinicalTasks)
								.where(and(eq(clinicalTasks.organizationId, organizationId), inArray(clinicalTasks.id, taskIds)))
								.orderBy(asc(clinicalTasks.createdAt), asc(clinicalTasks.id))
						: [];
				const changedCatalog =
					catalogIds.length > 0
						? await tx
								.select()
								.from(serviceCatalogItems)
								.where(and(eq(serviceCatalogItems.organizationId, organizationId), inArray(serviceCatalogItems.id, catalogIds)))
								.orderBy(asc(serviceCatalogItems.id))
						: [];
				const changedChairs =
					chairIds.length > 0
						? await tx
								.select()
								.from(chairs)
								.where(and(eq(chairs.organizationId, organizationId), inArray(chairs.id, chairIds)))
								.orderBy(asc(chairs.id))
						: [];
				const changedUsers =
					userIds.length > 0
						? await this.selectSafeUsersProjection(tx, organizationId, inArray(users.id, userIds), limit)
						: [];
				const changedFamilyGroups =
					familyIds.length > 0
						? await this.selectSafeFamilyGroupsProjection(
								tx,
								organizationId,
								inArray(familyGroups.id, familyIds),
								familyIds.length,
								"id",
							)
						: [];
				const changedDmsLetters =
					dmsIds.length > 0
						? await this.selectSafeDmsLettersProjection(
								tx,
								organizationId,
								inArray(dmsGuaranteeLetters.id, dmsIds),
								dmsIds.length,
								"id",
							)
						: [];
				const legacyNullSeqCutoff =
					explicitSinceSeq !== undefined
						? await (async (): Promise<Date | null> => {
								if (since.getTime() > 0) {
									return since;
								}
								const [anchorRow] = await tx
									.select({ changedAt: syncChangeLog.changedAt })
									.from(syncChangeLog)
									.where(
										and(
											eq(syncChangeLog.organizationId, organizationId),
											lte(syncChangeLog.seqId, BigInt(explicitSinceSeq)),
										),
									)
									.orderBy(sql`${syncChangeLog.seqId} DESC`)
									.limit(1);
								if (anchorRow) {
									return anchorRow.changedAt;
								}
								if (explicitSinceSeq === 0) {
									return new Date(0);
								}
								const [oldestLogRow] = await tx
									.select({ changedAt: syncChangeLog.changedAt })
									.from(syncChangeLog)
									.where(eq(syncChangeLog.organizationId, organizationId))
									.orderBy(asc(syncChangeLog.seqId))
									.limit(1);
								if (oldestLogRow) {
									return oldestLogRow.changedAt;
								}
								return new Date(serverTimeMs - 180 * 86_400_000);
							})()
						: null;

				const changedEntityIds = Array.from(
					new Set(
						Array.from(latestOpByEntity.values())
							.filter((item) => item.op === "upsert")
							.map((item) => item.id),
					),
				);

				const vectorsWhere =
					explicitSinceSeq !== undefined
						? changedEntityIds.length > 0 && legacyNullSeqCutoff !== null
							? and(
									eq(syncEntityVectors.organizationId, organizationId),
									or(
										inArray(syncEntityVectors.entityId, changedEntityIds),
										hasMore && pageMaxChangedAt !== null
											? and(
													gt(syncEntityVectors.updatedAt, legacyNullSeqCutoff),
													lte(syncEntityVectors.updatedAt, pageMaxChangedAt),
												)
											: gt(syncEntityVectors.updatedAt, legacyNullSeqCutoff),
									),
								)
							: changedEntityIds.length > 0
								? and(
										eq(syncEntityVectors.organizationId, organizationId),
										inArray(syncEntityVectors.entityId, changedEntityIds),
									)
								: explicitSinceSeq === 0 && legacyNullSeqCutoff !== null
									? hasMore && pageMaxChangedAt !== null
										? and(
												eq(syncEntityVectors.organizationId, organizationId),
												gte(syncEntityVectors.updatedAt, legacyNullSeqCutoff),
												lte(syncEntityVectors.updatedAt, pageMaxChangedAt),
											)
										: and(
												eq(syncEntityVectors.organizationId, organizationId),
												gte(syncEntityVectors.updatedAt, legacyNullSeqCutoff),
											)
									: legacyNullSeqCutoff !== null
										? hasMore && pageMaxChangedAt !== null
											? and(
													eq(syncEntityVectors.organizationId, organizationId),
													gt(syncEntityVectors.updatedAt, legacyNullSeqCutoff),
													lte(syncEntityVectors.updatedAt, pageMaxChangedAt),
												)
											: and(
													eq(syncEntityVectors.organizationId, organizationId),
													gt(syncEntityVectors.updatedAt, legacyNullSeqCutoff),
												)
										: and(
												eq(syncEntityVectors.organizationId, organizationId),
												gte(syncEntityVectors.updatedAt, since),
											)
						: and(
								eq(syncEntityVectors.organizationId, organizationId),
								gte(syncEntityVectors.updatedAt, since),
							);

				const changedVectors = await (async () => {
					if (
						explicitSinceSeq !== undefined &&
						changedEntityIds.length > 0 &&
						legacyNullSeqCutoff !== null
					) {
						const directVectors = await tx
							.select()
							.from(syncEntityVectors)
							.where(
								and(
									eq(syncEntityVectors.organizationId, organizationId),
									inArray(syncEntityVectors.entityId, changedEntityIds),
								),
							)
							.orderBy(asc(syncEntityVectors.updatedAt), asc(syncEntityVectors.id))
							.limit(MAX_AUX_SYNC_WINDOW_ROWS);
						const windowVectors = await tx
							.select()
							.from(syncEntityVectors)
							.where(
								hasMore && pageMaxChangedAt !== null
									? and(
											eq(syncEntityVectors.organizationId, organizationId),
											gt(syncEntityVectors.updatedAt, legacyNullSeqCutoff),
											lte(syncEntityVectors.updatedAt, pageMaxChangedAt),
										)
									: and(
											eq(syncEntityVectors.organizationId, organizationId),
											gt(syncEntityVectors.updatedAt, legacyNullSeqCutoff),
										),
							)
							.orderBy(asc(syncEntityVectors.updatedAt), asc(syncEntityVectors.id))
							.limit(MAX_AUX_SYNC_WINDOW_ROWS);
						const byId = new Map<string, (typeof directVectors)[number]>();
						for (const row of directVectors) byId.set(row.id, row);
						for (const row of windowVectors) byId.set(row.id, row);
						const merged = Array.from(byId.values());
						merged.sort((a, b) => {
							const diff = a.updatedAt.getTime() - b.updatedAt.getTime();
							return diff !== 0 ? diff : a.id.localeCompare(b.id);
						});
						return merged;
					}
					return await tx
						.select()
						.from(syncEntityVectors)
						.where(vectorsWhere)
						.orderBy(asc(syncEntityVectors.updatedAt), asc(syncEntityVectors.id))
						.limit(Math.max(limit, MAX_AUX_SYNC_WINDOW_ROWS));
				})();

				// Prefer non-null monotonic seq_id rows first (idx_sync_tombstones_org_seq); fall back to
				// bounded deleted_at cutoff for legacy seq_id IS NULL tombstones (sync_tombstones_org_deleted_id_idx).
				// Never silently drop tombstones inside (explicitSinceSeq, pageMaxSeq]: if more than `limit`
				// seq-backed tombstones exist in the window, keep all ties on boundarySeqId and clamp
				// effectivePageMaxSeq down to boundarySeqId with effectiveHasMore=true so the client pages
				// cleanly through every single deletion with zero resurrection and guaranteed termination.
				let effectivePageMaxSeq = pageMaxSeq;
				let effectiveHasMore = hasMore;

				const changedTombstones =
					explicitSinceSeq !== undefined
						? await (async () => {
								const tombSeqWindow = hasMore
									? and(
											gt(syncTombstones.seqId, BigInt(explicitSinceSeq)),
											lte(syncTombstones.seqId, BigInt(pageMaxSeq)),
										)
									: gt(syncTombstones.seqId, BigInt(explicitSinceSeq));
								const seqTombstonesRaw = await tx
									.select()
									.from(syncTombstones)
									.where(
										and(
											eq(syncTombstones.organizationId, organizationId),
											tombSeqWindow,
										),
									)
									.orderBy(asc(syncTombstones.seqId), asc(syncTombstones.id))
									.limit(queryLimit);

								let seqTombstones = seqTombstonesRaw;
								let directTombstonesTruncated = false;

								if (seqTombstonesRaw.length > limit) {
									const slice = seqTombstonesRaw.slice(0, limit);
									const boundarySeqBigInt = slice[slice.length - 1]?.seqId ?? null;
									const overflowRow = seqTombstonesRaw[limit];
									const hasTiedBoundaryRow =
										boundarySeqBigInt !== null &&
										overflowRow?.seqId === boundarySeqBigInt;

									if (hasTiedBoundaryRow) {
										const tiedRows = await tx
											.select()
											.from(syncTombstones)
											.where(
												and(
													eq(syncTombstones.organizationId, organizationId),
													eq(syncTombstones.seqId, boundarySeqBigInt),
												),
											)
											.orderBy(asc(syncTombstones.id))
											.limit(MAX_AUX_SYNC_WINDOW_ROWS);
										const seenSeqIds = new Set(slice.map((row) => row.id));
										seqTombstones = [...slice];
										for (const tied of tiedRows) {
											if (!seenSeqIds.has(tied.id)) {
												seenSeqIds.add(tied.id);
												seqTombstones.push(tied);
											}
										}
										const [nextAfterTie] = await tx
											.select({ id: syncTombstones.id })
											.from(syncTombstones)
											.where(
												hasMore
													? and(
															eq(syncTombstones.organizationId, organizationId),
															gt(syncTombstones.seqId, boundarySeqBigInt),
															lte(syncTombstones.seqId, BigInt(pageMaxSeq)),
														)
													: and(
															eq(syncTombstones.organizationId, organizationId),
															gt(syncTombstones.seqId, boundarySeqBigInt),
														),
											)
											.limit(1);
										directTombstonesTruncated = Boolean(nextAfterTie);
									} else {
										seqTombstones = slice;
										directTombstonesTruncated = true;
									}

									const boundarySeqNum =
										boundarySeqBigInt !== null ? Number(boundarySeqBigInt) : null;
									if (boundarySeqNum !== null && boundarySeqNum > explicitSinceSeq) {
										if (pageLogs.length > 0 && boundarySeqNum < pageMaxSeq) {
											effectivePageMaxSeq = boundarySeqNum;
											effectiveHasMore = true;
										} else if (!hasMore && boundarySeqNum > pageMaxSeq) {
											effectivePageMaxSeq = boundarySeqNum;
											effectiveHasMore = directTombstonesTruncated;
										} else {
											effectivePageMaxSeq = Math.max(pageMaxSeq, boundarySeqNum);
											effectiveHasMore = hasMore || directTombstonesTruncated;
										}
									}
								}

								const deletedIdTombstones =
									deletedIds.length > 0
										? await tx
												.select()
												.from(syncTombstones)
												.where(
													and(
														eq(syncTombstones.organizationId, organizationId),
														inArray(syncTombstones.entityId, deletedIds),
													),
												)
												.orderBy(asc(syncTombstones.seqId), asc(syncTombstones.id))
												.limit(MAX_AUX_SYNC_WINDOW_ROWS)
										: [];

								const legacyNullTombstones =
									!directTombstonesTruncated && legacyNullSeqCutoff !== null
										? await tx
												.select()
												.from(syncTombstones)
												.where(
													hasMore && pageMaxChangedAt !== null
														? and(
																eq(syncTombstones.organizationId, organizationId),
																isNull(syncTombstones.seqId),
																gte(syncTombstones.deletedAt, legacyNullSeqCutoff),
																lte(syncTombstones.deletedAt, pageMaxChangedAt),
															)
														: and(
																eq(syncTombstones.organizationId, organizationId),
																isNull(syncTombstones.seqId),
																gte(syncTombstones.deletedAt, legacyNullSeqCutoff),
															),
												)
												.orderBy(asc(syncTombstones.deletedAt), asc(syncTombstones.id))
												.limit(MAX_AUX_SYNC_WINDOW_ROWS)
										: [];

								const seenIds = new Set<string>();
								const merged: (typeof seqTombstones)[number][] = [];
								for (const row of seqTombstones) {
									if (!seenIds.has(row.id)) {
										seenIds.add(row.id);
										merged.push(row);
									}
								}
								for (const row of deletedIdTombstones) {
									if (!seenIds.has(row.id)) {
										seenIds.add(row.id);
										merged.push(row);
									}
								}
								for (const row of legacyNullTombstones) {
									if (!seenIds.has(row.id)) {
										seenIds.add(row.id);
										merged.push(row);
									}
								}
								merged.sort((a, b) => {
									if (a.seqId !== null && b.seqId !== null) {
										if (a.seqId < b.seqId) return -1;
										if (a.seqId > b.seqId) return 1;
										return a.id.localeCompare(b.id);
									}
									if (a.seqId !== null) return -1;
									if (b.seqId !== null) return 1;
									const diff = a.deletedAt.getTime() - b.deletedAt.getTime();
									if (diff !== 0) return diff;
									return a.id.localeCompare(b.id);
								});
								return merged;
							})()
						: deletedIds.length > 0
							? await tx
									.select()
									.from(syncTombstones)
									.where(
										and(
											eq(syncTombstones.organizationId, organizationId),
											inArray(syncTombstones.entityId, deletedIds),
										),
									)
									.orderBy(asc(syncTombstones.deletedAt), asc(syncTombstones.id))
									.limit(MAX_AUX_SYNC_WINDOW_ROWS)
							: await tx
									.select()
									.from(syncTombstones)
									.where(
										since.getTime() > 0
											? and(eq(syncTombstones.organizationId, organizationId), gte(syncTombstones.deletedAt, since))
											: eq(syncTombstones.organizationId, organizationId),
									)
									.orderBy(asc(syncTombstones.deletedAt), asc(syncTombstones.id))
									.limit(Math.max(limit, MAX_AUX_SYNC_WINDOW_ROWS));

				const serializedTombstones = changedTombstones.map((tomb) => ({
					...tomb,
					seqId: tomb.seqId !== null && tomb.seqId !== undefined ? Number(tomb.seqId) : null,
				}));

				return {
					serverTime,
					serverTimeMs,
					nextCursor: effectiveHasMore
						? encodeSeqPullCursor({ sinceSeq: effectivePageMaxSeq, sinceIso: since.toISOString() })
						: null,
					nextSeqId: effectivePageMaxSeq,
					latestSeqId,
					latestSeq: latestSeqId,
					hasMore: effectiveHasMore,
					limit,
					patients: changedPatients,
					visits: changedVisits,
					visitDiaries: changedDiaries,
					payments: changedPayments,
					appointments: changedAppointments,
					toothStates: changedToothStates,
					vectors: changedVectors,
					tombstones: serializedTombstones,
					invoices: changedInvoices,
					treatmentPlans: changedPlans,
					treatmentItems: changedItems,
					clinicalTasks: changedTasks,
					serviceCatalogItems: changedCatalog,
					chairs: changedChairs,
					users: changedUsers,
					familyGroups: changedFamilyGroups,
					dmsGuaranteeLetters: changedDmsLetters,
				};
			}

			// Initial full snapshot or explicit legacy keyset:v1 pagination
			const isInitialSync = since.getTime() === 0 && !isExplicitKeysetV1;
			const vectorsKeyset = buildTupleKeysetWhere(
				syncEntityVectors.updatedAt,
				syncEntityVectors.id,
				legacyCursor?.vectors,
				since,
				isInitialSync,
			);
			const patientsKeyset = buildTupleKeysetWhere(patients.updatedAt, patients.id, legacyCursor?.patients, since, isInitialSync);
			const visitsKeyset = buildTupleKeysetWhere(visits.updatedAt, visits.id, legacyCursor?.visits, since, isInitialSync);
			const diariesKeyset = buildTupleKeysetWhere(visitDiaries.updatedAt, visitDiaries.id, legacyCursor?.visitDiaries, since, isInitialSync);
			const paymentsKeyset = buildTupleKeysetWhere(payments.updatedAt, payments.id, legacyCursor?.payments, since, isInitialSync);
			const apptKeyset = buildTupleKeysetWhere(appointments.updatedAt, appointments.id, legacyCursor?.appointments, since, isInitialSync);
			const toothKeyset = buildTupleKeysetWhere(toothStates.updatedAt, toothStates.id, legacyCursor?.toothStates, since, isInitialSync);
			const invoiceKeyset = buildTupleKeysetWhere(patientInvoices.updatedAt, patientInvoices.id, legacyCursor?.invoices, since, isInitialSync);
			const tombstonesKeyset = buildTupleKeysetWhere(syncTombstones.deletedAt, syncTombstones.id, legacyCursor?.tombstones, since, isInitialSync);
			const plansKeyset = buildTupleKeysetWhere(treatmentPlans.updatedAt, treatmentPlans.id, legacyCursor?.treatmentPlans, since, isInitialSync);
			const itemsKeyset = buildIdKeysetWhere(treatmentItems.id, legacyCursor?.treatmentItems);
			const tasksKeyset = buildTupleKeysetWhere(clinicalTasks.createdAt, clinicalTasks.id, legacyCursor?.clinicalTasks, since, isInitialSync);
			const catalogKeyset = buildIdKeysetWhere(serviceCatalogItems.id, legacyCursor?.serviceCatalogItems);
			const chairsKeyset = buildIdKeysetWhere(chairs.id, legacyCursor?.chairs);
			const usersKeyset = buildTupleKeysetWhere(users.createdAt, users.id, legacyCursor?.users, since, isInitialSync);
			const familyGroupsTsExpr = sql<Date>`COALESCE(${familyGroups.updatedAt}, ${familyGroups.createdAt})`;
			const familyGroupsKeyset = buildTupleKeysetWhere(familyGroupsTsExpr, familyGroups.id, legacyCursor?.familyGroups, since, isInitialSync);
			const dmsLettersKeyset = buildTupleKeysetWhere(dmsGuaranteeLetters.updatedAt, dmsGuaranteeLetters.id, legacyCursor?.dmsGuaranteeLetters, since, isInitialSync);

			const rawVectors = await tx.select().from(syncEntityVectors).where(vectorsKeyset ? and(eq(syncEntityVectors.organizationId, organizationId), vectorsKeyset) : eq(syncEntityVectors.organizationId, organizationId)).orderBy(asc(syncEntityVectors.updatedAt), asc(syncEntityVectors.id)).limit(queryLimit);
			const rawPatients = await this.selectSafePatientsProjection(
				tx,
				organizationId,
				patientsKeyset,
				queryLimit,
				"updated_at_id",
			);
			const rawVisits = await this.selectSafeVisitsProjection(
				tx,
				organizationId,
				visitsKeyset,
				queryLimit,
				"updated_at_id",
			);
			const rawDiaries = await this.selectSafeVisitDiariesProjection(
				tx,
				organizationId,
				diariesKeyset,
				queryLimit,
				"updated_at_id",
			);
			const rawPayments = await this.selectSafePaymentsProjection(
				tx,
				organizationId,
				paymentsKeyset,
				queryLimit,
				"updated_at_id",
			);
			const rawAppointments = await tx.select().from(appointments).where(apptKeyset ? and(eq(appointments.organizationId, organizationId), apptKeyset) : eq(appointments.organizationId, organizationId)).orderBy(asc(appointments.updatedAt), asc(appointments.id)).limit(queryLimit);
			const rawToothStates = await tx.select().from(toothStates).where(toothKeyset ? and(eq(toothStates.organizationId, organizationId), toothKeyset) : eq(toothStates.organizationId, organizationId)).orderBy(asc(toothStates.updatedAt), asc(toothStates.id)).limit(queryLimit);
			const rawInvoices = await this.selectSafePatientInvoicesProjection(
				tx,
				organizationId,
				invoiceKeyset,
				queryLimit,
				"updated_at_id",
			);
			const rawTombstones = await tx.select().from(syncTombstones).where(tombstonesKeyset ? and(eq(syncTombstones.organizationId, organizationId), tombstonesKeyset) : eq(syncTombstones.organizationId, organizationId)).orderBy(asc(syncTombstones.deletedAt), asc(syncTombstones.id)).limit(queryLimit);
			const rawPlans = await this.selectSafeTreatmentPlansProjection(
				tx,
				organizationId,
				plansKeyset,
				queryLimit,
				"updated_at_id",
			);
			const rawItems = await tx.select().from(treatmentItems).where(itemsKeyset ? and(eq(treatmentItems.organizationId, organizationId), itemsKeyset) : eq(treatmentItems.organizationId, organizationId)).orderBy(asc(treatmentItems.id)).limit(queryLimit);
			const rawTasks = await tx
				.select({
					id: clinicalTasks.id,
					organizationId: clinicalTasks.organizationId,
					patientId: clinicalTasks.patientId,
					treatmentPlanId: clinicalTasks.treatmentPlanId,
					assignedDoctorId: clinicalTasks.assignedDoctorId,
					taskType: clinicalTasks.taskType,
					status: clinicalTasks.status,
					title: clinicalTasks.title,
					description: clinicalTasks.description,
					dueAt: clinicalTasks.dueAt,
					completedAt: clinicalTasks.completedAt,
					createdAt: clinicalTasks.createdAt,
					updatedAt: clinicalTasks.updatedAt,
				})
				.from(clinicalTasks)
				.where(tasksKeyset ? and(eq(clinicalTasks.organizationId, organizationId), tasksKeyset) : eq(clinicalTasks.organizationId, organizationId))
				.orderBy(asc(clinicalTasks.createdAt), asc(clinicalTasks.id))
				.limit(queryLimit);
			const rawCatalog = await tx.select().from(serviceCatalogItems).where(catalogKeyset ? and(eq(serviceCatalogItems.organizationId, organizationId), catalogKeyset) : eq(serviceCatalogItems.organizationId, organizationId)).orderBy(asc(serviceCatalogItems.id)).limit(queryLimit);
			const rawChairs = await tx.select().from(chairs).where(chairsKeyset ? and(eq(chairs.organizationId, organizationId), chairsKeyset) : eq(chairs.organizationId, organizationId)).orderBy(asc(chairs.id)).limit(queryLimit);
			const rawUsers = await this.selectSafeUsersProjection(tx, organizationId, usersKeyset, queryLimit);
			const rawFamilyGroups = await this.selectSafeFamilyGroupsProjection(
				tx,
				organizationId,
				familyGroupsKeyset,
				queryLimit,
				"ts_id",
				familyGroupsTsExpr,
			);
			const rawDmsLetters = await this.selectSafeDmsLettersProjection(
				tx,
				organizationId,
				dmsLettersKeyset,
				queryLimit,
				"updated_at_id",
			);

			const changedPatients = rawPatients.slice(0, limit);
			const changedVisits = rawVisits.slice(0, limit);
			const changedDiaries = rawDiaries.slice(0, limit);
			const changedPayments = rawPayments.slice(0, limit);
			const changedAppointments = rawAppointments.slice(0, limit);
			const changedToothStates = rawToothStates.slice(0, limit);
			const changedInvoices = rawInvoices.slice(0, limit);
			const changedTombstones = rawTombstones.slice(0, limit);
			const changedVectors = rawVectors.slice(0, limit);
			const changedPlans = rawPlans.slice(0, limit);
			const changedItems = rawItems.slice(0, limit);
			const changedTasks = rawTasks.slice(0, limit);
			const changedCatalog = rawCatalog.slice(0, limit);
			const changedChairs = rawChairs.slice(0, limit);
			const changedUsers = rawUsers.slice(0, limit);
			const changedFamilyGroups = rawFamilyGroups.slice(0, limit);
			const changedDmsLetters = rawDmsLetters.slice(0, limit);

			const hasMore =
				rawVectors.length > limit ||
				rawPatients.length > limit ||
				rawVisits.length > limit ||
				rawDiaries.length > limit ||
				rawPayments.length > limit ||
				rawAppointments.length > limit ||
				rawToothStates.length > limit ||
				rawInvoices.length > limit ||
				rawTombstones.length > limit ||
				rawPlans.length > limit ||
				rawItems.length > limit ||
				rawTasks.length > limit ||
				rawCatalog.length > limit ||
				rawChairs.length > limit ||
				rawUsers.length > limit ||
				rawFamilyGroups.length > limit ||
				rawDmsLetters.length > limit;

			const nextCursor = hasMore
				? encodeSyncPullCursor({
						sinceIso: since.toISOString(),
						vectors: extractLastPoint(changedVectors, "updatedAt", legacyCursor?.vectors),
						patients: extractLastPoint(changedPatients, "updatedAt", legacyCursor?.patients),
						visits: extractLastPoint(changedVisits, "updatedAt", legacyCursor?.visits),
						visitDiaries: extractLastPoint(changedDiaries, "updatedAt", legacyCursor?.visitDiaries),
						payments: extractLastPoint(changedPayments, "updatedAt", legacyCursor?.payments),
						appointments: extractLastPoint(changedAppointments, "updatedAt", legacyCursor?.appointments),
						toothStates: extractLastPoint(changedToothStates, "updatedAt", legacyCursor?.toothStates),
						invoices: extractLastPoint(changedInvoices, "updatedAt", legacyCursor?.invoices),
						tombstones: extractLastPoint(changedTombstones, "deletedAt", legacyCursor?.tombstones),
						treatmentPlans: extractLastPoint(changedPlans, "updatedAt", legacyCursor?.treatmentPlans),
						treatmentItems: extractLastIdPoint(changedItems, legacyCursor?.treatmentItems),
						clinicalTasks: extractLastPoint(changedTasks, "createdAt", legacyCursor?.clinicalTasks),
						serviceCatalogItems: extractLastIdPoint(changedCatalog, legacyCursor?.serviceCatalogItems),
						chairs: extractLastIdPoint(changedChairs, legacyCursor?.chairs),
						users: extractLastPoint(changedUsers, "createdAt", legacyCursor?.users),
						familyGroups: extractLastPoint(changedFamilyGroups, "updatedAt", legacyCursor?.familyGroups, "createdAt"),
						dmsGuaranteeLetters: extractLastPoint(changedDmsLetters, "updatedAt", legacyCursor?.dmsGuaranteeLetters),
					})
				: null;

			const serializedTombstones = changedTombstones.map((tomb) => ({
				...tomb,
				seqId: tomb.seqId !== null && tomb.seqId !== undefined ? Number(tomb.seqId) : null,
			}));

			return {
				serverTime,
				serverTimeMs,
				nextCursor,
				nextSeqId: latestSeqId,
				latestSeqId,
				latestSeq: latestSeqId,
				hasMore,
				limit,
				patients: changedPatients,
				visits: changedVisits,
				visitDiaries: changedDiaries,
				payments: changedPayments,
				appointments: changedAppointments,
				toothStates: changedToothStates,
				vectors: changedVectors,
				tombstones: serializedTombstones,
				invoices: changedInvoices,
				treatmentPlans: changedPlans,
				treatmentItems: changedItems,
				clinicalTasks: changedTasks,
				serviceCatalogItems: changedCatalog,
				chairs: changedChairs,
				users: changedUsers,
				familyGroups: changedFamilyGroups,
				dmsGuaranteeLetters: changedDmsLetters,
			};
		};

		if (options?.tx) {
			return await runPullInTx(options.tx);
		}
		return await withTenantReadCtx(organizationId, runPullInTx);
	}
}
