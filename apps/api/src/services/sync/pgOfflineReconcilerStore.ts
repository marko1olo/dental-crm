/**
 * Production PostgreSQL 18 Store for `OfflineMergeReconcilerService` (W21 / MINE-39).
 *
 * Strictly executes all reads and writes through the caller-provided tenant-scoped
 * transaction (`tx: TenantDb`) — zero global `db` imports, 100% compatible with
 * `FORCE ROW LEVEL SECURITY` and `DENTE_STRICT_TENANT_DB_TRAP=1`.
 */

import {
	generateUuidV7,
	isValidFdiToothNumber,
	type MergedPatientClinicalSafety,
	type MergedVisitDiary,
	type MutableToothChartSnapshot,
	type PatientClinicalSafetySnapshot,
	type ToothChartSnapshot,
	type TreatmentPlanMergeItem,
	type VisitDiarySnapshot,
} from "@dental/shared";
import { and, eq, ne, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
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
import type {
	FinancialAppendCheckResult,
	OfflineReconcileEntityKind,
	OfflineReconcilerStorePort,
} from "./offlineMergeReconcilerService.js";
import { SyncQueueManager } from "./syncGateway/syncQueueManager.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
	return typeof value === "string" && UUID_RE.test(value.trim());
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
	const raw = record[key];
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

function readKopecksSafeNumber(record: Record<string, unknown>, keys: readonly string[]): number {
	for (const key of keys) {
		const raw = record[key];
		if (typeof raw === "bigint") {
			return Number(raw);
		}
		if (typeof raw === "number" && Number.isFinite(raw)) {
			return Math.max(0, Math.round(raw));
		}
		if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
			return Number(BigInt(raw.trim()));
		}
	}
	return 0;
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

const VALID_PAYMENT_METHODS: ReadonlySet<string> = new Set<PaymentMethodDb>([
	"cash",
	"card",
	"bank_transfer",
	"online",
	"insurance",
	"family_wallet",
	"split",
	"certificate",
	"other",
]);

function normalizePaymentMethod(raw: unknown): PaymentMethodDb {
	if (typeof raw !== "string") return "card";
	const lower = raw.trim().toLowerCase();
	if (lower === "sbp") return "online";
	if (lower === "deposit") return "family_wallet";
	if (VALID_PAYMENT_METHODS.has(lower)) {
		return lower as PaymentMethodDb;
	}
	return "card";
}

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

			const resolvedId = row?.id ?? entityId;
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

			const resolvedId = row?.id ?? entityId;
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

			const resolvedId = row?.id ?? entityId;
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
			const totalPriceKopecks = readKopecksSafeNumber(payload, [
				"totalPriceKopecks",
				"totalKopecks",
				"amountKopecks",
			]);
			const status = readString(payload, "status") ?? "draft";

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
			if (existingInvoice?.status === "paid" && status !== "paid") {
				return { ok: false, reasonCode: "INVOICE_ALREADY_PAID" };
			}

			const invoiceSetWhere = and(
				eq(patientInvoices.organizationId, organizationId),
				ne(patientInvoices.status, "paid"),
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

			const resolvedId = row?.id ?? entityId;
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

		if (existing) {
			await this.tx.insert(visitDiaryRevisions).values({
				organizationId,
				diaryId: existing.id,
				revisedContent: merged.recommendations ?? existing.content,
				previousComplaint: existing.complaint,
				previousAnamnesis: existing.anamnesis,
				previousStatusLocalis: existing.statusLocalis,
				previousDiagnosisIcd10: existing.diagnosisIcd10,
				previousTreatmentDescription: existing.treatmentDescription,
				previousVersion: existing.version,
				revisionReason: "offline_3way_diary_merge",
				revisedByUserId: this.actorUserId ?? null,
				revisedAt: now,
			});

			await this.tx
				.update(visitDiaries)
				.set({
					complaint: merged.complaints ?? existing.complaint,
					anamnesis: merged.anamnesis ?? existing.anamnesis,
					statusLocalis: merged.statusLocalis ?? existing.statusLocalis,
					treatmentDescription: merged.treatmentNotes ?? existing.treatmentDescription,
					content: merged.recommendations ?? existing.content,
					isSynced: true,
					version: (existing.version ?? 1) + 1,
					updatedAt: now,
				})
				.where(and(eq(visitDiaries.organizationId, organizationId), eq(visitDiaries.id, existing.id)));

			await SyncQueueManager.recordSyncChangeLog({
				tx: this.tx,
				organizationId,
				entityKind: "visit_diary",
				entityId: existing.id,
				op: "upsert",
			});
			return;
		}

		// Lookup by visitId if entityId was a visit UUID
		const [byVisit] = await this.tx
			.select()
			.from(visitDiaries)
			.where(
				and(eq(visitDiaries.organizationId, organizationId), eq(visitDiaries.visitId, entityId)),
			)
			.limit(1);

		if (byVisit) {
			await this.tx
				.update(visitDiaries)
				.set({
					complaint: merged.complaints ?? byVisit.complaint,
					anamnesis: merged.anamnesis ?? byVisit.anamnesis,
					statusLocalis: merged.statusLocalis ?? byVisit.statusLocalis,
					treatmentDescription: merged.treatmentNotes ?? byVisit.treatmentDescription,
					content: merged.recommendations ?? byVisit.content,
					isSynced: true,
					version: (byVisit.version ?? 1) + 1,
					updatedAt: now,
				})
				.where(and(eq(visitDiaries.organizationId, organizationId), eq(visitDiaries.id, byVisit.id)));

			await SyncQueueManager.recordSyncChangeLog({
				tx: this.tx,
				organizationId,
				entityKind: "visit_diary",
				entityId: byVisit.id,
				op: "upsert",
			});
		}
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
	): Promise<{
		readonly items: readonly TreatmentPlanMergeItem[];
		readonly tombstones: readonly string[];
	}> {
		if (!isUuid(entityId)) return { items: [], tombstones: [] };

		const [rows, tombRows] = await Promise.all([
			this.tx
				.select()
				.from(treatmentItems)
				.where(
					and(
						eq(treatmentItems.organizationId, organizationId),
						eq(treatmentItems.treatmentPlanId, entityId),
					),
				),
			this.tx
				.select({ entityId: syncTombstones.entityId })
				.from(syncTombstones)
				.where(
					and(
						eq(syncTombstones.organizationId, organizationId),
						eq(syncTombstones.entityKind, "treatment_item"),
					),
				),
		]);

		const items: TreatmentPlanMergeItem[] = rows.map((r) => ({
			id: r.id,
			title: r.title,
			priceKopecks: r.priceKopecks,
			quantity: Number(r.quantity) || 1,
			...(r.toothCode !== null ? { toothFdi: r.toothCode } : {}),
			status: r.status,
			...(r.notes !== null ? { notes: r.notes } : {}),
		}));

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
			const priceKop = typeof item.priceKopecks === "bigint"
				? Number(item.priceKopecks)
				: Math.max(0, Math.round(item.priceKopecks));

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
			invoiceAlreadyPaid = inv?.status === "paid";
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
		readonly payload: Record<string, unknown>;
	}): Promise<{ readonly ledgerEntryId: string }> {
		const { organizationId, entityKind, idempotencyKey, payload } = params;
		const patientId = readString(payload, "patientId");
		if (!isUuid(patientId)) {
			throw new Error("Financial ledger append requires valid patientId UUID");
		}
		const invoiceId = readString(payload, "invoiceId");
		const visitId = readString(payload, "visitId");
		const amountKopecks = readKopecksSafeNumber(payload, ["amountKopecks", "totalKopecks"]);
		const method = normalizePaymentMethod(payload.paymentMethod ?? payload.method);
		const ledgerId = generateUuidV7();

		const [inserted] = await this.tx
			.insert(payments)
			.values({
				id: ledgerId,
				organizationId,
				patientId,
				invoiceId: isUuid(invoiceId) ? invoiceId : null,
				visitId: isUuid(visitId) ? visitId : null,
				clientMutationId: idempotencyKey,
				amountKopecks: BigInt(amountKopecks),
				method,
				status: entityKind === "refund" ? "refunded" : "paid",
				note: readString(payload, "notes") ?? readString(payload, "note") ?? null,
			})
			.returning({ id: payments.id });

		const resolvedId = inserted?.id ?? ledgerId;
		await SyncQueueManager.recordSyncChangeLog({
			tx: this.tx,
			organizationId,
			entityKind: "payment",
			entityId: resolvedId,
			op: "upsert",
		});

		return { ledgerEntryId: resolvedId };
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
