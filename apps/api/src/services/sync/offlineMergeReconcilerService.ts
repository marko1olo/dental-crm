/**
 * Server-side Zero-Loss Offline Batch Merge & Reconciliation Service (W21).
 *
 * Delegates all deterministic clinical 3-way merge math and topological temporary-ID
 * chain resolution directly to `@dental/shared`:
 * - `mergeToothChartThreeWay` (`(toothFdi, facet)` granularity)
 * - `mergeVisitDiaryThreeWay` (independent sections + lossless tail append)
 * - `mergePatientClinicalSafetyThreeWay` (Grow-Only Set UNION for allergies & stop-factors)
 * - `mergeTreatmentPlanItemsThreeWay` (OR-Set + deletion markers + delete-vs-modify review)
 * - `TempIdChainCoordinator` (topological sort, deep FK rewriting, transitive quarantine)
 *
 * Financial invariant:
 * - Payments and refunds (`payment` / `refund`) are STRICTLY append-only by UUIDv7
 *   `idempotencyKey`. Overwrites (`update`/`delete`), duplicate keys, invalid keys, or
 *   attempts to double-pay an already settled invoice are moved to `quarantined` without
 *   modifying existing ledger rows.
 */

import {
	TempIdChainCoordinator,
	computePayloadHash,
	generateUuidV7,
	isTempOfflineId,
	isUuidV7,
	isValidUuid,
	mergePatientClinicalSafetyThreeWay,
	mergeToothChartThreeWay,
	mergeTreatmentPlanItemsThreeWay,
	mergeVisitDiaryThreeWay,
	parseIdempotencyKey,
	parseStrictFiniteNumber,
	type MergedPatientClinicalSafety,
	type MergedVisitDiary,
	type MutableToothChartSnapshot,
	type PatientClinicalSafetySnapshot,
	type PatientFieldConflict,
	type TempChainMutationAction,
	type TempIdLinkedMutation,
	type ToothChartSnapshot,
	type ToothFacetAutoMerge,
	type ToothFacetConflict,
	type TreatmentPlanItemConflict,
	type TreatmentPlanMergeItem,
	type VisitDiaryAutoMerge,
	type VisitDiarySectionConflict,
	type VisitDiarySnapshot,
} from "@dental/shared";
import { SyncSecurityEnforcer } from "./syncGateway/syncSecurityEnforcer.js";
import type { SyncLogger } from "./syncGateway/types.js";

export type OfflineReconcileEntityKind =
	| "patient"
	| "visit"
	| "visit_diary"
	| "odontogram_state"
	| "treatment_plan"
	| "patient_invoice"
	| "payment"
	| "refund";

export interface OfflineReconcileMutation extends TempIdLinkedMutation<Record<string, unknown>> {
	readonly idempotencyKey: string;
	readonly entityKind: OfflineReconcileEntityKind;
	readonly baseSnapshot?: Record<string, unknown> | undefined;
	readonly clientTimestampLabel?: string | undefined;
	readonly payloadHash?: string | undefined;
}

export type OfflineReconcileItemStatus =
	| "applied"
	| "merged"
	| "conflict_requires_review"
	| "quarantined"
	| "blocked_by_parent_quarantine";

export interface OfflineReconcileItemResult {
	readonly mutationId: string;
	readonly idempotencyKey: string;
	readonly entityKind: OfflineReconcileEntityKind;
	readonly originalEntityId: string;
	readonly resolvedEntityId: string;
	readonly status: OfflineReconcileItemStatus;
	readonly quarantineReasonCode?: string | undefined;
	readonly blockedByMutationId?: string | undefined;
	readonly blockedByTempId?: string | undefined;
	readonly toothAutoMerged?: readonly ToothFacetAutoMerge[] | undefined;
	readonly toothConflicts?: readonly ToothFacetConflict[] | undefined;
	readonly diaryAutoMerged?: readonly VisitDiaryAutoMerge[] | undefined;
	readonly diaryConflicts?: readonly VisitDiarySectionConflict[] | undefined;
	readonly patientConflicts?: readonly PatientFieldConflict[] | undefined;
	readonly preservedAllergies?: readonly string[] | undefined;
	readonly preservedStopFactors?: readonly string[] | undefined;
	readonly treatmentPlanConflicts?: readonly TreatmentPlanItemConflict[] | undefined;
	readonly mergedSnapshot?: Record<string, unknown> | undefined;
}

export interface OfflineReconcileBatchResult {
	readonly organizationId: string;
	readonly processedCount: number;
	readonly appliedCount: number;
	readonly mergedCount: number;
	readonly conflictReviewCount: number;
	readonly quarantinedCount: number;
	readonly blockedCount: number;
	readonly resolvedTempIds: Readonly<Record<string, string>>;
	readonly results: readonly OfflineReconcileItemResult[];
}

export interface FinancialAppendCheckResult {
	readonly alreadyProcessedIdempotencyKey: boolean;
	readonly invoiceAlreadyPaid: boolean;
	readonly existingLedgerEntryId?: string | undefined;
}

/**
 * Storage port implemented over a tenant-scoped PG18 transaction (`tx`) in production
 * or a real stateful store in 6G unit/integration tests.
 */
export interface OfflineReconcilerStorePort {
	createEntity(params: {
		readonly organizationId: string;
		readonly entityKind: OfflineReconcileEntityKind;
		readonly suggestedEntityId: string;
		readonly payload: Record<string, unknown>;
	}): Promise<{ readonly ok: true; readonly entityId: string } | { readonly ok: false; readonly reasonCode: string }>;

	loadToothChart(organizationId: string, entityId: string): Promise<ToothChartSnapshot>;
	saveToothChart(
		organizationId: string,
		entityId: string,
		merged: MutableToothChartSnapshot,
		meta: { readonly patientId?: string | undefined; readonly visitId?: string | undefined },
	): Promise<void>;

	loadVisitDiary(organizationId: string, entityId: string): Promise<VisitDiarySnapshot>;
	isVisitDiaryLocked?(organizationId: string, entityId: string): Promise<boolean>;
	saveVisitDiary(
		organizationId: string,
		entityId: string,
		merged: MergedVisitDiary,
	): Promise<void>;

	loadPatientSafety(organizationId: string, entityId: string): Promise<PatientClinicalSafetySnapshot>;
	hasOwnStopFactorsColumn?(): Promise<boolean>;
	savePatientSafety(
		organizationId: string,
		entityId: string,
		merged: MergedPatientClinicalSafety,
	): Promise<void>;

	loadTreatmentPlan(
		organizationId: string,
		entityId: string,
		candidateItemIds?: readonly string[],
	): Promise<{ readonly items: readonly TreatmentPlanMergeItem[]; readonly tombstones: readonly string[] }>;
	saveTreatmentPlan(
		organizationId: string,
		entityId: string,
		mergedItems: readonly TreatmentPlanMergeItem[],
	): Promise<void>;

	checkFinancialAppendPreconditions(params: {
		readonly organizationId: string;
		readonly entityKind: "payment" | "refund";
		readonly idempotencyKey: string;
		readonly invoiceId?: string | undefined;
	}): Promise<FinancialAppendCheckResult>;

	appendFinancialLedgerEntry(params: {
		readonly organizationId: string;
		readonly entityKind: "payment" | "refund";
		readonly idempotencyKey: string;
		readonly payloadHash?: string | undefined;
		readonly payload: Record<string, unknown>;
	}): Promise<{ readonly ledgerEntryId: string }>;

	hasActiveTombstone?(
		organizationId: string,
		entityKind: OfflineReconcileEntityKind,
		entityId: string,
	): Promise<boolean>;

	findActiveTombstoneRejection?(params: {
		readonly organizationId: string;
		readonly entityKind: OfflineReconcileEntityKind;
		readonly entityId: string;
		readonly payload: Record<string, unknown>;
	}): Promise<{ readonly quarantineReasonCode: string } | null>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalStringField(record: Record<string, unknown>, key: string): string | undefined {
	const raw = record[key];
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

function readStringArrayField(record: Record<string, unknown>, key: string): readonly string[] | undefined {
	const raw = record[key];
	if (!Array.isArray(raw)) return undefined;
	return raw.filter((item): item is string => typeof item === "string");
}

function extractToothChartFromRecord(source: Record<string, unknown> | undefined): ToothChartSnapshot {
	if (!source) return {};
	const nested = source.teeth;
	const container = isPlainObject(nested) ? nested : source;
	const snapshot: Record<string, Record<string, string | null>> = {};

	for (const [toothKey, rawTooth] of Object.entries(container)) {
		if (!isPlainObject(rawTooth)) continue;
		const facetMap: Record<string, string | null> = {};
		for (const [facetKey, rawVal] of Object.entries(rawTooth)) {
			if (rawVal === null || typeof rawVal === "string") {
				facetMap[facetKey] = rawVal;
			}
		}
		if (Object.keys(facetMap).length > 0) {
			snapshot[toothKey] = facetMap;
		}
	}

	return snapshot;
}

function extractVisitDiaryFromRecord(source: Record<string, unknown> | undefined): VisitDiarySnapshot {
	if (!source) return {};
	return {
		complaints: typeof source.complaints === "string" ? source.complaints : undefined,
		anamnesis: typeof source.anamnesis === "string" ? source.anamnesis : undefined,
		statusLocalis: typeof source.statusLocalis === "string" ? source.statusLocalis : undefined,
		treatmentNotes: typeof source.treatmentNotes === "string" ? source.treatmentNotes : undefined,
		recommendations: typeof source.recommendations === "string" ? source.recommendations : undefined,
	};
}

function extractPatientSafetyFromRecord(
	source: Record<string, unknown> | undefined,
): PatientClinicalSafetySnapshot {
	if (!source) return {};
	return {
		fullName: typeof source.fullName === "string" ? source.fullName : undefined,
		phone: typeof source.phone === "string" ? source.phone : undefined,
		email: typeof source.email === "string" ? source.email : undefined,
		address: typeof source.address === "string" ? source.address : undefined,
		birthDate: typeof source.birthDate === "string" ? source.birthDate : undefined,
		preferredLocale: typeof source.preferredLocale === "string" ? source.preferredLocale : undefined,
		notes: typeof source.notes === "string" ? source.notes : undefined,
		allergies: readStringArrayField(source, "allergies"),
		stopFactors: readStringArrayField(source, "stopFactors"),
	};
}

function extractTreatmentPlanItemsFromRecord(
	source: Record<string, unknown> | undefined,
): readonly TreatmentPlanMergeItem[] {
	if (!source) return [];
	const rawItems = source.items;
	if (!Array.isArray(rawItems)) return [];
	const parsed: TreatmentPlanMergeItem[] = [];

	for (const entry of rawItems) {
		if (!isPlainObject(entry)) continue;
		const id = readOptionalStringField(entry, "id");
		const title = readOptionalStringField(entry, "title");
		const rawPrice = entry.priceKopecks;
		const rawQty = entry.quantity;
		if (!id || !title) continue;
		let priceKopecks: number | bigint;
		if (typeof rawPrice === "bigint") {
			if (rawPrice < 0n) continue;
			priceKopecks = rawPrice;
		} else {
			const parsedPrice = parseStrictFiniteNumber(rawPrice);
			if (parsedPrice === null || !Number.isSafeInteger(parsedPrice) || parsedPrice < 0) {
				continue;
			}
			priceKopecks = parsedPrice;
		}
		const parsedQty = parseStrictFiniteNumber(rawQty);
		if (parsedQty === null || parsedQty <= 0) {
			continue;
		}
		const quantity = parsedQty;

		parsed.push({
			id,
			title,
			priceKopecks,
			quantity,
			...(typeof entry.toothFdi === "string" || entry.toothFdi === null
				? { toothFdi: entry.toothFdi }
				: {}),
			...(typeof entry.serviceCode === "string" || entry.serviceCode === null
				? { serviceCode: entry.serviceCode }
				: {}),
			...(typeof entry.status === "string" ? { status: entry.status } : {}),
			...(typeof entry.notes === "string" || entry.notes === null ? { notes: entry.notes } : {}),
		});
	}

	return parsed;
}

function hasValidUuidV7IdempotencyKey(rawKey: string): boolean {
	const parsed = parseIdempotencyKey(rawKey);
	return isUuidV7(parsed.uuid);
}

export class OfflineMergeReconcilerService {
	private readonly store: OfflineReconcilerStorePort;
	private readonly logger?: SyncLogger | undefined;

	constructor(store: OfflineReconcilerStorePort, logger?: SyncLogger) {
		this.store = store;
		this.logger = logger;
	}

	public async reconcileBatch(
		organizationId: string,
		mutations: readonly OfflineReconcileMutation[],
	): Promise<OfflineReconcileBatchResult> {
		const coordinatorInit = TempIdChainCoordinator.create(mutations);
		if (!coordinatorInit.ok) {
			const cycleSet = new Set(coordinatorInit.cycleMutationIds);
			const results: OfflineReconcileItemResult[] = mutations.map((mut) => ({
				mutationId: mut.mutationId,
				idempotencyKey: mut.idempotencyKey,
				entityKind: mut.entityKind,
				originalEntityId: mut.entityId,
				resolvedEntityId: mut.entityId,
				status: "quarantined",
				quarantineReasonCode: cycleSet.has(mut.mutationId)
					? "TEMP_ID_DEPENDENCY_CYCLE"
					: "BATCH_CONTAINS_DEPENDENCY_CYCLE",
			}));
			this.logger?.warn(
				{ organizationId, cycleMutationIds: coordinatorInit.cycleMutationIds },
				"[OfflineMergeReconciler] Quarantined batch due to temporary ID dependency cycle",
			);
			return this.buildSummary(organizationId, results, new Map());
		}

		const coordinator = coordinatorInit.coordinator;
		const originalEntityIdByMutation = new Map<string, string>(
			mutations.map((m) => [m.mutationId, m.entityId]),
		);
		const resultsByMutationId = new Map<string, OfflineReconcileItemResult>();

		while (true) {
			const nextMut = coordinator.nextReadyMutation();
			if (!nextMut) {
				break;
			}
			const originalEntityId = originalEntityIdByMutation.get(nextMut.mutationId) ?? nextMut.entityId;
			const outcome = await this.processSingleMutation(
				organizationId,
				nextMut,
				originalEntityId,
			);
			resultsByMutationId.set(nextMut.mutationId, outcome);

			if (outcome.status === "quarantined") {
				const blockedIds = coordinator.markQuarantined(
					nextMut.mutationId,
					outcome.quarantineReasonCode,
				);
				if (blockedIds.length > 0) {
					this.logger?.warn(
						{
							organizationId,
							parentMutationId: nextMut.mutationId,
							blockedIds,
							reasonCode: outcome.quarantineReasonCode,
						},
						"[OfflineMergeReconciler] Blocked dependent child mutations after parent quarantine",
					);
				}
			} else {
				coordinator.markResolved(nextMut.mutationId, outcome.resolvedEntityId);
			}
		}

		// Record any blocked_by_parent_quarantine or unresolved-temp items cleanly without dispatching them
		for (const snap of coordinator.getSnapshot()) {
			if (resultsByMutationId.has(snap.mutationId)) {
				continue;
			}
			const originalEntityId = originalEntityIdByMutation.get(snap.mutationId) ?? snap.entityId;
			if (snap.status === "blocked_by_parent_quarantine") {
				resultsByMutationId.set(snap.mutationId, {
					mutationId: snap.mutationId,
					idempotencyKey: snap.idempotencyKey,
					entityKind: snap.entityKind,
					originalEntityId,
					resolvedEntityId: snap.entityId,
					status: "blocked_by_parent_quarantine",
					quarantineReasonCode: snap.quarantineReason ?? "PARENT_MUTATION_QUARANTINED",
					...(snap.blockedByMutationId ? { blockedByMutationId: snap.blockedByMutationId } : {}),
					...(snap.blockedByTempId ? { blockedByTempId: snap.blockedByTempId } : {}),
				});
			} else {
				resultsByMutationId.set(snap.mutationId, {
					mutationId: snap.mutationId,
					idempotencyKey: snap.idempotencyKey,
					entityKind: snap.entityKind,
					originalEntityId,
					resolvedEntityId: snap.entityId,
					status: "quarantined",
					quarantineReasonCode: "UNRESOLVED_PARENT_TEMP_ID",
				});
			}
		}

		const orderedResults: OfflineReconcileItemResult[] = [];
		for (const snap of coordinator.getSnapshot()) {
			const res = resultsByMutationId.get(snap.mutationId);
			if (res) {
				orderedResults.push(res);
			}
		}

		return this.buildSummary(organizationId, orderedResults, coordinator.getResolvedIdMap());
	}

	private async processSingleMutation(
		organizationId: string,
		mutation: OfflineReconcileMutation,
		originalEntityId: string,
	): Promise<OfflineReconcileItemResult> {
		// 0. Strict Tenant Boundary check: never allow cross-tenant payload spoofing
		const payloadOrgId = readOptionalStringField(mutation.payload, "organizationId");
		if (!SyncSecurityEnforcer.enforceTenantBoundary(organizationId, payloadOrgId)) {
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				entityKind: mutation.entityKind,
				originalEntityId,
				resolvedEntityId: mutation.entityId,
				status: "quarantined",
				quarantineReasonCode: "TENANT_BOUNDARY_VIOLATION",
			};
		}

		// 0.5. Tombstone Guard: reuse canonical store rejection (entity + parent patient/composite + parent visit)
		if (mutation.action !== "delete") {
			if (typeof this.store.findActiveTombstoneRejection === "function") {
				const rejection = await this.store.findActiveTombstoneRejection({
					organizationId,
					entityKind: mutation.entityKind,
					entityId: mutation.entityId,
					payload: mutation.payload,
				});
				if (rejection) {
					return {
						mutationId: mutation.mutationId,
						idempotencyKey: mutation.idempotencyKey,
						entityKind: mutation.entityKind,
						originalEntityId,
						resolvedEntityId: mutation.entityId,
						status: "quarantined",
						quarantineReasonCode: rejection.quarantineReasonCode,
					};
				}
			} else if (typeof this.store.hasActiveTombstone === "function") {
				const isTombstoned = await this.store.hasActiveTombstone(
					organizationId,
					mutation.entityKind,
					mutation.entityId,
				);
				if (isTombstoned) {
					return {
						mutationId: mutation.mutationId,
						idempotencyKey: mutation.idempotencyKey,
						entityKind: mutation.entityKind,
						originalEntityId,
						resolvedEntityId: mutation.entityId,
						status: "quarantined",
						quarantineReasonCode: "ENTITY_DELETED_TOMBSTONE",
					};
				}
				const payloadPatientId = readOptionalStringField(mutation.payload, "patientId");
				const compositePatientId =
					mutation.entityKind === "odontogram_state"
						? mutation.entityId.split(":")[0]?.trim() || undefined
						: undefined;
				const resolvedPatientId = payloadPatientId ?? compositePatientId;
				if (mutation.entityKind !== "patient" && resolvedPatientId) {
					const isParentPatientDeleted = await this.store.hasActiveTombstone(
						organizationId,
						"patient",
						resolvedPatientId,
					);
					if (isParentPatientDeleted) {
						return {
							mutationId: mutation.mutationId,
							idempotencyKey: mutation.idempotencyKey,
							entityKind: mutation.entityKind,
							originalEntityId,
							resolvedEntityId: mutation.entityId,
							status: "quarantined",
							quarantineReasonCode: "ENTITY_DELETED_TOMBSTONE",
						};
					}
				}
				const payloadVisitId = readOptionalStringField(mutation.payload, "visitId");
				if (mutation.entityKind !== "visit" && payloadVisitId) {
					const isParentVisitDeleted = await this.store.hasActiveTombstone(
						organizationId,
						"visit",
						payloadVisitId,
					);
					if (isParentVisitDeleted) {
						return {
							mutationId: mutation.mutationId,
							idempotencyKey: mutation.idempotencyKey,
							entityKind: mutation.entityKind,
							originalEntityId,
							resolvedEntityId: mutation.entityId,
							status: "quarantined",
							quarantineReasonCode: "ENTITY_DELETED_TOMBSTONE",
						};
					}
				}
			}
		}

		// 1. Financial ledger invariant: payments & refunds are strictly append-only by UUIDv7 Idempotency-Key
		if (mutation.entityKind === "payment" || mutation.entityKind === "refund") {
			return await this.reconcileFinancialAppend(
				organizationId,
				mutation.entityKind,
				mutation,
				originalEntityId,
			);
		}

		// 2. New entity creation with temporary ID or create action
		const isCreateAction: boolean =
			mutation.action === "create" || isTempOfflineId(mutation.entityId);
		if (isCreateAction) {
			const created = await this.store.createEntity({
				organizationId,
				entityKind: mutation.entityKind,
				suggestedEntityId: isTempOfflineId(mutation.entityId)
					? generateUuidV7()
					: mutation.entityId,
				payload: mutation.payload,
			});
			if (!created.ok) {
				return {
					mutationId: mutation.mutationId,
					idempotencyKey: mutation.idempotencyKey,
					entityKind: mutation.entityKind,
					originalEntityId,
					resolvedEntityId: mutation.entityId,
					status: "quarantined",
					quarantineReasonCode: created.reasonCode,
				};
			}
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				entityKind: mutation.entityKind,
				originalEntityId,
				resolvedEntityId: created.entityId,
				status: "applied",
				mergedSnapshot: { ...mutation.payload, id: created.entityId },
			};
		}

		// 3. Per-Tooth & Per-Facet 3-Way Merge
		if (mutation.entityKind === "odontogram_state") {
			const serverChart = await this.store.loadToothChart(organizationId, mutation.entityId);
			const baseChart = extractToothChartFromRecord(mutation.baseSnapshot);
			const localChart = extractToothChartFromRecord(mutation.payload);

			const mergeResult = mergeToothChartThreeWay({
				base: baseChart,
				local: localChart,
				server: serverChart,
			});

			await this.store.saveToothChart(organizationId, mutation.entityId, mergeResult.merged, {
				patientId: readOptionalStringField(mutation.payload, "patientId"),
				visitId: readOptionalStringField(mutation.payload, "visitId"),
			});

			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				entityKind: mutation.entityKind,
				originalEntityId,
				resolvedEntityId: mutation.entityId,
				status: mergeResult.hasConflicts ? "conflict_requires_review" : "merged",
				toothAutoMerged: mergeResult.autoMerged,
				toothConflicts: mergeResult.conflicts,
				mergedSnapshot: { teeth: mergeResult.merged },
			};
		}

		// 4. Visit Diary Per-Section 3-Way Merge (with signed/locked guard matching B413 contract)
		if (mutation.entityKind === "visit" || mutation.entityKind === "visit_diary") {
			if (typeof this.store.isVisitDiaryLocked === "function") {
				const isLocked = await this.store.isVisitDiaryLocked(organizationId, mutation.entityId);
				if (isLocked) {
					return {
						mutationId: mutation.mutationId,
						idempotencyKey: mutation.idempotencyKey,
						entityKind: mutation.entityKind,
						originalEntityId,
						resolvedEntityId: mutation.entityId,
						status: "quarantined",
						quarantineReasonCode: "VISIT_SIGNED_LOCKED",
					};
				}
			}

			const serverDiary = await this.store.loadVisitDiary(organizationId, mutation.entityId);
			const baseDiary = extractVisitDiaryFromRecord(mutation.baseSnapshot);
			const localDiary = extractVisitDiaryFromRecord(mutation.payload);

			const mergeResult = mergeVisitDiaryThreeWay({
				base: baseDiary,
				local: localDiary,
				server: serverDiary,
				nowLabel: mutation.clientTimestampLabel,
			});

			try {
				await this.store.saveVisitDiary(organizationId, mutation.entityId, mergeResult.merged);
			} catch (err: unknown) {
				if (err instanceof Error && err.message === "VISIT_SIGNED_LOCKED") {
					return {
						mutationId: mutation.mutationId,
						idempotencyKey: mutation.idempotencyKey,
						entityKind: mutation.entityKind,
						originalEntityId,
						resolvedEntityId: mutation.entityId,
						status: "quarantined",
						quarantineReasonCode: "VISIT_SIGNED_LOCKED",
					};
				}
				throw err;
			}

			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				entityKind: mutation.entityKind,
				originalEntityId,
				resolvedEntityId: mutation.entityId,
				status: mergeResult.hasConflicts ? "conflict_requires_review" : "merged",
				diaryAutoMerged: mergeResult.autoMerged,
				diaryConflicts: mergeResult.conflicts,
				mergedSnapshot: { ...mergeResult.merged },
			};
		}

		// 5. Patient Clinical Safety 3-Way Merge (Grow-Only Set UNION on allergies & stopFactors)
		if (mutation.entityKind === "patient") {
			const serverPatient = await this.store.loadPatientSafety(organizationId, mutation.entityId);
			const basePatient = extractPatientSafetyFromRecord(mutation.baseSnapshot);
			const localPatient = extractPatientSafetyFromRecord(mutation.payload);

			const mergeResult = mergePatientClinicalSafetyThreeWay({
				base: basePatient,
				local: localPatient,
				server: serverPatient,
			});

			await this.store.savePatientSafety(organizationId, mutation.entityId, mergeResult.merged);

			const supportsStopFactors =
				typeof this.store.hasOwnStopFactorsColumn === "function"
					? await this.store.hasOwnStopFactorsColumn()
					: true;

			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				entityKind: mutation.entityKind,
				originalEntityId,
				resolvedEntityId: mutation.entityId,
				status: mergeResult.hasConflicts ? "conflict_requires_review" : "merged",
				patientConflicts: mergeResult.conflicts,
				preservedAllergies: mergeResult.preservedAllergiesFromUnion,
				...(supportsStopFactors
					? { preservedStopFactors: mergeResult.preservedStopFactorsFromUnion }
					: {}),
				mergedSnapshot: {
					...mergeResult.merged,
					...(supportsStopFactors ? {} : { stopFactors: undefined }),
				},
			};
		}

		// 6. Treatment Plan OR-Set 3-Way Merge with tombstones
		if (mutation.entityKind === "treatment_plan") {
			const baseItems = extractTreatmentPlanItemsFromRecord(mutation.baseSnapshot);
			const localItems = extractTreatmentPlanItemsFromRecord(mutation.payload);
			const candidateItemIds = Array.from(
				new Set([...baseItems.map((i) => i.id), ...localItems.map((i) => i.id)]),
			);
			const serverPlan = await this.store.loadTreatmentPlan(
				organizationId,
				mutation.entityId,
				candidateItemIds,
			);

			const mergeResult = mergeTreatmentPlanItemsThreeWay({
				base: baseItems,
				local: localItems,
				server: serverPlan.items,
				tombstones: serverPlan.tombstones,
			});

			await this.store.saveTreatmentPlan(organizationId, mutation.entityId, mergeResult.merged);

			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				entityKind: mutation.entityKind,
				originalEntityId,
				resolvedEntityId: mutation.entityId,
				status: mergeResult.hasConflicts ? "conflict_requires_review" : "merged",
				treatmentPlanConflicts: mergeResult.conflicts,
				mergedSnapshot: { items: mergeResult.merged },
			};
		}

		// Non-create mutations for unsupported update kinds must not fall through to createEntity(onConflictDoNothing)
		if (mutation.entityKind !== "patient_invoice") {
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				entityKind: mutation.entityKind,
				originalEntityId,
				resolvedEntityId: mutation.entityId,
				status: "quarantined",
				quarantineReasonCode: `UNSUPPORTED_RECONCILE_UPDATE_${mutation.entityKind.toUpperCase()}`,
			};
		}

		// Default: invoice update (strictly guarded inside PgOfflineReconcilerStore)
		const applied = await this.store.createEntity({
			organizationId,
			entityKind: mutation.entityKind,
			suggestedEntityId: mutation.entityId,
			payload: mutation.payload,
		});
		if (!applied.ok) {
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				entityKind: mutation.entityKind,
				originalEntityId,
				resolvedEntityId: mutation.entityId,
				status: "quarantined",
				quarantineReasonCode: applied.reasonCode,
			};
		}
		return {
			mutationId: mutation.mutationId,
			idempotencyKey: mutation.idempotencyKey,
			entityKind: mutation.entityKind,
			originalEntityId,
			resolvedEntityId: applied.entityId,
			status: "applied",
			mergedSnapshot: { ...mutation.payload, id: applied.entityId },
		};
	}

	private async reconcileFinancialAppend(
		organizationId: string,
		financialKind: "payment" | "refund",
		mutation: OfflineReconcileMutation,
		originalEntityId: string,
	): Promise<OfflineReconcileItemResult> {
		const action: TempChainMutationAction = mutation.action;
		if (action !== "create") {
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				entityKind: financialKind,
				originalEntityId,
				resolvedEntityId: mutation.entityId,
				status: "quarantined",
				quarantineReasonCode: "FINANCIAL_OVERWRITE_FORBIDDEN",
			};
		}

		if (!hasValidUuidV7IdempotencyKey(mutation.idempotencyKey)) {
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				entityKind: financialKind,
				originalEntityId,
				resolvedEntityId: mutation.entityId,
				status: "quarantined",
				quarantineReasonCode: "INVALID_UUIDV7_IDEMPOTENCY_KEY",
			};
		}

		const invoiceId = readOptionalStringField(mutation.payload, "invoiceId");
		const parentPaymentId = readOptionalStringField(mutation.payload, "parentPaymentId");
		const isRefundPayload =
			financialKind === "refund" ||
			mutation.payload.isRefund === true ||
			mutation.payload.action === "refund" ||
			mutation.payload.status === "refunded";
		if (
			isRefundPayload &&
			!(parentPaymentId && isValidUuid(parentPaymentId)) &&
			!(invoiceId && isValidUuid(invoiceId))
		) {
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				entityKind: financialKind,
				originalEntityId,
				resolvedEntityId: mutation.entityId,
				status: "quarantined",
				quarantineReasonCode: "REFUND_REFERENCE_REQUIRED",
			};
		}

		const check = await this.store.checkFinancialAppendPreconditions({
			organizationId,
			entityKind: financialKind,
			idempotencyKey: mutation.idempotencyKey,
			invoiceId,
		});

		if (check.alreadyProcessedIdempotencyKey) {
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				entityKind: financialKind,
				originalEntityId,
				resolvedEntityId: check.existingLedgerEntryId ?? mutation.entityId,
				status: "quarantined",
				quarantineReasonCode: "DUPLICATE_FINANCIAL_IDEMPOTENCY_KEY",
			};
		}

		if (financialKind === "payment" && check.invoiceAlreadyPaid) {
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				entityKind: financialKind,
				originalEntityId,
				resolvedEntityId: mutation.entityId,
				status: "quarantined",
				quarantineReasonCode: "INVOICE_ALREADY_PAID",
			};
		}

		const effectivePayloadHash = mutation.payloadHash ?? computePayloadHash(mutation.payload);
		let appended: { readonly ledgerEntryId: string };
		try {
			appended = await this.store.appendFinancialLedgerEntry({
				organizationId,
				entityKind: financialKind,
				idempotencyKey: mutation.idempotencyKey,
				payloadHash: effectivePayloadHash,
				payload: mutation.payload,
			});
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "";
			if (
				msg === "REFUND_REFERENCE_REQUIRED" ||
				msg === "REFUND_PARENT_PAYMENT_NOT_FOUND" ||
				msg === "REFUND_EXCEEDS_ORIGINAL_PAYMENT" ||
				msg === "INVALID_AMOUNT_KOPECKS" ||
				msg === "MISSING_AMOUNT_KOPECKS" ||
				msg.startsWith("INVALID_PAYMENT_METHOD:") ||
				msg.startsWith("CASHBOX_SYNC_REJECTED:")
			) {
				const reasonCode = msg.split(":")[0] || "FINANCIAL_LEDGER_REJECTED";
				return {
					mutationId: mutation.mutationId,
					idempotencyKey: mutation.idempotencyKey,
					entityKind: financialKind,
					originalEntityId,
					resolvedEntityId: mutation.entityId,
					status: "quarantined",
					quarantineReasonCode: reasonCode,
				};
			}
			throw err;
		}

		return {
			mutationId: mutation.mutationId,
			idempotencyKey: mutation.idempotencyKey,
			entityKind: financialKind,
			originalEntityId,
			resolvedEntityId: appended.ledgerEntryId,
			status: "applied",
			mergedSnapshot: { ...mutation.payload, id: appended.ledgerEntryId },
		};
	}

	private buildSummary(
		organizationId: string,
		results: readonly OfflineReconcileItemResult[],
		resolvedTempIdMap: ReadonlyMap<string, string>,
	): OfflineReconcileBatchResult {
		let appliedCount = 0;
		let mergedCount = 0;
		let conflictReviewCount = 0;
		let quarantinedCount = 0;
		let blockedCount = 0;

		for (const item of results) {
			if (item.status === "applied") appliedCount++;
			else if (item.status === "merged") mergedCount++;
			else if (item.status === "conflict_requires_review") conflictReviewCount++;
			else if (item.status === "quarantined") quarantinedCount++;
			else if (item.status === "blocked_by_parent_quarantine") blockedCount++;
		}

		const resolvedTempIds: Record<string, string> = {};
		for (const [tmp, real] of resolvedTempIdMap.entries()) {
			resolvedTempIds[tmp] = real;
		}

		return {
			organizationId,
			processedCount: results.length,
			appliedCount,
			mergedCount,
			conflictReviewCount,
			quarantinedCount,
			blockedCount,
			resolvedTempIds,
			results,
		};
	}
}
