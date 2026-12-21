import {
	TempIdChainCoordinator,
	generateUuidV7,
	isTempOfflineId,
	syncPushBatchRequestSchema,
	type FieldConflictDetail,
	type SyncMutationEnvelope,
	type SyncMutationResult,
	type SyncMutationStatus,
	type SyncPushBatchRequest,
	type SyncPushBatchResponse,
	type TempIdLinkedMutation,
} from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { withSavepoint, withTenantWriteCtx } from "../../../db/rls.js";
import { syncChangeLog } from "../../../db/schema.js";
import { TaskQueueService } from "../../tasks/TaskQueueService.js";
import {
	OfflineMergeReconcilerService,
	type OfflineReconcileEntityKind,
} from "../offlineMergeReconcilerService.js";
import { PgOfflineReconcilerStore } from "../pgOfflineReconcilerStore.js";
import { SyncEntityHandlers } from "./syncEntityHandlers.js";
import { SyncQueueManager } from "./syncQueueManager.js";
import { SyncSecurityEnforcer } from "./syncSecurityEnforcer.js";
import { SyncStreamTransport } from "./syncStreamTransport.js";
import { defaultOutboxUpcasterRegistry } from "../outboxUpcasterRegistry.js";
import type { SyncProcessOptions, SyncPullOptions, SyncPullResult } from "./types.js";

function mapToReconcileEntityKind(kind: string): OfflineReconcileEntityKind | null {
	if (kind === "odontogram_state" || kind === "tooth_state") return "odontogram_state";
	if (kind === "visit_diary") return "visit_diary";
	if (kind === "visit") return "visit";
	if (kind === "patient") return "patient";
	return null;
}

function batchHasTempOfflineIds(mutations: readonly SyncMutationEnvelope[]): boolean {
	for (const mut of mutations) {
		if (isTempOfflineId(mut.entityId)) return true;
		for (const val of Object.values(mut.payload)) {
			if (isTempOfflineId(val)) return true;
		}
	}
	return false;
}

interface InternalMutationExecOptions {
	preVerifiedHash?: string | undefined;
	originalEntityId?: string | undefined;
}

export * from "./types.js";
export * from "./constants.js";
export * from "./syncConflictResolver.js";
export * from "./syncStreamTransport.js";
export * from "./syncSecurityEnforcer.js";
export * from "./syncQueueManager.js";
export * from "./syncEntityHandlers.js";

/**
 * Master Gateway Coordinator for distributed clinic synchronization,
 * CRDT conflict resolution, double-spending prevention, and offline replication.
 */
export class SyncGatewayService {
	/**
	 * Ensures database tables for synchronization and vector clocks exist.
	 */
	public static async ensureSyncTablesExist(): Promise<void> {
		await SyncQueueManager.ensureSyncTablesExist();
	}

	/**
	 * Processes a batch of synchronization mutations from an offline client queue.
	 * Enforces idempotency (UUID + payload hash), double-spending protection for finances,
	 * and deterministic field-level CRDT conflict resolution for clinical records.
	 */
	public static async processPushBatch(
		organizationId: string,
		request: SyncPushBatchRequest,
		authorUserId?: string,
		options?: SyncProcessOptions,
	): Promise<SyncPushBatchResponse> {
		const logger = options?.logger;
		if (logger) {
			logger.info(
				{
					syncBatchId: request.syncBatchId,
					clientId: request.clientId,
					mutationsCount: request.mutations.length,
					organizationId,
				},
				`[SyncGateway] Processing push batch: ${request.mutations.length} mutations`,
			);
		}

		const executeInTx = async (tx: TenantDb): Promise<SyncPushBatchResponse> => {
			const results: SyncMutationResult[] = [];
			let appliedCount = 0;
			let duplicateCount = 0;
			let mergedCount = 0;
			let rejectedCount = 0;
			let resolvedTempIds: Record<string, string> | undefined;

			const nowIso = new Date().toISOString();

			const recordOutcome = (mutation: SyncMutationEnvelope, mutationResult: SyncMutationResult): void => {
				results.push(mutationResult);
				if (mutationResult.status === "applied") {
					appliedCount++;
					logger?.info(
						{
							mutationId: mutation.mutationId,
							entityKind: mutation.entityKind,
							entityId: mutation.entityId,
							action: mutation.action,
						},
						`[SyncGateway] Mutation applied: ${mutation.entityKind}/${mutation.entityId}`,
					);
				} else if (mutationResult.status === "duplicate") {
					duplicateCount++;
					logger?.info(
						{
							mutationId: mutation.mutationId,
							idempotencyKey: mutation.idempotencyKey,
						},
						`[SyncGateway] Duplicate mutation ignored: ${mutation.idempotencyKey}`,
					);
				} else if (
					mutationResult.status === "merged" ||
					mutationResult.status === "conflict_resolved"
				) {
					mergedCount++;
					logger?.info(
						{
							mutationId: mutation.mutationId,
							entityKind: mutation.entityKind,
							status: mutationResult.status,
						},
						`[SyncGateway] CRDT conflict merged/resolved: ${mutation.entityKind}/${mutation.entityId}`,
					);
				} else if (
					mutationResult.status === "rejected" ||
					mutationResult.status === "quarantined"
				) {
					rejectedCount++;
					logger?.warn(
						{
							mutationId: mutation.mutationId,
							status: mutationResult.status,
							error: mutationResult.error,
						},
						`[SyncGateway] Mutation ${mutationResult.status}: ${mutationResult.error}`,
					);
				}
			};

			if (batchHasTempOfflineIds(request.mutations)) {
				// Pre-verify payload hashes on original client envelopes BEFORE TempIdChainCoordinator rewrites tmp_* FKs
				const preVerifiedHashes = new Map<string, string>();
				const integrityFailures = new Map<string, string>();
				const originalById = new Map<string, SyncMutationEnvelope>();

				for (const mut of request.mutations) {
					originalById.set(mut.mutationId, mut);
					const check = SyncSecurityEnforcer.validateMutationIntegrity(mut);
					if (check.isValid) {
						preVerifiedHashes.set(mut.mutationId, check.calculatedHash);
					} else {
						integrityFailures.set(mut.mutationId, check.error ?? "Invalid mutation payload hash");
					}
				}

				type ChainNode = TempIdLinkedMutation<Record<string, unknown>> & {
					readonly envelope: SyncMutationEnvelope;
				};
				const chainNodes: ChainNode[] = request.mutations.map((mut) => ({
					mutationId: mut.mutationId,
					entityKind: mut.entityKind,
					entityId: mut.entityId,
					action: mut.action,
					payload: mut.payload,
					envelope: mut,
				}));

				const coordinatorInit = TempIdChainCoordinator.create(chainNodes);
				if (!coordinatorInit.ok) {
					const cycleSet = new Set(coordinatorInit.cycleMutationIds);
					for (const mut of request.mutations) {
						recordOutcome(mut, {
							mutationId: mut.mutationId,
							idempotencyKey: mut.idempotencyKey,
							status: "quarantined",
							entityKind: mut.entityKind,
							entityId: mut.entityId,
							appliedAt: nowIso,
							quarantineReasonCode: cycleSet.has(mut.mutationId)
								? "TEMP_ID_DEPENDENCY_CYCLE"
								: "BATCH_CONTAINS_DEPENDENCY_CYCLE",
							error: "Temporary ID dependency cycle detected in offline sync batch",
						});
					}
				} else {
					const coordinator = coordinatorInit.coordinator;
					const processedMutationIds = new Set<string>();

					while (true) {
						const readyNode = coordinator.nextReadyMutation();
						if (!readyNode) break;
						processedMutationIds.add(readyNode.mutationId);

						const originalMut = originalById.get(readyNode.mutationId) ?? readyNode.envelope;
						const preCheckErr = integrityFailures.get(readyNode.mutationId);
						if (preCheckErr) {
							coordinator.markQuarantined(readyNode.mutationId, preCheckErr);
							recordOutcome(originalMut, {
								mutationId: originalMut.mutationId,
								idempotencyKey: originalMut.idempotencyKey,
								status: "rejected",
								entityKind: originalMut.entityKind,
								entityId: originalMut.entityId,
								appliedAt: nowIso,
								error: preCheckErr,
							});
							continue;
						}

						const isCreatingTemp =
							(readyNode.action === "create" || readyNode.action === "upsert") &&
							isTempOfflineId(readyNode.entityId);
						const serverAssignedEntityId = isCreatingTemp ? generateUuidV7() : readyNode.entityId;
						const rewrittenEnvelope: SyncMutationEnvelope = {
							...originalMut,
							entityId: serverAssignedEntityId,
							payload: readyNode.payload,
						};

						try {
							const mutationResult = await withSavepoint(tx, (spTx) =>
								this.processSingleMutation(
									spTx,
									organizationId,
									rewrittenEnvelope,
									request.clientId,
									authorUserId,
									logger,
									{
										preVerifiedHash: preVerifiedHashes.get(readyNode.mutationId),
										originalEntityId: originalMut.entityId,
									},
								),
							);

							if (
								mutationResult.status === "rejected" ||
								mutationResult.status === "quarantined"
							) {
								coordinator.markQuarantined(
									readyNode.mutationId,
									mutationResult.quarantineReasonCode ?? mutationResult.error,
								);
							} else {
								const entityRecId =
									mutationResult.resolvedEntityId ??
									(typeof mutationResult.currentServerEntity?.id === "string"
										? mutationResult.currentServerEntity.id
										: serverAssignedEntityId);
								coordinator.markResolved(readyNode.mutationId, entityRecId);
							}
							recordOutcome(originalMut, mutationResult);
						} catch (err: unknown) {
							const errorMessage =
								err instanceof Error ? err.message : "Unknown sync mutation error";
							coordinator.markQuarantined(readyNode.mutationId, errorMessage);
							logger?.error(
								{ mutationId: originalMut.mutationId, error: errorMessage },
								`[SyncGateway] Mutation error: ${errorMessage}`,
							);
							recordOutcome(originalMut, {
								mutationId: originalMut.mutationId,
								idempotencyKey: originalMut.idempotencyKey,
								status: "rejected",
								entityKind: originalMut.entityKind,
								entityId: originalMut.entityId,
								appliedAt: nowIso,
								error: errorMessage,
							});
						}
					}

					// Emit explicit quarantined outcomes for any descendants blocked by a failed parent
					for (const snap of coordinator.getSnapshot()) {
						if (processedMutationIds.has(snap.mutationId)) continue;
						const originalMut = originalById.get(snap.mutationId) ?? snap.envelope;
						recordOutcome(originalMut, {
							mutationId: originalMut.mutationId,
							idempotencyKey: originalMut.idempotencyKey,
							status: "quarantined",
							entityKind: originalMut.entityKind,
							entityId: originalMut.entityId,
							appliedAt: nowIso,
							quarantineReasonCode:
								snap.status === "blocked_by_parent_quarantine"
									? "BLOCKED_BY_PARENT_QUARANTINE"
									: "UNRESOLVED_PARENT_TEMP_ID",
							error:
								snap.quarantineReason ??
								`Blocked by quarantined parent temporary ID (${snap.blockedByTempId ?? "unknown"})`,
						});
					}

					const resolvedMap = coordinator.getResolvedIdMap();
					if (resolvedMap.size > 0) {
						resolvedTempIds = Object.fromEntries(resolvedMap.entries());
					}
				}
			} else {
				for (const mutation of request.mutations) {
					try {
						const mutationResult = await withSavepoint(tx, (spTx) =>
							this.processSingleMutation(
								spTx,
								organizationId,
								mutation,
								request.clientId,
								authorUserId,
								logger,
							),
						);
						recordOutcome(mutation, mutationResult);
					} catch (err: unknown) {
						const errorMessage =
							err instanceof Error ? err.message : "Unknown sync mutation error";
						rejectedCount++;
						logger?.error(
							{ mutationId: mutation.mutationId, error: errorMessage },
							`[SyncGateway] Mutation error: ${errorMessage}`,
						);
						results.push({
							mutationId: mutation.mutationId,
							idempotencyKey: mutation.idempotencyKey,
							status: "rejected",
							entityKind: mutation.entityKind,
							entityId: mutation.entityId,
							appliedAt: nowIso,
							error: errorMessage,
						});
					}
				}
			}

			// HYB-05: Record client device watermark after batch write so sync_change_log pruning knows active floor
			if (request.clientId && (appliedCount > 0 || mergedCount > 0)) {
				await withSavepoint(tx, async (spTx) => {
					const [seqRow] = await spTx
						.select({
							maxSeq: sql<string>`COALESCE(MAX(${syncChangeLog.seqId}), 0)::text`,
						})
						.from(syncChangeLog)
						.where(eq(syncChangeLog.organizationId, organizationId));
					const parsedMaxSeq = Number.parseInt(seqRow?.maxSeq ?? "0", 10);
					await SyncQueueManager.upsertDeviceWatermark({
						tx: spTx,
						organizationId,
						clientId: request.clientId,
						lastSyncedSeqId: Number.isFinite(parsedMaxSeq) && parsedMaxSeq >= 0 ? parsedMaxSeq : 0,
					});
				});
			}

			if (logger) {
				logger.info(
					{
						syncBatchId: request.syncBatchId,
						appliedCount,
						duplicateCount,
						mergedCount,
						rejectedCount,
					},
					`[SyncGateway] Push batch complete: ${appliedCount} applied, ${mergedCount} merged, ${duplicateCount} dup, ${rejectedCount} rejected`,
				);
			}

			return {
				syncBatchId: request.syncBatchId,
				processedCount: request.mutations.length,
				appliedCount,
				duplicateCount,
				mergedCount,
				rejectedCount,
				...(resolvedTempIds ? { resolvedTempIds } : {}),
				results,
				serverTime: nowIso,
			};
		};

		if (options?.tx) {
			return await executeInTx(options.tx);
		}
		return await withTenantWriteCtx(organizationId, executeInTx);
	}

	/**
	 * Processes an individual mutation envelope within the organization's tenant context.
	 */
	public static async processSingleMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
		logger?: SyncProcessOptions["logger"],
		internalOpts?: InternalMutationExecOptions,
	): Promise<SyncMutationResult> {
		const nowIso = new Date().toISOString();

		// 1. Data Integrity Check: Verify payload hash matches canonical serialized payload
		let calculatedHash: string;
		if (internalOpts?.preVerifiedHash) {
			calculatedHash = internalOpts.preVerifiedHash;
		} else {
			const integrityCheck = SyncSecurityEnforcer.validateMutationIntegrity(mutation);
			if (!integrityCheck.isValid) {
				return {
					mutationId: mutation.mutationId,
					idempotencyKey: mutation.idempotencyKey,
					status: "rejected",
					entityKind: mutation.entityKind,
					entityId: internalOpts?.originalEntityId ?? mutation.entityId,
					appliedAt: nowIso,
					error: integrityCheck.error,
				};
			}
			calculatedHash = integrityCheck.calculatedHash;
		}

		// 1a. Tenant Boundary Check: Guarantee zero cross-tenant contamination
		const payloadOrgId =
			mutation.payload &&
			typeof mutation.payload === "object" &&
			"organizationId" in mutation.payload &&
			mutation.payload.organizationId !== undefined
				? String(mutation.payload.organizationId)
				: undefined;

		if (!SyncSecurityEnforcer.enforceTenantBoundary(organizationId, payloadOrgId)) {
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				status: "rejected",
				entityKind: mutation.entityKind,
				entityId: internalOpts?.originalEntityId ?? mutation.entityId,
				appliedAt: nowIso,
				quarantineReasonCode: "TENANT_BOUNDARY_VIOLATION",
				error: `Tenant boundary violation: payload organizationId (${payloadOrgId}) does not match authenticated tenant (${organizationId})`,
			};
		}

		// 2. Idempotency Check: Look for previous processing of this exact idempotency key
		const cachedResult = await SyncQueueManager.checkIdempotency({
			tx,
			organizationId,
			mutation,
			calculatedHash,
			nowIso,
		});

		if (cachedResult) {
			return cachedResult;
		}

		// 2.5 Outbox Schema Evolution Upcaster (BE-01): runs AFTER integrity hash check
		// and BEFORE strict entity dispatch so legacy v1 tablets survive overnight server upgrades.
		let effectiveMutation: SyncMutationEnvelope = mutation;
		let upcastedFromVersion: number | undefined;
		let upcastedToVersion: number | undefined;

		if (mutation.action !== "delete") {
			const upcastOutcome = defaultOutboxUpcasterRegistry.upcastMutationEnvelope(mutation);
			if (!upcastOutcome.ok) {
				logger?.warn(
					{
						mutationId: mutation.mutationId,
						entityKind: mutation.entityKind,
						errorCode: upcastOutcome.errorCode,
						failedAtVersion: upcastOutcome.failedAtVersion,
					},
					`[SyncGateway] Outbox mutation quarantined by schema upcaster: ${upcastOutcome.errorMessage}`,
				);
				return {
					mutationId: mutation.mutationId,
					idempotencyKey: mutation.idempotencyKey,
					status: "quarantined",
					entityKind: mutation.entityKind,
					entityId: mutation.entityId,
					appliedAt: nowIso,
					quarantineReasonCode: upcastOutcome.errorCode,
					error: upcastOutcome.errorMessage,
				};
			}
			effectiveMutation = upcastOutcome.mutation;
			if (upcastOutcome.appliedSteps.length > 0) {
				upcastedFromVersion = upcastOutcome.fromVersion;
				upcastedToVersion = upcastOutcome.toVersion;
			}
		}

		// 2a. Tombstone Guard: Never silently resurrect deleted/archived entities or children of deleted patients/visits
		if (mutation.action !== "delete") {
			const entityTombstone = await SyncQueueManager.findActiveTombstone({
				tx,
				organizationId,
				entityKind: mutation.entityKind,
				entityId: mutation.entityId,
			});
			if (entityTombstone) {
				return {
					mutationId: mutation.mutationId,
					idempotencyKey: mutation.idempotencyKey,
					status: "rejected",
					entityKind: mutation.entityKind,
					entityId: internalOpts?.originalEntityId ?? mutation.entityId,
					appliedAt: nowIso,
					quarantineReasonCode: "ENTITY_DELETED_TOMBSTONE",
					error: `Tombstone guard: ${mutation.entityKind} ${mutation.entityId} was deleted on server and cannot be resurrected`,
				};
			}

			const mutationKindStr: string = mutation.entityKind;
			const payloadPatientId =
				mutation.payload &&
				typeof mutation.payload === "object" &&
				"patientId" in mutation.payload &&
				typeof mutation.payload.patientId === "string"
					? mutation.payload.patientId
					: mutationKindStr === "odontogram_state" || mutationKindStr === "tooth_state"
						? mutation.entityId
						: null;
			if (mutation.entityKind !== "patient" && payloadPatientId) {
				const patientTombstone = await SyncQueueManager.findActiveTombstone({
					tx,
					organizationId,
					entityKind: "patient",
					entityId: payloadPatientId,
				});
				if (patientTombstone) {
					return {
						mutationId: mutation.mutationId,
						idempotencyKey: mutation.idempotencyKey,
						status: "rejected",
						entityKind: mutation.entityKind,
						entityId: internalOpts?.originalEntityId ?? mutation.entityId,
						appliedAt: nowIso,
						quarantineReasonCode: "ENTITY_DELETED_TOMBSTONE",
						error: `Tombstone guard: patient ${payloadPatientId} was deleted on server; child mutation rejected`,
					};
				}
			}

			const payloadVisitId =
				mutation.entityKind === "visit_diary" &&
				mutation.payload &&
				typeof mutation.payload === "object" &&
				"visitId" in mutation.payload &&
				typeof mutation.payload.visitId === "string"
					? mutation.payload.visitId
					: null;
			if (payloadVisitId) {
				const visitTombstone = await SyncQueueManager.findActiveTombstone({
					tx,
					organizationId,
					entityKind: "visit",
					entityId: payloadVisitId,
				});
				if (visitTombstone) {
					return {
						mutationId: mutation.mutationId,
						idempotencyKey: mutation.idempotencyKey,
						status: "rejected",
						entityKind: mutation.entityKind,
						entityId: internalOpts?.originalEntityId ?? mutation.entityId,
						appliedAt: nowIso,
						quarantineReasonCode: "ENTITY_DELETED_TOMBSTONE",
						error: `Tombstone guard: visit ${payloadVisitId} was deleted on server; child diary mutation rejected`,
					};
				}
			}
		}

		// 3. Dispatch entity-specific mutation handling
		let mutationStatus: SyncMutationStatus = "applied";
		let mergedFields: string[] = [];
		let conflictDetails: FieldConflictDetail[] = [];
		let currentServerEntity: Record<string, unknown> | undefined;
		let rejectedError: string | undefined;

		const entityKindStr: string = effectiveMutation.entityKind;
		const reconcileKind =
			effectiveMutation.action !== "delete" && effectiveMutation.baseSnapshot
				? mapToReconcileEntityKind(entityKindStr)
				: null;

		if (reconcileKind && effectiveMutation.baseSnapshot) {
			// MINE-39 / W21: Live 3-Way Per-Tooth / VisitDiary / Allergy-Union Merge via PgOfflineReconcilerStore
			const pgStore = new PgOfflineReconcilerStore(
				tx,
				authorUserId || effectiveMutation.authorUserId,
			);
			const reconciler = new OfflineMergeReconcilerService(pgStore, logger);
			const batchReport = await reconciler.reconcileBatch(organizationId, [
				{
					mutationId: effectiveMutation.mutationId,
					idempotencyKey: effectiveMutation.idempotencyKey,
					entityKind: reconcileKind,
					entityId: effectiveMutation.entityId,
					action: effectiveMutation.action,
					payload: effectiveMutation.payload,
					baseSnapshot: effectiveMutation.baseSnapshot,
					clientTimestampLabel: effectiveMutation.clientTimestampLabel,
				},
			]);
			const itemRes = batchReport.results[0];
			if (itemRes) {
				if (itemRes.status === "quarantined" || itemRes.status === "blocked_by_parent_quarantine") {
					return {
						mutationId: mutation.mutationId,
						idempotencyKey: mutation.idempotencyKey,
						status: "quarantined",
						entityKind: mutation.entityKind,
						entityId: internalOpts?.originalEntityId ?? mutation.entityId,
						appliedAt: nowIso,
						quarantineReasonCode: itemRes.quarantineReasonCode,
						error: itemRes.quarantineReasonCode ?? "3-way reconciliation quarantined mutation",
					};
				}
				mutationStatus =
					itemRes.status === "conflict_requires_review"
						? "conflict_resolved"
						: itemRes.status === "merged"
							? "merged"
							: "applied";
				currentServerEntity = itemRes.mergedSnapshot ?? { id: itemRes.resolvedEntityId };
				if (itemRes.toothAutoMerged?.length) {
					mergedFields.push(
						...itemRes.toothAutoMerged.map((m) => `tooth_${m.toothFdi}_${m.facet}`),
					);
				}
				if (itemRes.diaryAutoMerged?.length) {
					mergedFields.push(...itemRes.diaryAutoMerged.map((m) => m.section));
				}
				if (itemRes.toothConflicts?.length) {
					for (const tc of itemRes.toothConflicts) {
						conflictDetails.push({
							field: `tooth_${tc.toothFdi}_${tc.facet}`,
							clientValue: tc.localValue,
							serverValue: tc.serverValue,
							resolvedValue: tc.draftValue,
							strategy: "surface_union_merge",
							winner: tc.draftWinner === "local" ? "client" : "server",
							reason: `Per-tooth 3-way conflict on tooth ${tc.toothFdi} (${tc.facet}): preserved clinical draft (${tc.draftWinner})`,
						});
					}
				}
			}
		} else if (effectiveMutation.action === "delete") {
			const deleteResult = await SyncEntityHandlers.handleDeleteMutation(
				tx,
				organizationId,
				effectiveMutation,
				authorUserId || effectiveMutation.authorUserId,
			);
			mutationStatus = deleteResult.status;
			currentServerEntity = deleteResult.entity;
			if (deleteResult.status === "rejected") {
				rejectedError =
					typeof deleteResult.entity.error === "string"
						? deleteResult.entity.error
						: "Delete mutation rejected by domain protection rule";
			}
		} else if (entityKindStr === "payment") {
			const paymentResult = await SyncEntityHandlers.handlePaymentMutation(
				tx,
				organizationId,
				effectiveMutation,
				logger,
			);
			mutationStatus = paymentResult.status;
			conflictDetails = paymentResult.conflicts || [];
			currentServerEntity = paymentResult.entity;
		} else if (
			entityKindStr === "patient_invoice" ||
			entityKindStr === "invoice"
		) {
			const invoiceResult = await SyncEntityHandlers.handleInvoiceMutation(
				tx,
				organizationId,
				effectiveMutation,
			);
			mutationStatus = invoiceResult.status;
			currentServerEntity = invoiceResult.entity;
		} else if (entityKindStr === "patient") {
			const patientResult = await SyncEntityHandlers.handlePatientMutation(
				tx,
				organizationId,
				effectiveMutation,
				clientId,
				authorUserId,
			);
			mutationStatus = patientResult.status;
			mergedFields = patientResult.mergedFields || [];
			conflictDetails = patientResult.conflicts || [];
			currentServerEntity = patientResult.entity;
		} else if (
			entityKindStr === "visit" ||
			entityKindStr === "visit_diary"
		) {
			const clinicalResult = await SyncEntityHandlers.handleClinicalMutation(
				tx,
				organizationId,
				effectiveMutation,
				clientId,
				authorUserId,
			);
			mutationStatus = clinicalResult.status;
			mergedFields = clinicalResult.mergedFields || [];
			conflictDetails = clinicalResult.conflicts || [];
			currentServerEntity = clinicalResult.entity;
		} else if (entityKindStr === "appointment") {
			const appointmentResult =
				await SyncEntityHandlers.handleAppointmentMutation(
					tx,
					organizationId,
					effectiveMutation,
					clientId,
					authorUserId,
				);
			mutationStatus = appointmentResult.status;
			mergedFields = appointmentResult.mergedFields || [];
			conflictDetails = appointmentResult.conflicts || [];
			currentServerEntity = appointmentResult.entity;
		} else if (
			entityKindStr === "odontogram_state" ||
			entityKindStr === "tooth_state"
		) {
			const odontogramResult =
				await SyncEntityHandlers.handleOdontogramMutation(
					tx,
					organizationId,
					effectiveMutation,
					clientId,
					authorUserId,
				);
			mutationStatus = odontogramResult.status;
			mergedFields = odontogramResult.mergedFields || [];
			conflictDetails = odontogramResult.conflicts || [];
			currentServerEntity = odontogramResult.entity;
		} else if (effectiveMutation.entityKind === "treatment_item") {
			const treatmentItemResult =
				await SyncEntityHandlers.handleTreatmentItemMutation(
					tx,
					organizationId,
					effectiveMutation,
					clientId,
					authorUserId,
				);
			mutationStatus = treatmentItemResult.status;
			mergedFields = treatmentItemResult.mergedFields || [];
			conflictDetails = treatmentItemResult.conflicts || [];
			currentServerEntity = treatmentItemResult.entity;
		} else if (effectiveMutation.entityKind === "clinical_task") {
			const clinicalTaskResult =
				await SyncEntityHandlers.handleClinicalTaskMutation(
					tx,
					organizationId,
					effectiveMutation,
					clientId,
					authorUserId,
				);
			mutationStatus = clinicalTaskResult.status;
			mergedFields = clinicalTaskResult.mergedFields || [];
			conflictDetails = clinicalTaskResult.conflicts || [];
			currentServerEntity = clinicalTaskResult.entity;
		} else if (effectiveMutation.entityKind === "patient_administrative_profile") {
			const adminProfileResult =
				await SyncEntityHandlers.handlePatientAdministrativeProfileMutation(
					tx,
					organizationId,
					effectiveMutation,
					clientId,
					authorUserId,
				);
			mutationStatus = adminProfileResult.status;
			mergedFields = adminProfileResult.mergedFields || [];
			conflictDetails = adminProfileResult.conflicts || [];
			currentServerEntity = adminProfileResult.entity;
		} else {
			throw new Error(
				`Unsupported sync entityKind: ${String(effectiveMutation.entityKind)}`,
			);
		}

		if (mutationStatus === "rejected") {
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				status: "rejected",
				entityKind: mutation.entityKind,
				entityId: internalOpts?.originalEntityId ?? mutation.entityId,
				appliedAt: nowIso,
				...(currentServerEntity ? { currentServerEntity } : {}),
				error: rejectedError ?? "Mutation rejected",
			};
		}

		// 4. Record idempotency log for exactly-once replay protection
		const raceDuplicate = await SyncQueueManager.recordIdempotency({
			tx,
			organizationId,
			mutation,
			calculatedHash,
			...(currentServerEntity !== undefined ? { currentServerEntity } : {}),
		});

		if (raceDuplicate) {
			return raceDuplicate;
		}

		const resolvedEntityId =
			typeof currentServerEntity?.id === "string" && currentServerEntity.id.length > 0
				? currentServerEntity.id
				: mutation.entityId;

		return {
			mutationId: mutation.mutationId,
			idempotencyKey: mutation.idempotencyKey,
			status: mutationStatus,
			entityKind: mutation.entityKind,
			entityId: internalOpts?.originalEntityId ?? mutation.entityId,
			...(resolvedEntityId !== (internalOpts?.originalEntityId ?? mutation.entityId)
				? { resolvedEntityId }
				: {}),
			appliedAt: nowIso,
			...(mergedFields.length > 0 ? { mergedFields } : {}),
			...(conflictDetails.length > 0 ? { conflictDetails } : {}),
			...(currentServerEntity ? { currentServerEntity } : {}),
			...(upcastedFromVersion !== undefined ? { upcastedFromVersion } : {}),
			...(upcastedToVersion !== undefined ? { upcastedToVersion } : {}),
		};
	}

	/**
	 * Pulls changed entities and vectors since a specified timestamp/cursor for offline client catch-up.
	 */
	public static async pullChanges(
		organizationId: string,
		sinceIso?: string,
		options?: SyncPullOptions,
	): Promise<SyncPullResult> {
		return await SyncStreamTransport.pullChanges(organizationId, sinceIso, options);
	}
}

/**
 * Registers the background task handler for durable sync push batch processing.
 * Canonical SSOT registration in the service layer (eliminating route->service layer inversion).
 */
export function registerSyncTaskHandlers(): void {
	TaskQueueService.registerHandler("sync.process_push_batch", async (ctx) => {
		const rawPayload = ctx.job.payload;
		const payloadRecord =
			rawPayload && typeof rawPayload === "object" && !Array.isArray(rawPayload)
				? rawPayload
				: null;
		const rawBatch = payloadRecord ? Reflect.get(payloadRecord, "batch") : undefined;
		const parsedBatch = syncPushBatchRequestSchema.safeParse(rawBatch);
		const rawAuthor = payloadRecord ? Reflect.get(payloadRecord, "authorUserId") : undefined;
		const authorUserId = typeof rawAuthor === "string" ? rawAuthor : undefined;

		if (!parsedBatch.success || !ctx.job.organizationId) {
			throw new Error(
				`Invalid sync batch payload or missing organizationId (jobId: ${ctx.job.id})`,
			);
		}

		const logger = ctx.logger
			? {
					info: (obj: unknown, msg?: string) => ctx.logger?.info(msg ?? "", obj),
					warn: (obj: unknown, msg?: string) => ctx.logger?.warn(msg ?? "", obj),
					error: (obj: unknown, msg?: string) => ctx.logger?.error(msg ?? "", obj),
				}
			: undefined;

		return await SyncGatewayService.processPushBatch(
			ctx.job.organizationId,
			parsedBatch.data,
			authorUserId,
			{ ...(logger !== undefined ? { logger } : {}) },
		);
	});
}

// Auto-register upon module load
registerSyncTaskHandlers();
