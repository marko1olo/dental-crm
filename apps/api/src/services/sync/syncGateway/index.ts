import type {
	FieldConflictDetail,
	SyncMutationEnvelope,
	SyncMutationResult,
	SyncMutationStatus,
	SyncPushBatchRequest,
	SyncPushBatchResponse,
} from "@dental/shared";
import { sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { withSavepoint, withTenantWriteCtx } from "../../../db/rls.js";
import { SyncEntityHandlers } from "./syncEntityHandlers.js";
import { SyncQueueManager } from "./syncQueueManager.js";
import { SyncSecurityEnforcer } from "./syncSecurityEnforcer.js";
import { SyncStreamTransport } from "./syncStreamTransport.js";
import { defaultOutboxUpcasterRegistry } from "../outboxUpcasterRegistry.js";
import type { SyncProcessOptions, SyncPullOptions, SyncPullResult } from "./types.js";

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

		return await withTenantWriteCtx(organizationId, async (tx) => {
			const results: SyncMutationResult[] = [];
			let appliedCount = 0;
			let duplicateCount = 0;
			let mergedCount = 0;
			let rejectedCount = 0;

			const nowIso = new Date().toISOString();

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
				results,
				serverTime: nowIso,
			};
		});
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
	): Promise<SyncMutationResult> {
		const nowIso = new Date().toISOString();

		// 1. Data Integrity Check: Verify payload hash matches canonical serialized payload
		const integrityCheck = SyncSecurityEnforcer.validateMutationIntegrity(mutation);
		if (!integrityCheck.isValid) {
			return {
				mutationId: mutation.mutationId,
				idempotencyKey: mutation.idempotencyKey,
				status: "rejected",
				entityKind: mutation.entityKind,
				entityId: mutation.entityId,
				appliedAt: nowIso,
				error: integrityCheck.error,
			};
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
				entityId: mutation.entityId,
				appliedAt: nowIso,
				error: `Tenant boundary violation: payload organizationId (${payloadOrgId}) does not match authenticated tenant (${organizationId})`,
			};
		}

		const calculatedHash = integrityCheck.calculatedHash;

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

		// 2a. Tombstone Guard: Never silently resurrect deleted/archived entities or children of deleted patients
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
					entityId: mutation.entityId,
					appliedAt: nowIso,
					error: `Tombstone guard: ${mutation.entityKind} ${mutation.entityId} was deleted on server and cannot be resurrected`,
				};
			}

			const payloadPatientId =
				mutation.payload &&
				typeof mutation.payload === "object" &&
				"patientId" in mutation.payload &&
				typeof mutation.payload.patientId === "string"
					? mutation.payload.patientId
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
						entityId: mutation.entityId,
						appliedAt: nowIso,
						error: `Tombstone guard: patient ${payloadPatientId} was deleted on server; child mutation rejected`,
					};
				}
			}
		}

		// 3. Dispatch entity-specific mutation handling
		let mutationStatus: SyncMutationStatus = "applied";
		let mergedFields: string[] = [];
		let conflictDetails: FieldConflictDetail[] = [];
		let currentServerEntity: Record<string, unknown> | undefined;

		const entityKindStr: string = effectiveMutation.entityKind;
		if (effectiveMutation.action === "delete") {
			const deleteResult = await SyncEntityHandlers.handleDeleteMutation(
				tx,
				organizationId,
				effectiveMutation,
				authorUserId || effectiveMutation.authorUserId,
			);
			mutationStatus = deleteResult.status;
			currentServerEntity = deleteResult.entity;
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

		// 4. Record idempotency log for exactly-once replay protection
		const raceDuplicate = await SyncQueueManager.recordIdempotency({
			tx,
			organizationId,
			mutation,
			calculatedHash,
			currentServerEntity,
		});

		if (raceDuplicate) {
			return raceDuplicate;
		}

		return {
			mutationId: mutation.mutationId,
			idempotencyKey: mutation.idempotencyKey,
			status: mutationStatus,
			entityKind: mutation.entityKind,
			entityId: mutation.entityId,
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
