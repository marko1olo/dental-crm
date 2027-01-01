/**
 * Production PostgreSQL 18 Store for `OfflineMergeReconcilerService` (W21 / MINE-39).
 *
 * Strictly executes all reads and writes through the caller-provided tenant-scoped
 * transaction (`tx: TenantDb`) — zero global `db` imports, 100% compatible with
 * `FORCE ROW LEVEL SECURITY` and `DENTE_STRICT_TENANT_DB_TRAP=1`.
 */

import {
	computePayloadHash,
	generateUuidV7,
	isValidFdiToothNumber,
	isValidUuid,
	parseStrictFiniteNumber,
	type MergedPatientClinicalSafety,
	type MergedVisitDiary,
	type MutableToothChartSnapshot,
	type PatientClinicalSafetySnapshot,
	type ToothChartSnapshot,
	type TreatmentPlanMergeItem,
	type VisitDiarySnapshot,
} from "@dental/shared";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import type { TenantDb } from "../../db/rls.js";
import {
	clinicalTasks,
	patientDrugAllergies,
	patientInvoices,
	patients,
	payments,
	syncIdempotencyRecords,
	syncTombstones,
	toothStateHistory,
	toothStates,
	treatmentItems,
	treatmentPlans,
	visitDiaries,
	visitDiaryRevisions,
	visits,
} from "../../db/schema.js";
import { processCashboxPayment } from "../../routes/cashbox/cashboxPaymentProcessor.js";
import type {
	FinancialAppendCheckResult,
	OfflineReconcileEntityKind,
	OfflineReconcilerStorePort,
} from "./offlineMergeReconcilerService.js";
import { SyncQueueManager } from "./syncGateway/syncQueueManager.js";

function isUuid(value: unknown): value is string {
	return typeof value === "string" && value.trim() === value && isValidUuid(value);
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
	const raw = record[key];
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

function readKopecksSafeNumber(
	record: Record<string, unknown>,
	keys: readonly string[],
): { readonly ok: true; readonly value: number } | { readonly ok: false; readonly reasonCode: string } {
	for (const key of keys) {
		if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
		const raw = record[key];
		if (raw === undefined || raw === null) continue;
		if (typeof raw === "bigint") {
			try {
				const num = requireSafeKopecksNumber(raw, key);
				if (num < 0) return { ok: false, reasonCode: "INVALID_AMOUNT_KOPECKS" };
				return { ok: true, value: num };
			} catch {
				return { ok: false, reasonCode: "KOPECKS_OUT_OF_SAFE_RANGE" };
			}
		}
		if (typeof raw === "number") {
			try {
				const num = requireSafeKopecksNumber(raw, key);
				if (num < 0) return { ok: false, reasonCode: "INVALID_AMOUNT_KOPECKS" };
				return { ok: true, value: num };
			} catch {
				return { ok: false, reasonCode: "INVALID_AMOUNT_KOPECKS" };
			}
		}
		if (typeof raw === "string") {
			const trimmed = raw.trim();
			if (!/^\d+$/.test(trimmed)) {
				return { ok: false, reasonCode: "INVALID_AMOUNT_KOPECKS" };
			}
			try {
				const num = requireSafeKopecksNumber(BigInt(trimmed), key);
				return { ok: true, value: num };
			} catch {
				return { ok: false, reasonCode: "KOPECKS_OUT_OF_SAFE_RANGE" };
			}
		}
		return { ok: false, reasonCode: "INVALID_AMOUNT_KOPECKS" };
	}
	return { ok: false, reasonCode: "MISSING_AMOUNT_KOPECKS" };
}

type PaymentMethodDb =
	| "cash"
	| "card"
	| "bank_transfer"
	| "online"
	| "insurance"
	| "family_wallet"
	| "split"
	| "certificate"
	| "other";

function normalizePaymentMethodStrict(raw: unknown): PaymentMethodDb | null {
	if (typeof raw !== "string") return null;
	const lower = raw.trim().toLowerCase();
	switch (lower) {
		case "sbp":
			return "online";
		case "deposit":
			return "family_wallet";
		case "cash":
		case "card":
		case "bank_transfer":
		case "online":
		case "insurance":
		case "family_wallet":
		case "split":
		case "certificate":
		case "other":
			return lower;
		default:
			return null;
	}
}

const ALLOWED_OFFLINE_INVOICE_STATUS_SCHEMA = z.enum(["draft", "issued", "unpaid"]);

type OfflineCashboxMethod =
	| "cash"
	| "card"
	| "sbp"
	| "family_wallet"
	| "deposit"
	| "loyalty"
	| "split"
	| "warranty"
	| "online"
	| "insurance"
	| "certificate";

function normalizeOfflineCashboxMethod(raw: unknown): OfflineCashboxMethod | null {
	if (typeof raw !== "string") return null;
	const lower = raw.trim().toLowerCase();
	switch (lower) {
		case "bank_transfer":
			return "online";
		case "cash":
		case "card":
		case "sbp":
		case "family_wallet":
		case "deposit":
		case "loyalty":
		case "split":
		case "warranty":
		case "online":
		case "insurance":
		case "certificate":
			return lower;
		default:
			return null;
	}
}

const PROTECTED_INVOICE_STATUSES = [
	"paid",
	"partially_paid",
	"refunded",
	"voided",
	"cancelled",
] as const;

const PROTECTED_INVOICE_STATUS_SET = new Set<string>(PROTECTED_INVOICE_STATUSES);

function extractSurfacesFromFacets(facets: Record<string, string | null>): string[] {
	const surfaces: string[] = [];
	for (const [facetKey, val] of Object.entries(facets)) {
		if (!val || val === "intact" || val === "healthy") continue;
		if (facetKey.startsWith("surface_")) {
			const surfaceCode = facetKey.slice("surface_".length).toUpperCase();
			if (surfaceCode) surfaces.push(surfaceCode);
		}
	}
	return Array.from(new Set(surfaces));
}

function pickPrimaryToothState(facets: Record<string, string | null>): string {
	const explicit = facets.crown ?? facets.root ?? facets.perio ?? facets.status;
	if (explicit && explicit.trim().length > 0) {
		return explicit.trim();
	}
	for (const val of Object.values(facets)) {
		if (val && val !== "intact" && val !== "healthy") {
			return val;
		}
	}
	return "healthy";
}

export class PgOfflineReconcilerStore implements OfflineReconcilerStorePort {
	private readonly tx: TenantDb;
	private readonly actorUserId?: string | undefined;

	constructor(tx: TenantDb, actorUserId?: string) {
		this.tx = tx;
		this.actorUserId = actorUserId && isUuid(actorUserId) ? actorUserId : undefined;
	}

	public async createEntity(params: {
		readonly organizationId: string;
		readonly entityKind: OfflineReconcileEntityKind;
		readonly suggestedEntityId: string;
		readonly payload: Record<string, unknown>;
	}): Promise<
		| { readonly ok: true; readonly entityId: string }
		| { readonly ok: false; readonly reasonCode: string }
	> {
		const { organizationId, entityKind, payload } = params;
		const entityId = isUuid(params.suggestedEntityId)
			? params.suggestedEntityId
			: generateUuidV7();

		if (entityKind === "patient") {
			const fullName = readString(payload, "fullName");
			if (!fullName) {
				return { ok: false, reasonCode: "PATIENT_NAME_REQUIRED" };
			}
			const [row] = await this.tx
				.insert(patients)
				.values({
					id: entityId,
					organizationId,
					fullName,
					phone: readString(payload, "phone") ?? null,
					email: readString(payload, "email") ?? null,
					birthDate: readString(payload, "birthDate") ?? null,
					notes: readString(payload, "notes") ?? null,
					status: "active",
					isSynced: true,
					version: 1,
				})
				.onConflictDoNothing({ target: [patients.id] })
				.returning({ id: patients.id });

			if (!row) {
				const [owned] = await this.tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.organizationId, organizationId), eq(patients.id, entityId)))
					.limit(1);
				if (!owned) {
					return { ok: false, reasonCode: "TENANT_ENTITY_ID_COLLISION" };
				}
				return { ok: true, entityId: owned.id };
			}
			const resolvedId = row.id;
			await SyncQueueManager.recordSyncChangeLog({
				tx: this.tx,
				organizationId,
				entityKind: "patient",
				entityId: resolvedId,
				op: "upsert",
			});
			return { ok: true, entityId: resolvedId };
		}

		if (entityKind === "visit") {
			const patientId = readString(payload, "patientId");
			if (!isUuid(patientId)) {
				return { ok: false, reasonCode: "INVALID_OR_MISSING_PATIENT_ID" };
			}
			const appointmentId = readString(payload, "appointmentId");
			const [row] = await this.tx
				.insert(visits)
				.values({
					id: entityId,
					organizationId,
					patientId,
					appointmentId: isUuid(appointmentId) ? appointmentId : null,
					status: "draft",
					complaint: readString(payload, "complaints") ?? readString(payload, "complaint") ?? null,
					anamnesis: readString(payload, "anamnesis") ?? null,
					objectiveStatus: readString(payload, "statusLocalis") ?? readString(payload, "objective") ?? null,
					diagnosis: readString(payload, "diagnosisIcd10") ?? readString(payload, "diagnosis") ?? null,
					doctorSummary: readString(payload, "treatmentNotes") ?? null,
					revision: 1,
				})
				.onConflictDoNothing({ target: [visits.id] })
				.returning({ id: visits.id });

			if (!row) {
				const [owned] = await this.tx
					.select({ id: visits.id })
					.from(visits)
					.where(and(eq(visits.organizationId, organizationId), eq(visits.id, entityId)))
					.limit(1);
				if (!owned) {
					return { ok: false, reasonCode: "TENANT_ENTITY_ID_COLLISION" };
				}
				return { ok: true, entityId: owned.id };
			}
			const resolvedId = row.id;
			await SyncQueueManager.recordSyncChangeLog({
				tx: this.tx,
				organizationId,
				entityKind: "visit",
				entityId: resolvedId,
				op: "upsert",
			});
			return { ok: true, entityId: resolvedId };
		}

		if (entityKind === "visit_diary") {
			const visitId = readString(payload, "visitId");
			const patientId = readString(payload, "patientId");
			if (!isUuid(visitId)) {
				return { ok: false, reasonCode: "INVALID_OR_MISSING_VISIT_ID" };
			}
			const [row] = await this.tx
				.insert(visitDiaries)
				.values({
					id: entityId,
					organizationId,
					visitId,
					patientId: isUuid(patientId) ? patientId : null,
					authorId: this.actorUserId ?? null,
					complaint: readString(payload, "complaints") ?? readString(payload, "complaint") ?? null,
					anamnesis: readString(payload, "anamnesis") ?? null,
					statusLocalis: readString(payload, "statusLocalis") ?? null,
					diagnosisIcd10: readString(payload, "diagnosisIcd10") ?? null,
					treatmentDescription: readString(payload, "treatmentNotes") ?? readString(payload, "treatmentDescription") ?? null,
					content: readString(payload, "recommendations") ?? readString(payload, "content") ?? "",
					isSynced: true,
					version: 1,
				})
				.onConflictDoNothing({ target: [visitDiaries.id] })
				.returning({ id: visitDiaries.id });

			if (!row) {
				const [owned] = await this.tx
					.select({ id: visitDiaries.id })
					.from(visitDiaries)
					.where(and(eq(visitDiaries.organizationId, organizationId), eq(visitDiaries.id, entityId)))
					.limit(1);
				if (!owned) {
					return { ok: false, reasonCode: "TENANT_ENTITY_ID_COLLISION" };
				}
				return { ok: true, entityId: owned.id };
			}
			const resolvedId = row.id;
			await SyncQueueManager.recordSyncChangeLog({
				tx: this.tx,
				organizationId,
				entityKind: "visit_diary",
				entityId: resolvedId,
				op: "upsert",
			});
			return { ok: true, entityId: resolvedId };
		}

		if (entityKind === "patient_invoice") {
			const patientId = readString(payload, "patientId");
			if (!isUuid(patientId)) {
				return { ok: false, reasonCode: "INVALID_OR_MISSING_PATIENT_ID" };
			}
			const visitId = readString(payload, "visitId");
			const treatmentPlanId = readString(payload, "treatmentPlanId");
			const parsedTotal = readKopecksSafeNumber(payload, [
				"totalPriceKopecks",
				"totalKopecks",
				"amountKopecks",
			]);
			if (!parsedTotal.ok) {
				return { ok: false, reasonCode: parsedTotal.reasonCode };
			}
			const totalPriceKopecks = parsedTotal.value;
			const rawStatus = readString(payload, "status");
			const parsedStatus =
				rawStatus === undefined
					? ({ success: true, data: "draft" as const } as const)
					: ALLOWED_OFFLINE_INVOICE_STATUS_SCHEMA.safeParse(rawStatus);
			if (!parsedStatus.success) {
				return { ok: false, reasonCode: "INVALID_INVOICE_STATUS" };
			}
			const status = parsedStatus.data;

			const [existingInvoice] = await this.tx
				.select({ id: patientInvoices.id, status: patientInvoices.status })
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.organizationId, organizationId),
						eq(patientInvoices.id, entityId),
					),
				)
				.limit(1);
			if (existingInvoice && PROTECTED_INVOICE_STATUS_SET.has(existingInvoice.status)) {
				return {
					ok: false,
					reasonCode:
						existingInvoice.status === "paid"
							? "INVOICE_ALREADY_PAID"
							: "INVOICE_LOCKED_STATUS",
				};
			}

			const invoiceSetWhere = and(
				eq(patientInvoices.organizationId, organizationId),
				notInArray(patientInvoices.status, [...PROTECTED_INVOICE_STATUSES]),
			);
			const [row] = await this.tx
				.insert(patientInvoices)
				.values({
					id: entityId,
					organizationId,
					patientId,
					visitId: isUuid(visitId) ? visitId : null,
					treatmentPlanId: isUuid(treatmentPlanId) ? treatmentPlanId : null,
					totalPriceKopecks: BigInt(totalPriceKopecks),
					status,
					isSynced: true,
					version: 1,
				})
				.onConflictDoUpdate({
					target: [patientInvoices.id],
					set: {
						totalPriceKopecks: BigInt(totalPriceKopecks),
						status,
						isSynced: true,
						version: sql`${patientInvoices.version} + 1`,
						updatedAt: new Date(),
					},
					...(invoiceSetWhere !== undefined ? { setWhere: invoiceSetWhere } : {}),
				})
				.returning({ id: patientInvoices.id });

			if (!row) {
				return { ok: false, reasonCode: "INVOICE_CONFLICT_OR_TENANT_MISMATCH" };
			}
			const resolvedId = row.id;
			await SyncQueueManager.recordSyncChangeLog({
				tx: this.tx,
				organizationId,
				entityKind: "patient_invoice",
				entityId: resolvedId,
				op: "upsert",
			});
			return { ok: true, entityId: resolvedId };
		}

		if (entityKind === "treatment_plan") {
			const patientId = readString(payload, "patientId");
			if (!isUuid(patientId)) {
				return { ok: false, reasonCode: "INVALID_OR_MISSING_PATIENT_ID" };
			}
			const title = readString(payload, "title") ?? readString(payload, "name") ?? "План лечения (офлайн)";
			const name = readString(payload, "name") ?? title;
			const [row] = await this.tx
				.insert(treatmentPlans)
				.values({
					id: entityId,
					organizationId,
					patientId,
					title,
					name,
					status: "Draft",
				})
				.onConflictDoNothing({ target: [treatmentPlans.id] })
				.returning({ id: treatmentPlans.id });

			if (!row) {
				const [owned] = await this.tx
					.select({ id: treatmentPlans.id })
					.from(treatmentPlans)
					.where(and(eq(treatmentPlans.organizationId, organizationId), eq(treatmentPlans.id, entityId)))
					.limit(1);
				if (!owned) {
					return { ok: false, reasonCode: "TENANT_ENTITY_ID_COLLISION" };
				}
				return { ok: true, entityId: owned.id };
			}
			const resolvedId = row.id;
			await SyncQueueManager.recordSyncChangeLog({
				tx: this.tx,
				organizationId,
				entityKind: "treatment_plan",
				entityId: resolvedId,
				op: "upsert",
			});
			return { ok: true, entityId: resolvedId };
		}

		if (entityKind === "odontogram_state") {
			const patientId = readString(payload, "patientId") ?? (isUuid(params.suggestedEntityId) ? params.suggestedEntityId : undefined);
			if (!isUuid(patientId)) {
				return { ok: false, reasonCode: "INVALID_OR_MISSING_PATIENT_ID" };
			}
			const rawTeeth = payload.teeth;
			if (rawTeeth && typeof rawTeeth === "object" && !Array.isArray(rawTeeth)) {
				const snapshot: MutableToothChartSnapshot = {};
				for (const [toothKey, val] of Object.entries(rawTeeth)) {
					if (val && typeof val === "object" && !Array.isArray(val)) {
						const facetMap: Record<string, string | null> = {};
						for (const [fk, fv] of Object.entries(val)) {
							if (fv === null || typeof fv === "string") facetMap[fk] = fv;
						}
						snapshot[toothKey] = facetMap;
					}
				}
				await this.saveToothChart(organizationId, patientId, snapshot, {
					patientId,
					visitId: readString(payload, "visitId"),
				});
			}
			return { ok: true, entityId: patientId };
		}

		return { ok: false, reasonCode: `UNSUPPORTED_RECONCILE_CREATE_${entityKind.toUpperCase()}` };
	}

	public async loadToothChart(organizationId: string, entityId: string): Promise<ToothChartSnapshot> {
		if (!isUuid(entityId)) return {};
		const rows = await this.tx
			.select()
			.from(toothStates)
			.where(
				and(
					eq(toothStates.organizationId, organizationId),
					eq(toothStates.patientId, entityId),
				),
			);

		const chart: Record<string, Record<string, string | null>> = {};
		for (const row of rows) {
			const toothKey = String(row.toothNumber);
			const facets: Record<string, string | null> = {};
			if (row.clinicalData && typeof row.clinicalData === "object" && !Array.isArray(row.clinicalData)) {
				const rawFacets = Reflect.get(row.clinicalData, "facets");
				if (rawFacets && typeof rawFacets === "object" && !Array.isArray(rawFacets)) {
					for (const [k, v] of Object.entries(rawFacets)) {
						if (v === null || typeof v === "string") facets[k] = v;
					}
				}
			}
			if (Object.keys(facets).length === 0) {
				facets.crown = row.state;
				if (Array.isArray(row.surfaces)) {
					for (const surf of row.surfaces) {
						if (typeof surf === "string" && surf.trim().length > 0) {
							facets[`surface_${surf.trim().toUpperCase()}`] = row.state;
						}
					}
				}
			}
			chart[toothKey] = facets;
		}
		return chart;
	}

	public async saveToothChart(
		organizationId: string,
		entityId: string,
		merged: MutableToothChartSnapshot,
		meta: { readonly patientId?: string | undefined; readonly visitId?: string | undefined },
	): Promise<void> {
		const patientId = isUuid(meta.patientId) ? meta.patientId : isUuid(entityId) ? entityId : null;
		if (!patientId) return;

		const visitId = isUuid(meta.visitId) ? meta.visitId : null;
		const now = new Date();

		for (const [toothKey, facets] of Object.entries(merged)) {
			const toothNum = Number.parseInt(toothKey, 10);
			if (!Number.isInteger(toothNum) || !isValidFdiToothNumber(toothNum)) continue;

			const primaryState = pickPrimaryToothState(facets);
			const surfaces = extractSurfacesFromFacets(facets);

			const [existing] = await this.tx
				.select()
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, organizationId),
						eq(toothStates.patientId, patientId),
						eq(toothStates.toothNumber, toothNum),
					),
				)
				.limit(1);

			const [saved] = await this.tx
				.insert(toothStates)
				.values({
					organizationId,
					patientId,
					toothNumber: toothNum,
					state: primaryState,
					surfaces: surfaces.length > 0 ? surfaces : null,
					clinicalData: { facets },
					isSynced: true,
					version: 1,
					updatedAt: now,
				})
				.onConflictDoUpdate({
					target: [toothStates.organizationId, toothStates.patientId, toothStates.toothNumber],
					set: {
						state: primaryState,
						surfaces: surfaces.length > 0 ? surfaces : null,
						clinicalData: { facets },
						isSynced: true,
						version: sql`${toothStates.version} + 1`,
						updatedAt: now,
					},
				})
				.returning({ id: toothStates.id });

			await this.tx.insert(toothStateHistory).values({
				organizationId,
				patientId,
				toothNumber: toothNum,
				previousState: existing?.state ?? null,
				newState: primaryState,
				previousSurfaces: existing?.surfaces ?? null,
				newSurfaces: surfaces.length > 0 ? surfaces : null,
				clinicalData: { facets },
				changedByUserId: this.actorUserId ?? null,
				visitId,
				reason: "offline_3way_per_tooth_merge",
				changedAt: now,
			});

			if (saved?.id) {
				await SyncQueueManager.recordSyncChangeLog({
					tx: this.tx,
					organizationId,
					entityKind: "odontogram_state",
					entityId: saved.id,
					op: "upsert",
				});
			}
		}
	}

	public async loadVisitDiary(organizationId: string, entityId: string): Promise<VisitDiarySnapshot> {
		if (!isUuid(entityId)) return {};
		const [byId] = await this.tx
			.select()
			.from(visitDiaries)
			.where(and(eq(visitDiaries.organizationId, organizationId), eq(visitDiaries.id, entityId)))
			.limit(1);

		const row =
			byId ??
			(
				await this.tx
					.select()
					.from(visitDiaries)
					.where(
						and(
							eq(visitDiaries.organizationId, organizationId),
							eq(visitDiaries.visitId, entityId),
						),
					)
					.limit(1)
			)[0];

		if (!row) return {};
		return {
			complaints: row.complaint ?? undefined,
			anamnesis: row.anamnesis ?? undefined,
			statusLocalis: row.statusLocalis ?? undefined,
			treatmentNotes: row.treatmentDescription ?? undefined,
			recommendations: row.content || undefined,
		};
	}

	public async isVisitDiaryLocked(
		organizationId: string,
		entityId: string,
	): Promise<boolean> {
		if (!isUuid(entityId)) return false;
		const [byId] = await this.tx
			.select({
				id: visitDiaries.id,
				visitId: visitDiaries.visitId,
				isLocked: visitDiaries.isLocked,
				lockedAt: visitDiaries.lockedAt,
				cryptoSignaturePkcs7: visitDiaries.cryptoSignaturePkcs7,
			})
			.from(visitDiaries)
			.where(and(eq(visitDiaries.organizationId, organizationId), eq(visitDiaries.id, entityId)))
			.limit(1);

		const diaryRow =
			byId ??
			(
				await this.tx
					.select({
						id: visitDiaries.id,
						visitId: visitDiaries.visitId,
						isLocked: visitDiaries.isLocked,
						lockedAt: visitDiaries.lockedAt,
						cryptoSignaturePkcs7: visitDiaries.cryptoSignaturePkcs7,
					})
					.from(visitDiaries)
					.where(
						and(
							eq(visitDiaries.organizationId, organizationId),
							eq(visitDiaries.visitId, entityId),
						),
					)
					.limit(1)
			)[0];

		if (
			diaryRow &&
			(diaryRow.isLocked ||
				diaryRow.lockedAt !== null ||
				Boolean(diaryRow.cryptoSignaturePkcs7))
		) {
			return true;
		}

		const parentVisitId = diaryRow?.visitId ?? entityId;
		const [visitRow] = await this.tx
			.select({
				status: visits.status,
				signedAt: visits.signedAt,
			})
			.from(visits)
			.where(and(eq(visits.organizationId, organizationId), eq(visits.id, parentVisitId)))
			.limit(1);

		return Boolean(visitRow && (visitRow.status === "signed" || visitRow.signedAt !== null));
	}

	public async saveVisitDiary(
		organizationId: string,
		entityId: string,
		merged: MergedVisitDiary,
	): Promise<void> {
		if (!isUuid(entityId)) return;
		const now = new Date();
		const [existing] = await this.tx
			.select()
			.from(visitDiaries)
			.where(and(eq(visitDiaries.organizationId, organizationId), eq(visitDiaries.id, entityId)))
			.limit(1);

		const targetDiary =
			existing ??
			(
				await this.tx
					.select()
					.from(visitDiaries)
					.where(
						and(
							eq(visitDiaries.organizationId, organizationId),
							eq(visitDiaries.visitId, entityId),
						),
					)
					.limit(1)
			)[0];

		if (!targetDiary) return;

		if (
			targetDiary.isLocked ||
			targetDiary.lockedAt !== null ||
			Boolean(targetDiary.cryptoSignaturePkcs7)
		) {
			throw new Error("VISIT_SIGNED_LOCKED");
		}
		const [parentVisit] = await this.tx
			.select({ status: visits.status, signedAt: visits.signedAt })
			.from(visits)
			.where(
				and(
					eq(visits.organizationId, organizationId),
					eq(visits.id, targetDiary.visitId),
				),
			)
			.limit(1);
		if (parentVisit && (parentVisit.status === "signed" || parentVisit.signedAt !== null)) {
			throw new Error("VISIT_SIGNED_LOCKED");
		}

		await this.tx.insert(visitDiaryRevisions).values({
			organizationId,
			diaryId: targetDiary.id,
			revisedContent: merged.recommendations ?? targetDiary.content,
			previousComplaint: targetDiary.complaint,
			previousAnamnesis: targetDiary.anamnesis,
			previousStatusLocalis: targetDiary.statusLocalis,
			previousDiagnosisIcd10: targetDiary.diagnosisIcd10,
			previousTreatmentDescription: targetDiary.treatmentDescription,
			previousVersion: targetDiary.version,
			revisionReason: "offline_3way_diary_merge",
			revisedByUserId: this.actorUserId ?? null,
			revisedAt: now,
		});

		await this.tx
			.update(visitDiaries)
			.set({
				complaint: merged.complaints ?? targetDiary.complaint,
				anamnesis: merged.anamnesis ?? targetDiary.anamnesis,
				statusLocalis: merged.statusLocalis ?? targetDiary.statusLocalis,
				treatmentDescription: merged.treatmentNotes ?? targetDiary.treatmentDescription,
				content: merged.recommendations ?? targetDiary.content,
				isSynced: true,
				version: (targetDiary.version ?? 1) + 1,
				updatedAt: now,
			})
			.where(and(eq(visitDiaries.organizationId, organizationId), eq(visitDiaries.id, targetDiary.id)));

		await SyncQueueManager.recordSyncChangeLog({
			tx: this.tx,
			organizationId,
			entityKind: "visit_diary",
			entityId: targetDiary.id,
			op: "upsert",
		});
	}

	public async loadPatientSafety(
		organizationId: string,
		entityId: string,
	): Promise<PatientClinicalSafetySnapshot> {
		if (!isUuid(entityId)) return {};
		const [patient] = await this.tx
			.select()
			.from(patients)
			.where(and(eq(patients.organizationId, organizationId), eq(patients.id, entityId)))
			.limit(1);

		if (!patient) return {};

		const allergyRows = await this.tx
			.select({ allergenGroup: patientDrugAllergies.allergenGroup })
			.from(patientDrugAllergies)
			.where(
				and(
					eq(patientDrugAllergies.organizationId, organizationId),
					eq(patientDrugAllergies.patientId, entityId),
				),
			);

		return {
			fullName: patient.fullName,
			phone: patient.phone ?? undefined,
			email: patient.email ?? undefined,
			birthDate: patient.birthDate ?? undefined,
			notes: patient.notes ?? undefined,
			allergies: allergyRows.map((a) => a.allergenGroup),
			stopFactors: [],
		};
	}

	public async savePatientSafety(
		organizationId: string,
		entityId: string,
		merged: MergedPatientClinicalSafety,
	): Promise<void> {
		if (!isUuid(entityId)) return;
		const now = new Date();

		await this.tx
			.update(patients)
			.set({
				...(merged.fullName ? { fullName: merged.fullName } : {}),
				...(merged.phone !== undefined ? { phone: merged.phone } : {}),
				...(merged.email !== undefined ? { email: merged.email } : {}),
				...(merged.birthDate !== undefined ? { birthDate: merged.birthDate } : {}),
				...(merged.notes !== undefined ? { notes: merged.notes } : {}),
				isSynced: true,
				version: sql`${patients.version} + 1`,
				updatedAt: now,
			})
			.where(and(eq(patients.organizationId, organizationId), eq(patients.id, entityId)));

		// Grow-Only Set UNION: only insert missing allergies, never delete existing clinical safety entries
		if (merged.allergies.length > 0) {
			const existingRows = await this.tx
				.select({ allergenGroup: patientDrugAllergies.allergenGroup })
				.from(patientDrugAllergies)
				.where(
					and(
						eq(patientDrugAllergies.organizationId, organizationId),
						eq(patientDrugAllergies.patientId, entityId),
					),
				);
			const existingLower = new Set(existingRows.map((r) => r.allergenGroup.trim().toLowerCase()));
			for (const allergen of merged.allergies) {
				const clean = allergen.trim();
				if (!clean || existingLower.has(clean.toLowerCase())) continue;
				await this.tx.insert(patientDrugAllergies).values({
					organizationId,
					patientId: entityId,
					allergenGroup: clean,
					reactionSeverity: "moderate",
					clinicalManifestations: "Синхронизировано из офлайн-карты",
					recordedByUserId: this.actorUserId ?? null,
				});
				existingLower.add(clean.toLowerCase());
			}
		}

		await SyncQueueManager.recordSyncChangeLog({
			tx: this.tx,
			organizationId,
			entityKind: "patient",
			entityId,
			op: "upsert",
		});
	}

	public async loadTreatmentPlan(
		organizationId: string,
		entityId: string,
		candidateItemIds?: readonly string[],
	): Promise<{
		readonly items: readonly TreatmentPlanMergeItem[];
		readonly tombstones: readonly string[];
	}> {
		if (!isUuid(entityId)) return { items: [], tombstones: [] };

		const rows = await this.tx
			.select()
			.from(treatmentItems)
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					eq(treatmentItems.treatmentPlanId, entityId),
				),
			);
		const targetIds = Array.from(
			new Set([
				...rows.map((r) => r.id),
				...(candidateItemIds ?? []).filter((id) => id.trim().length > 0),
			]),
		).slice(0, 1000);
		const tombRows =
			targetIds.length > 0
				? await this.tx
						.select({ entityId: syncTombstones.entityId })
						.from(syncTombstones)
						.where(
							and(
								eq(syncTombstones.organizationId, organizationId),
								eq(syncTombstones.entityKind, "treatment_item"),
								inArray(syncTombstones.entityId, targetIds),
							),
						)
				: [];

		const items: TreatmentPlanMergeItem[] = rows.map((r) => {
			const parsedQty = parseStrictFiniteNumber(r.quantity);
			if (parsedQty === null || parsedQty <= 0) {
				throw new Error(`INVALID_TREATMENT_ITEM_QUANTITY:${r.id}`);
			}
			return {
				id: r.id,
				title: r.title,
				priceKopecks: r.priceKopecks,
				quantity: parsedQty,
				...(r.toothCode !== null ? { toothFdi: r.toothCode } : {}),
				status: r.status,
				...(r.notes !== null ? { notes: r.notes } : {}),
			};
		});

		return {
			items,
			tombstones: tombRows.map((t) => t.entityId),
		};
	}

	public async saveTreatmentPlan(
		organizationId: string,
		entityId: string,
		mergedItems: readonly TreatmentPlanMergeItem[],
	): Promise<void> {
		if (!isUuid(entityId)) return;
		const [plan] = await this.tx
			.select({ id: treatmentPlans.id, patientId: treatmentPlans.patientId })
			.from(treatmentPlans)
			.where(and(eq(treatmentPlans.organizationId, organizationId), eq(treatmentPlans.id, entityId)))
			.limit(1);
		if (!plan) return;

		for (const item of mergedItems) {
			const itemId = isUuid(item.id) ? item.id : generateUuidV7();
			const priceKop = requireSafeKopecksNumber(item.priceKopecks, "treatmentItem.priceKopecks");
			if (priceKop < 0) {
				throw new Error(`INVALID_TREATMENT_ITEM_PRICE:${itemId}`);
			}

			await this.tx
				.insert(treatmentItems)
				.values({
					id: itemId,
					organizationId,
					patientId: plan.patientId,
					treatmentPlanId: plan.id,
					title: item.title,
					toothCode: item.toothFdi ?? null,
					quantity: String(item.quantity),
					priceKopecks: BigInt(priceKop),
					unitPriceKopecks: BigInt(priceKop),
					notes: item.notes ?? null,
					isSynced: true,
					version: 1,
				})
				.onConflictDoUpdate({
					target: [treatmentItems.id],
					set: {
						title: item.title,
						toothCode: item.toothFdi ?? null,
						quantity: String(item.quantity),
						priceKopecks: BigInt(priceKop),
						unitPriceKopecks: BigInt(priceKop),
						notes: item.notes ?? null,
						isSynced: true,
						version: sql`${treatmentItems.version} + 1`,
					},
					setWhere: eq(treatmentItems.organizationId, organizationId),
				});

			await SyncQueueManager.recordSyncChangeLog({
				tx: this.tx,
				organizationId,
				entityKind: "treatment_item",
				entityId: itemId,
				op: "upsert",
			});
		}
	}

	public async hasOwnStopFactorsColumn(): Promise<boolean> {
		// Schema audit: `patients` and `patient_drug_allergies` have no dedicated `stop_factors` column yet (DDL 0365+ candidate).
		return false;
	}

	public async checkFinancialAppendPreconditions(params: {
		readonly organizationId: string;
		readonly entityKind: "payment" | "refund";
		readonly idempotencyKey: string;
		readonly invoiceId?: string | undefined;
	}): Promise<FinancialAppendCheckResult> {
		const { organizationId, idempotencyKey, invoiceId } = params;

		const [existingIdem] = await this.tx
			.select({
				id: syncIdempotencyRecords.id,
				entityId: syncIdempotencyRecords.entityId,
			})
			.from(syncIdempotencyRecords)
			.where(
				and(
					eq(syncIdempotencyRecords.organizationId, organizationId),
					eq(syncIdempotencyRecords.idempotencyKey, idempotencyKey),
				),
			)
			.limit(1);

		const [existingPaymentByMut] = !existingIdem
			? await this.tx
					.select({ id: payments.id })
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, organizationId),
							eq(payments.clientMutationId, idempotencyKey),
						),
					)
					.limit(1)
			: [undefined];

		let invoiceAlreadyPaid = false;
		if (isUuid(invoiceId)) {
			const [inv] = await this.tx
				.select({ status: patientInvoices.status })
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.organizationId, organizationId),
						eq(patientInvoices.id, invoiceId),
					),
				)
				.limit(1);
			invoiceAlreadyPaid =
				inv !== undefined &&
				(params.entityKind === "payment"
					? PROTECTED_INVOICE_STATUS_SET.has(inv.status)
					: false);
		}

		return {
			alreadyProcessedIdempotencyKey: Boolean(existingIdem || existingPaymentByMut),
			invoiceAlreadyPaid,
			existingLedgerEntryId: existingIdem?.entityId ?? existingPaymentByMut?.id,
		};
	}

	public async appendFinancialLedgerEntry(params: {
		readonly organizationId: string;
		readonly entityKind: "payment" | "refund";
		readonly idempotencyKey: string;
		readonly payloadHash?: string | undefined;
		readonly payload: Record<string, unknown>;
	}): Promise<{ readonly ledgerEntryId: string }> {
		const { organizationId, entityKind, idempotencyKey, payload } = params;
		const patientId = readString(payload, "patientId");
		if (!isUuid(patientId)) {
			throw new Error("Financial ledger append requires valid patientId UUID");
		}
		const invoiceId = readString(payload, "invoiceId");
		const visitId = readString(payload, "visitId");
		const parentPaymentId = readString(payload, "parentPaymentId");
		const parsedAmount = readKopecksSafeNumber(payload, ["amountKopecks", "totalKopecks"]);
		if (!parsedAmount.ok || parsedAmount.value <= 0) {
			throw new Error(
				parsedAmount.ok ? "INVALID_AMOUNT_KOPECKS" : parsedAmount.reasonCode,
			);
		}
		const amountKopecks = parsedAmount.value;
		const rawMethod = payload.paymentMethod ?? payload.method;
		const method = normalizePaymentMethodStrict(rawMethod);
		const cashboxMethod = normalizeOfflineCashboxMethod(rawMethod);
		if (method === null) {
			throw new Error(`INVALID_PAYMENT_METHOD:${String(rawMethod ?? "")}`);
		}
		const effectiveIsRefund =
			entityKind === "refund" ||
			payload.isRefund === true ||
			payload.action === "refund" ||
			payload.status === "refunded";
		const effectivePayloadHash = params.payloadHash ?? computePayloadHash(payload);

		const recordDeferredCashboxEntry = async (
			ledgerStatus: "planned",
			reasonCode: string,
			reasonText: string,
			actionName: "create" | "refund",
		): Promise<{ readonly ledgerEntryId: string }> => {
			const ledgerId = generateUuidV7();
			const [inserted] = await this.tx
				.insert(payments)
				.values({
					id: ledgerId,
					organizationId,
					patientId,
					invoiceId: isUuid(invoiceId) ? invoiceId : null,
					visitId: isUuid(visitId) ? visitId : null,
					parentPaymentId:
						effectiveIsRefund && isUuid(parentPaymentId) ? parentPaymentId : null,
					clientMutationId: idempotencyKey,
					amountKopecks: BigInt(amountKopecks),
					method,
					status: ledgerStatus,
					note: `[OFFLINE_DEFERRED:${reasonCode}] ${reasonText}`,
				})
				.returning({ id: payments.id });
			if (!inserted) {
				throw new Error("FINANCIAL_LEDGER_INSERT_FAILED");
			}
			const resolvedId = inserted.id;
			await this.tx.insert(clinicalTasks).values({
				id: generateUuidV7(),
				organizationId,
				patientId,
				treatmentPlanId: null,
				assignedDoctorId: this.actorUserId ?? null,
				taskType: "cashbox_offline_review",
				status: "pending",
				title: "Проверка отложенного офлайн-платежа или возврата",
				description: reasonText,
				dueAt: null,
				completedAt: null,
				updatedAt: new Date(),
			});
			await this.tx
				.insert(syncIdempotencyRecords)
				.values({
					organizationId,
					idempotencyKey,
					payloadHash: effectivePayloadHash,
					entityKind: effectiveIsRefund ? "payment" : entityKind,
					entityId: resolvedId,
					action: actionName,
					responseStatus: 200,
					responseJson: {
						id: resolvedId,
						status: ledgerStatus,
						deferred: true,
						deferredReason: reasonCode,
						amountKopecks,
						method,
					},
				})
				.onConflictDoNothing({
					target: [syncIdempotencyRecords.organizationId, syncIdempotencyRecords.idempotencyKey],
				});
			await SyncQueueManager.recordSyncChangeLog({
				tx: this.tx,
				organizationId,
				entityKind: "payment",
				entityId: resolvedId,
				op: "upsert",
			});
			return { ledgerEntryId: resolvedId };
		};

		if (effectiveIsRefund) {
			if (!isUuid(parentPaymentId) && !isUuid(invoiceId)) {
				throw new Error("REFUND_REFERENCE_REQUIRED");
			}

			let originalPaidKopecks: bigint | null = null;
			let alreadyRefundedKopecks = 0n;

			if (isUuid(parentPaymentId)) {
				const [origPayment] = await this.tx
					.select({
						id: payments.id,
						amountKopecks: payments.amountKopecks,
						status: payments.status,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, organizationId),
							eq(payments.id, parentPaymentId),
							eq(payments.patientId, patientId),
						),
					)
					.for("update");
				if (!origPayment || origPayment.status !== "paid") {
					throw new Error("REFUND_PARENT_PAYMENT_NOT_FOUND");
				}
				originalPaidKopecks = origPayment.amountKopecks;
				const [refundSumRow] = await this.tx
					.select({
						totalRefunded: sql<string>`COALESCE(SUM(${payments.amountKopecks}), 0)::text`,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, organizationId),
							eq(payments.parentPaymentId, parentPaymentId),
							sql`(${payments.status} = 'refunded' OR (${payments.status} = 'planned' AND ${payments.note} LIKE '[OFFLINE_DEFERRED:offline_refund_requires_cashier]%'))`,
						),
					);
				alreadyRefundedKopecks = BigInt(refundSumRow?.totalRefunded ?? "0");
			} else if (isUuid(invoiceId)) {
				const [lockedInvoice] = await this.tx
					.select({ id: patientInvoices.id })
					.from(patientInvoices)
					.where(
						and(
							eq(patientInvoices.organizationId, organizationId),
							eq(patientInvoices.id, invoiceId),
							eq(patientInvoices.patientId, patientId),
						),
					)
					.for("update");
				if (!lockedInvoice) {
					throw new Error("REFUND_PARENT_PAYMENT_NOT_FOUND");
				}
				const [invoiceTotals] = await this.tx
					.select({
						totalPaid: sql<string>`COALESCE(SUM(CASE WHEN ${payments.status} = 'paid' THEN ${payments.amountKopecks} ELSE 0 END), 0)::text`,
						totalRefunded: sql<string>`COALESCE(SUM(CASE WHEN ${payments.status} = 'refunded' OR (${payments.status} = 'planned' AND ${payments.note} LIKE '[OFFLINE_DEFERRED:offline_refund_requires_cashier]%') THEN ${payments.amountKopecks} ELSE 0 END), 0)::text`,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, organizationId),
							eq(payments.invoiceId, invoiceId),
							eq(payments.patientId, patientId),
						),
					);
				originalPaidKopecks = BigInt(invoiceTotals?.totalPaid ?? "0");
				alreadyRefundedKopecks = BigInt(invoiceTotals?.totalRefunded ?? "0");
			}

			if (originalPaidKopecks === null || originalPaidKopecks <= 0n) {
				throw new Error("REFUND_PARENT_PAYMENT_NOT_FOUND");
			}
			if (alreadyRefundedKopecks + BigInt(amountKopecks) > originalPaidKopecks) {
				throw new Error("REFUND_EXCEEDS_ORIGINAL_PAYMENT");
			}

			return recordDeferredCashboxEntry(
				"planned",
				"offline_refund_requires_cashier",
				"Офлайн-возврат отложен в статус 'planned' до подтверждения в кассе.",
				"refund",
			);
		}

		if (cashboxMethod === null) {
			return recordDeferredCashboxEntry(
				"planned",
				"offline_payment_requires_cashier",
				"Офлайн-платёж с нестандартным способом оплаты отложен в статус 'planned' до проверки кассиром.",
				"create",
			);
		}

		const cashboxPayload: Record<string, unknown> = {
			patientId,
			amountKopecks,
			method: cashboxMethod,
			clientMutationId: idempotencyKey,
			idempotencyKey,
			...(isUuid(invoiceId) ? { invoiceId } : {}),
			...(isUuid(visitId) ? { visitId } : {}),
			...(readString(payload, "notes") || readString(payload, "note")
				? { note: readString(payload, "notes") ?? readString(payload, "note") }
				: {}),
			...(readString(payload, "payerFullName")
				? { payerFullName: readString(payload, "payerFullName") }
				: {}),
		};

		const outcome = await processCashboxPayment(
			organizationId,
			cashboxPayload,
			idempotencyKey,
			undefined,
			this.tx,
			this.actorUserId ?? null,
		);

		if (outcome.statusCode !== 200) {
			if (
				(cashboxMethod === "deposit" || cashboxMethod === "family_wallet") &&
				(outcome.statusCode === 400 || outcome.statusCode === 402 || outcome.statusCode === 404)
			) {
				return recordDeferredCashboxEntry(
					"planned",
					outcome.body.error,
					`Офлайн-списание аванса или семейного кошелька отложено: ${outcome.body.message}`,
					"create",
				);
			}
			throw new Error(
				`CASHBOX_SYNC_REJECTED:${outcome.statusCode}:${outcome.body.error}:${outcome.body.message}`,
			);
		}

		const data = outcome.body.data;
		const paymentObj =
			data.payment && typeof data.payment === "object" && !Array.isArray(data.payment)
				? data.payment
				: data;
		const rawResolvedId = Reflect.get(paymentObj, "id");
		const resolvedId = typeof rawResolvedId === "string" && isUuid(rawResolvedId)
			? rawResolvedId
			: null;
		if (!resolvedId) {
			throw new Error("FINANCIAL_LEDGER_INSERT_FAILED");
		}
		const resolvedStatus =
			typeof Reflect.get(paymentObj, "status") === "string"
				? String(Reflect.get(paymentObj, "status"))
				: "paid";

		await this.tx
			.insert(syncIdempotencyRecords)
			.values({
				organizationId,
				idempotencyKey,
				payloadHash: effectivePayloadHash,
				entityKind,
				entityId: resolvedId,
				action: "create",
				responseStatus: 200,
				responseJson: {
					id: resolvedId,
					status: resolvedStatus,
					amountKopecks,
					method,
				},
			})
			.onConflictDoNothing({
				target: [syncIdempotencyRecords.organizationId, syncIdempotencyRecords.idempotencyKey],
			});

		if (data.idempotentReplay !== true) {
			await SyncQueueManager.recordSyncChangeLog({
				tx: this.tx,
				organizationId,
				entityKind: "payment",
				entityId: resolvedId,
				op: "upsert",
			});
		}

		return { ledgerEntryId: resolvedId };
	}

	public async findActiveTombstoneRejection(params: {
		readonly organizationId: string;
		readonly entityKind: OfflineReconcileEntityKind;
		readonly entityId: string;
		readonly payload: Record<string, unknown>;
	}): Promise<{ readonly quarantineReasonCode: string } | null> {
		const rejection = await SyncQueueManager.findActiveTombstoneRejection({
			tx: this.tx,
			organizationId: params.organizationId,
			entityKind: params.entityKind,
			entityId: params.entityId,
			payload: params.payload,
		});
		return rejection ? { quarantineReasonCode: rejection.quarantineReasonCode } : null;
	}

	public async hasActiveTombstone(
		organizationId: string,
		entityKind: OfflineReconcileEntityKind,
		entityId: string,
	): Promise<boolean> {
		const tomb = await SyncQueueManager.findActiveTombstone({
			tx: this.tx,
			organizationId,
			entityKind,
			entityId,
		});
		return tomb !== null;
	}
}
