import {
	type FieldConflictDetail,
	HLC_MAX_DRIFT_MS,
	type SyncMutationEnvelope,
	type SyncMutationStatus,
	clampIsoWithHlc,
	isValidUuid as isPgUuid,
} from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import {
	clinicalTasks,
	patients,
	syncEntityVectors,
	toothStateHistory,
	toothStates,
	treatmentItems,
	visitDiaries,
	visits,
} from "../../../db/schema.js";
import {
	buildOdontogramVector,
	parseTeethFromPayload,
	performFieldLevelCrdtMerge,
	resolveOdontogramToothConflict,
} from "./syncConflictResolver.js";
import { SyncQueueManager } from "./syncQueueManager.js";
import {
	type EntityMutationHandlerResult,
	ensureEntityRecord,
	parseStrictSyncKopecks,
	toEntityRecord,
	toMutationVector,
} from "./types.js";

function isValidUuid(val: unknown): boolean {
	return typeof val === "string" && val.trim() === val && isPgUuid(val);
}

function normalizeVisitStatus(raw: unknown): "draft" | "signed" | "voided" {
	switch (raw) {
		case "signed":
		case "voided":
		case "draft":
			return raw;
		default:
			return "draft";
	}
}

/**
 * Clinical mutation handlers (Medical Visits, Visit Diaries, Odontogram & Tooth States).
 */
export class SyncClinicalHandlers {
	/**
	 * Clinical Visit & Diary Handler with field-level CRDT merging.
	 */
	public static async handleClinicalMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		if (mutation.entityKind === "visit_diary") {
			const [serverDiary] = await tx
				.select()
				.from(visitDiaries)
				.where(
					and(
						eq(visitDiaries.organizationId, organizationId),
						eq(visitDiaries.id, mutation.entityId),
					),
				)
				.limit(1);

			const diaryTombstone = await SyncQueueManager.findActiveTombstoneRejection({
				tx,
				organizationId,
				entityKind: "visit_diary",
				entityId: mutation.entityId,
				payload: mutation.payload,
				patientId: serverDiary?.patientId,
				visitId: serverDiary?.visitId,
			});
			if (diaryTombstone) {
				return { status: "rejected", entity: diaryTombstone.entity };
			}

			if (
				serverDiary &&
				(serverDiary.isLocked ||
					serverDiary.lockedAt !== null ||
					Boolean(serverDiary.cryptoSignaturePkcs7))
			) {
				return {
					status: "rejected",
					entity: {
						...ensureEntityRecord(serverDiary),
						errorCode: "VISIT_SIGNED_LOCKED",
						error: "Дневник визита подписан и защищён от перезаписи при офлайн-синхронизации",
					},
				};
			}

			const diaryParentVisitId =
				serverDiary?.visitId ??
				(isValidUuid(mutation.payload.visitId) ? String(mutation.payload.visitId) : null);
			if (diaryParentVisitId) {
				const [parentVisit] = await tx
					.select({ id: visits.id, status: visits.status, signedAt: visits.signedAt })
					.from(visits)
					.where(
						and(
							eq(visits.organizationId, organizationId),
							eq(visits.id, diaryParentVisitId),
						),
					)
					.limit(1);
				if (parentVisit && (parentVisit.status === "signed" || parentVisit.signedAt !== null)) {
					return {
						status: "rejected",
						entity: {
							...(serverDiary ? ensureEntityRecord(serverDiary) : { id: mutation.entityId, visitId: diaryParentVisitId }),
							errorCode: "VISIT_SIGNED_LOCKED",
							error: "Родительский визит подписан и защищён от изменения дневника при офлайн-синхронизации",
						},
					};
				}
			}

			const [vectorRow] = await tx
				.select()
				.from(syncEntityVectors)
				.where(
					and(
						eq(syncEntityVectors.organizationId, organizationId),
						eq(syncEntityVectors.entityKind, "visit_diary"),
						eq(syncEntityVectors.entityId, mutation.entityId),
					),
				)
				.limit(1);

			const serverVector = toMutationVector(vectorRow?.vectorJson);

			const mergeResult = performFieldLevelCrdtMerge({
				entityKind: "visit_diary",
				entityId: mutation.entityId,
				serverEntity: toEntityRecord(serverDiary),
				serverVector,
				clientPatch: mutation.payload,
				clientVector: mutation.mutationVector,
				clientUpdatedAt: mutation.updatedAt,
				serverUpdatedAt:
					serverDiary?.updatedAt?.toISOString() ||
					vectorRow?.updatedAt?.toISOString() ||
					null,
				clientId,
				authorUserId: authorUserId,
			});

			if (!serverDiary) {
				const p = mergeResult.mergedEntity;
				const rawVisitId = p.visitId ?? (typeof mutation.payload === "object" && mutation.payload !== null ? mutation.payload.visitId : undefined);
				if (!isValidUuid(rawVisitId)) {
					throw new Error(
						`Invalid or missing visitId UUID for visit_diary mutation: ${String(rawVisitId)}`,
					);
				}
				const validVisitId = String(rawVisitId);
				const validPatientId = isValidUuid(p.patientId) ? String(p.patientId) : null;

				const [inserted] = await tx
					.insert(visitDiaries)
					.values({
						id: mutation.entityId,
						organizationId,
						visitId: validVisitId,
						patientId: validPatientId,
						authorId: authorUserId ?? null,
						anamnesis: p.anamnesis ? String(p.anamnesis) : null,
						statusLocalis: p.statusLocalis ? String(p.statusLocalis) : null,
						diagnosisIcd10: p.diagnosisIcd10 ? String(p.diagnosisIcd10) : null,
						diagnosisTooth: p.diagnosisTooth ? String(p.diagnosisTooth) : null,
						treatmentDescription: p.treatmentDescription
							? String(p.treatmentDescription)
							: null,
						complications: p.complications ? String(p.complications) : null,
						content: String(p.content || ""),
						version: 1,
					})
					.returning();

				await SyncQueueManager.upsertEntityVector(
					tx,
					organizationId,
					"visit_diary",
					mutation.entityId,
					mergeResult.updatedVector,
					mutation.mutationId,
				);

				return {
					status: "applied",
					mergedFields: mergeResult.changedFields,
					conflicts: [],
					entity: ensureEntityRecord(inserted),
				};
			}

			const merged = mergeResult.mergedEntity;
			const updateData: Record<string, unknown> = {
				updatedAt: new Date(),
				version: (serverDiary.version ?? 0) + 1,
			};
			if ("anamnesis" in merged) updateData.anamnesis = merged.anamnesis;
			if ("statusLocalis" in merged)
				updateData.statusLocalis = merged.statusLocalis;
			if ("diagnosisIcd10" in merged)
				updateData.diagnosisIcd10 = merged.diagnosisIcd10;
			if ("diagnosisTooth" in merged)
				updateData.diagnosisTooth = merged.diagnosisTooth;
			if ("treatmentDescription" in merged)
				updateData.treatmentDescription = merged.treatmentDescription;
			if ("complications" in merged)
				updateData.complications = merged.complications;
			if ("content" in merged) updateData.content = merged.content;

			const [updated] = await tx
				.update(visitDiaries)
				.set(updateData)
				.where(
					and(
						eq(visitDiaries.organizationId, organizationId),
						eq(visitDiaries.id, mutation.entityId),
					),
				)
				.returning();

			await SyncQueueManager.upsertEntityVector(
				tx,
				organizationId,
				"visit_diary",
				mutation.entityId,
				mergeResult.updatedVector,
				mutation.mutationId,
			);

			const status: SyncMutationStatus = mergeResult.hasConflicts
				? "conflict_resolved"
				: mergeResult.changedFields.length > 0
					? "merged"
					: "applied";

			return {
				status,
				mergedFields: mergeResult.changedFields,
				conflicts: mergeResult.conflicts,
				entity: ensureEntityRecord(updated || merged),
			};
		}

		// Otherwise visit entity
		const [serverVisit] = await tx
			.select()
			.from(visits)
			.where(
				and(
					eq(visits.organizationId, organizationId),
					eq(visits.id, mutation.entityId),
				),
			)
			.limit(1);

		const visitTombstone = await SyncQueueManager.findActiveTombstoneRejection({
			tx,
			organizationId,
			entityKind: "visit",
			entityId: mutation.entityId,
			payload: mutation.payload,
			patientId: serverVisit?.patientId,
		});
		if (visitTombstone) {
			return { status: "rejected", entity: visitTombstone.entity };
		}

		if (serverVisit && (serverVisit.status === "signed" || serverVisit.signedAt !== null)) {
			return {
				status: "rejected",
				entity: {
					...ensureEntityRecord(serverVisit),
					errorCode: "VISIT_SIGNED_LOCKED",
					error: "Визит подписан и защищён от перезаписи при офлайн-синхронизации",
				},
			};
		}

		const [vectorRow] = await tx
			.select()
			.from(syncEntityVectors)
			.where(
				and(
					eq(syncEntityVectors.organizationId, organizationId),
					eq(syncEntityVectors.entityKind, "visit"),
					eq(syncEntityVectors.entityId, mutation.entityId),
				),
			)
			.limit(1);

		const serverVector = toMutationVector(vectorRow?.vectorJson);

		const mergeResult = performFieldLevelCrdtMerge({
			entityKind: "visit",
			entityId: mutation.entityId,
			serverEntity: toEntityRecord(serverVisit),
			serverVector,
			clientPatch: mutation.payload,
			clientVector: mutation.mutationVector,
			clientUpdatedAt: mutation.updatedAt,
			serverUpdatedAt:
				serverVisit?.updatedAt?.toISOString() ||
				vectorRow?.updatedAt?.toISOString() ||
				null,
			clientId,
			authorUserId,
		});

		if (!serverVisit) {
			const p = mergeResult.mergedEntity;
			const rawPatientId = p.patientId ?? (typeof mutation.payload === "object" && mutation.payload !== null ? mutation.payload.patientId : undefined);
			if (!isValidUuid(rawPatientId)) {
				throw new Error(
					`Invalid or missing patientId UUID for visit mutation: ${String(rawPatientId)}`,
				);
			}
			const validPatientId = String(rawPatientId);
			const validAppointmentId = isValidUuid(p.appointmentId) ? String(p.appointmentId) : null;

			const [inserted] = await tx
				.insert(visits)
				.values({
					id: mutation.entityId,
					organizationId,
					patientId: validPatientId,
					appointmentId: validAppointmentId,
					status: normalizeVisitStatus(p.status),
					complaint: p.complaint ? String(p.complaint) : null,
					anamnesis: p.anamnesis ? String(p.anamnesis) : null,
					objectiveStatus: p.objectiveStatus ? String(p.objectiveStatus) : null,
					diagnosis: p.diagnosis ? String(p.diagnosis) : null,
					treatmentPlan: p.treatmentPlan ? String(p.treatmentPlan) : null,
					doctorSummary: p.doctorSummary ? String(p.doctorSummary) : null,
					transcript: p.transcript ? String(p.transcript) : null,
					draftAutosave: p.draftAutosave ?? null,
					revision: 1,
				})
				.returning();

			await SyncQueueManager.upsertEntityVector(
				tx,
				organizationId,
				"visit",
				mutation.entityId,
				mergeResult.updatedVector,
				mutation.mutationId,
			);

			return {
				status: "applied",
				mergedFields: mergeResult.changedFields,
				conflicts: [],
				entity: ensureEntityRecord(inserted),
			};
		}

		const merged = mergeResult.mergedEntity;
		const updateData: Record<string, unknown> = {
			updatedAt: new Date(),
			revision: (serverVisit.revision ?? 0) + 1,
		};
		if ("complaint" in merged) updateData.complaint = merged.complaint;
		if ("anamnesis" in merged) updateData.anamnesis = merged.anamnesis;
		if ("objectiveStatus" in merged)
			updateData.objectiveStatus = merged.objectiveStatus;
		if ("diagnosis" in merged) updateData.diagnosis = merged.diagnosis;
		if ("treatmentPlan" in merged)
			updateData.treatmentPlan = merged.treatmentPlan;
		if ("doctorSummary" in merged)
			updateData.doctorSummary = merged.doctorSummary;
		if ("transcript" in merged) updateData.transcript = merged.transcript;
		if ("draftAutosave" in merged)
			updateData.draftAutosave = merged.draftAutosave;
		if ("status" in merged) updateData.status = merged.status;

		const [updated] = await tx
			.update(visits)
			.set(updateData)
			.where(
				and(
					eq(visits.organizationId, organizationId),
					eq(visits.id, mutation.entityId),
				),
			)
			.returning();

		await SyncQueueManager.upsertEntityVector(
			tx,
			organizationId,
			"visit",
			mutation.entityId,
			mergeResult.updatedVector,
			mutation.mutationId,
		);

		const status: SyncMutationStatus = mergeResult.hasConflicts
			? "conflict_resolved"
			: mergeResult.changedFields.length > 0
				? "merged"
				: "applied";

		return {
			status,
			mergedFields: mergeResult.changedFields,
			conflicts: mergeResult.conflicts,
			entity: ensureEntityRecord(updated || merged),
		};
	}

	/**
	 * Odontogram Tooth State Handler with LWW resolution & complete 043/u history audit retention.
	 */
	public static async handleOdontogramMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		const payload = mutation.payload;
		const effectiveAuthorId = authorUserId ?? null;
		const serverNowMs = Date.now();
		const hlcIncoming = clampIsoWithHlc(mutation.updatedAt, serverNowMs, HLC_MAX_DRIFT_MS);
		const persistedMs =
			mutation.updatedAt && hlcIncoming.clampedMs > 0
				? Math.min(hlcIncoming.clampedMs, serverNowMs)
				: serverNowMs;
		const incomingDate = new Date(persistedMs);
		const effectiveIncomingMs =
			mutation.updatedAt && hlcIncoming.effectiveLwwMs > 0
				? Math.min(hlcIncoming.effectiveLwwMs, serverNowMs)
				: serverNowMs;

		const teethList = parseTeethFromPayload(payload, mutation.entityId);

		let patientId: string | null = null;
		if (isValidUuid(payload.patientId)) {
			patientId = String(payload.patientId);
		} else if (isValidUuid(mutation.entityId)) {
			patientId = mutation.entityId;
		} else {
			const candidate = mutation.entityId.split(":")?.[0]?.trim();
			if (candidate && isValidUuid(candidate)) {
				patientId = candidate;
			}
		}

		if (!patientId) {
			throw new Error(
				`Invalid or missing patientId UUID for odontogram_state mutation: ${String(payload.patientId || mutation.entityId)}`,
			);
		}

		const odontoTombstone = await SyncQueueManager.findActiveTombstoneRejection({
			tx,
			organizationId,
			entityKind: mutation.entityKind,
			entityId: mutation.entityId,
			payload,
			patientId,
		});
		if (odontoTombstone) {
			return { status: "rejected", entity: odontoTombstone.entity };
		}

		const [tenantPatient] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, patientId),
				),
			)
			.limit(1);
		if (!tenantPatient) {
			throw new Error(
				`Patient ${patientId} not found in organization ${organizationId} for odontogram_state`,
			);
		}

		const [vectorRow] = await tx
			.select()
			.from(syncEntityVectors)
			.where(
				and(
					eq(syncEntityVectors.organizationId, organizationId),
					eq(syncEntityVectors.entityKind, "odontogram_state"),
					eq(syncEntityVectors.entityId, mutation.entityId),
				),
			)
			.limit(1);

		const serverVector = toMutationVector(vectorRow?.vectorJson);
		const allConflicts: FieldConflictDetail[] = [];
		const mergedFields: string[] = [];
		const updatedTeethStates: Record<string, unknown>[] = [];

		for (const toothItem of teethList) {
			const [serverTooth] = await tx
				.select()
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, organizationId),
						eq(toothStates.patientId, patientId),
						eq(toothStates.toothNumber, toothItem.toothNumber),
					),
				)
				.limit(1);

			const conflictCheck = resolveOdontogramToothConflict({
				toothItem,
				serverTooth,
				incomingDate,
				effectiveIncomingMs,
				nowMs: serverNowMs,
			});

			if (conflictCheck.clientWins || conflictCheck.isMerged) {
				await tx.insert(toothStateHistory).values({
					organizationId,
					patientId,
					visitId: toothItem.visitId ?? null,
					toothNumber: toothItem.toothNumber,
					previousState: serverTooth?.state ?? null,
					newState: conflictCheck.effectiveState,
					previousSurfaces: serverTooth?.surfaces ?? null,
					newSurfaces: conflictCheck.effectiveSurfaces ?? null,
					changedByUserId: effectiveAuthorId,
					reason: conflictCheck.isMerged
						? "Оффлайн-синхронизация одонтограммы (Surface Union Merge)"
						: toothItem.notes || "Оффлайн-синхронизация одонтограммы (LWW)",
					changedAt: incomingDate,
				});

				if (!serverTooth) {
					const [inserted] = await tx
						.insert(toothStates)
						.values({
							organizationId,
							patientId,
							toothNumber: toothItem.toothNumber,
							state: conflictCheck.effectiveState,
							surfaces: conflictCheck.effectiveSurfaces ?? null,
							notes: toothItem.notes,
							updatedAt: incomingDate,
							isSynced: true,
							version: 1,
						})
						.returning();
					updatedTeethStates.push(
						toEntityRecord(inserted) ?? {
							patientId,
							toothNumber: toothItem.toothNumber,
							state: conflictCheck.effectiveState,
							surfaces: conflictCheck.effectiveSurfaces,
							notes: toothItem.notes,
						},
					);
				} else {
					const [updated] = await tx
						.update(toothStates)
						.set({
							state: conflictCheck.effectiveState,
							surfaces: conflictCheck.effectiveSurfaces ?? null,
							notes:
								toothItem.notes !== null
									? toothItem.notes
									: serverTooth.notes,
							updatedAt: incomingDate,
							version: (serverTooth.version ?? 0) + 1,
							isSynced: true,
						})
						.where(
							and(
								eq(toothStates.organizationId, organizationId),
								eq(toothStates.id, serverTooth.id),
							),
						)
						.returning();
					updatedTeethStates.push(
						toEntityRecord(updated) ?? {
							...serverTooth,
							state: conflictCheck.effectiveState,
							surfaces: conflictCheck.effectiveSurfaces,
							notes: toothItem.notes,
						},
					);
				}

				if (conflictCheck.conflictDetail) {
					allConflicts.push(conflictCheck.conflictDetail);
				}
				mergedFields.push(`tooth_${toothItem.toothNumber}`);
				if (conflictCheck.isMerged) {
					mergedFields.push(`tooth_${toothItem.toothNumber}_surfaces`);
				}
			} else {
				await tx.insert(toothStateHistory).values({
					organizationId,
					patientId,
					visitId: toothItem.visitId ?? null,
					toothNumber: toothItem.toothNumber,
					previousState: serverTooth?.state ?? null,
					newState: serverTooth?.state ?? toothItem.state,
					previousSurfaces: serverTooth?.surfaces ?? null,
					newSurfaces: serverTooth?.surfaces ?? null,
					clinicalData: {
						lwwRejectedProposal: {
							state: toothItem.state,
							surfaces: toothItem.surfaces ?? null,
							notes: toothItem.notes ?? null,
						},
					},
					changedByUserId: effectiveAuthorId,
					reason: `Отклонённое офлайн-предложение (LWW): ${toothItem.state}${toothItem.notes ? ` (${toothItem.notes})` : ""}`,
					changedAt: incomingDate,
				});

				if (conflictCheck.conflictDetail) {
					allConflicts.push(conflictCheck.conflictDetail);
				}
				updatedTeethStates.push(
					ensureEntityRecord(serverTooth),
				);
			}
		}

		const newVector = buildOdontogramVector({
			serverVector,
			teethList,
			incomingDate,
			effectiveAuthorId,
			clientId,
			nowMs: serverNowMs,
		});

		await SyncQueueManager.upsertEntityVector(
			tx,
			organizationId,
			"odontogram_state",
			mutation.entityId,
			newVector,
			mutation.mutationId,
		);

		const status: SyncMutationStatus =
			allConflicts.length > 0
				? "conflict_resolved"
				: mergedFields.length > 0
					? "merged"
					: "applied";

		return {
			status,
			mergedFields,
			conflicts: allConflicts,
			entity: {
				patientId,
				teeth: updatedTeethStates,
			},
		};
	}

	/**
	 * Treatment Item Handler with strict tenant scoping, integer kopecks & CRDT merge.
	 */
	public static async handleTreatmentItemMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		if (!isValidUuid(mutation.entityId)) {
			throw new Error(
				`Invalid treatment_item UUID: ${mutation.entityId}`,
			);
		}

		const [serverItem] = await tx
			.select()
			.from(treatmentItems)
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					eq(treatmentItems.id, mutation.entityId),
				),
			)
			.limit(1);

		const itemTombstone = await SyncQueueManager.findActiveTombstoneRejection({
			tx,
			organizationId,
			entityKind: "treatment_item",
			entityId: mutation.entityId,
			payload: mutation.payload,
			patientId: serverItem?.patientId,
			visitId: serverItem?.visitId,
		});
		if (itemTombstone) {
			return { status: "rejected", entity: itemTombstone.entity };
		}

		const [vectorRow] = await tx
			.select()
			.from(syncEntityVectors)
			.where(
				and(
					eq(syncEntityVectors.organizationId, organizationId),
					eq(syncEntityVectors.entityKind, "treatment_item"),
					eq(syncEntityVectors.entityId, mutation.entityId),
				),
			)
			.limit(1);

		const serverVector = toMutationVector(vectorRow?.vectorJson);

		const mergeResult = performFieldLevelCrdtMerge({
			entityKind: "treatment_item",
			entityId: mutation.entityId,
			serverEntity: toEntityRecord(serverItem),
			serverVector,
			clientPatch: mutation.payload,
			clientVector: mutation.mutationVector,
			clientUpdatedAt: mutation.updatedAt,
			serverUpdatedAt: vectorRow?.updatedAt?.toISOString() || null,
			clientId,
			authorUserId,
		});

		const parseOptionalKopecksStrict = (
			kopecksRaw: unknown,
			fieldName: string,
		): bigint | null => {
			if (kopecksRaw === undefined || kopecksRaw === null) {
				return null;
			}
			const parsed = parseStrictSyncKopecks(kopecksRaw, fieldName);
			if (!parsed.ok) {
				throw new Error(parsed.error);
			}
			return parsed.value;
		};

		const normalizeItemStatus = (
			raw: unknown,
			fallback: "proposed" | "approved" | "in_progress" | "completed" | "cancelled",
		): "proposed" | "approved" | "in_progress" | "completed" | "cancelled" => {
			switch (raw) {
				case "proposed":
				case "approved":
				case "in_progress":
				case "completed":
				case "cancelled":
					return raw;
				default:
					return fallback;
			}
		};

		const merged = mergeResult.mergedEntity;

		if (!serverItem) {
			if (!isValidUuid(merged.patientId)) {
				throw new Error(
					`Invalid or missing patientId UUID for treatment_item mutation: ${String(merged.patientId)}`,
				);
			}
			const patientId = String(merged.patientId);
			const [tenantPatient] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, organizationId),
						eq(patients.id, patientId),
					),
				)
				.limit(1);
			if (!tenantPatient) {
				throw new Error(
					`Patient ${patientId} not found in organization ${organizationId} for treatment_item`,
				);
			}

			const title =
				typeof merged.title === "string" && merged.title.trim().length > 0
					? merged.title.trim()
					: "";
			if (!title) {
				throw new Error("Treatment item title is required");
			}

			const parsedUnitK = parseOptionalKopecksStrict(merged.unitPriceKopecks, "unitPriceKopecks");
			const parsedPriceK = parseOptionalKopecksStrict(merged.priceKopecks, "priceKopecks");
			if (parsedUnitK === null && parsedPriceK === null) {
				throw new Error("Отсутствует обязательная целочисленная цена в копейках (unitPriceKopecks или priceKopecks)");
			}
			const unitPriceKopecks = parsedUnitK ?? parsedPriceK ?? 0n;
			const priceKopecks = parsedPriceK ?? parsedUnitK ?? 0n;
			const discountKopecks =
				merged.discountKopecks !== undefined && merged.discountKopecks !== null
					? (parseOptionalKopecksStrict(merged.discountKopecks, "discountKopecks") ?? 0n)
					: 0n;

			const [inserted] = await tx
				.insert(treatmentItems)
				.values({
					id: mutation.entityId,
					organizationId,
					patientId,
					visitId: isValidUuid(merged.visitId) ? String(merged.visitId) : null,
					treatmentPlanId: isValidUuid(merged.treatmentPlanId)
						? String(merged.treatmentPlanId)
						: null,
					treatmentPlanItemId: isValidUuid(merged.treatmentPlanItemId)
						? String(merged.treatmentPlanItemId)
						: null,
					invoiceId: isValidUuid(merged.invoiceId) ? String(merged.invoiceId) : null,
					serviceId: isValidUuid(merged.serviceId) ? String(merged.serviceId) : null,
					toothCode: merged.toothCode ? String(merged.toothCode) : null,
					title,
					quantity: String(merged.quantity ?? "1"),
					priceKopecks,
					unitPriceKopecks,
					discountKopecks,
					status: normalizeItemStatus(merged.status, "proposed"),
					plannedDoctorUserId: isValidUuid(merged.plannedDoctorUserId)
						? String(merged.plannedDoctorUserId)
						: null,
					plannedChairId: isValidUuid(merged.plannedChairId)
						? String(merged.plannedChairId)
						: null,
					notes: merged.notes ? String(merged.notes) : null,
					isSynced: true,
					version: 1,
				})
				.returning();

			await SyncQueueManager.upsertEntityVector(
				tx,
				organizationId,
				"treatment_item",
				mutation.entityId,
				mergeResult.updatedVector,
				mutation.mutationId,
			);

			return {
				status: "applied",
				mergedFields: mergeResult.changedFields,
				conflicts: [],
				entity: ensureEntityRecord(inserted),
			};
		}

		const updateData: Record<string, unknown> = {
			isSynced: true,
			version: (serverItem.version ?? 0) + 1,
		};
		if ("title" in merged && typeof merged.title === "string" && merged.title.trim()) {
			updateData.title = merged.title.trim();
		}
		if ("toothCode" in merged) {
			updateData.toothCode = merged.toothCode ? String(merged.toothCode) : null;
		}
		if ("quantity" in merged && merged.quantity !== undefined && merged.quantity !== null) {
			updateData.quantity = String(merged.quantity);
		}
		if ("status" in merged) {
			updateData.status = normalizeItemStatus(merged.status, serverItem.status);
		}
		if ("notes" in merged) {
			updateData.notes = merged.notes ? String(merged.notes) : null;
		}
		if ("unitPriceKopecks" in merged) {
			const unitK = parseOptionalKopecksStrict(merged.unitPriceKopecks, "unitPriceKopecks");
			if (unitK !== null) updateData.unitPriceKopecks = unitK;
		}
		if ("priceKopecks" in merged) {
			const priceK = parseOptionalKopecksStrict(merged.priceKopecks, "priceKopecks");
			if (priceK !== null) updateData.priceKopecks = priceK;
		}
		if ("discountKopecks" in merged) {
			const discK = parseOptionalKopecksStrict(merged.discountKopecks, "discountKopecks");
			if (discK !== null) updateData.discountKopecks = discK;
		}

		const [updated] = await tx
			.update(treatmentItems)
			.set(updateData)
			.where(
				and(
					eq(treatmentItems.organizationId, organizationId),
					eq(treatmentItems.id, mutation.entityId),
				),
			)
			.returning();

		await SyncQueueManager.upsertEntityVector(
			tx,
			organizationId,
			"treatment_item",
			mutation.entityId,
			mergeResult.updatedVector,
			mutation.mutationId,
		);

		const status: SyncMutationStatus = mergeResult.hasConflicts
			? "conflict_resolved"
			: mergeResult.changedFields.length > 0
				? "merged"
				: "applied";

		return {
			status,
			mergedFields: mergeResult.changedFields,
			conflicts: mergeResult.conflicts,
			entity: ensureEntityRecord(updated || merged),
		};
	}

	/**
	 * Clinical Task Handler with strict tenant scoping & CRDT merge.
	 */
	public static async handleClinicalTaskMutation(
		tx: TenantDb,
		organizationId: string,
		mutation: SyncMutationEnvelope,
		clientId: string,
		authorUserId?: string,
	): Promise<EntityMutationHandlerResult> {
		if (!isValidUuid(mutation.entityId)) {
			throw new Error(`Invalid clinical_task UUID: ${mutation.entityId}`);
		}

		const [serverTask] = await tx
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
			.where(
				and(
					eq(clinicalTasks.organizationId, organizationId),
					eq(clinicalTasks.id, mutation.entityId),
				),
			)
			.limit(1);

		const taskTombstone = await SyncQueueManager.findActiveTombstoneRejection({
			tx,
			organizationId,
			entityKind: "clinical_task",
			entityId: mutation.entityId,
			payload: mutation.payload,
			patientId: serverTask?.patientId,
		});
		if (taskTombstone) {
			return { status: "rejected", entity: taskTombstone.entity };
		}

		const [vectorRow] = await tx
			.select()
			.from(syncEntityVectors)
			.where(
				and(
					eq(syncEntityVectors.organizationId, organizationId),
					eq(syncEntityVectors.entityKind, "clinical_task"),
					eq(syncEntityVectors.entityId, mutation.entityId),
				),
			)
			.limit(1);

		const serverVector = toMutationVector(vectorRow?.vectorJson);

		const mergeResult = performFieldLevelCrdtMerge({
			entityKind: "clinical_task",
			entityId: mutation.entityId,
			serverEntity: toEntityRecord(serverTask),
			serverVector,
			clientPatch: mutation.payload,
			clientVector: mutation.mutationVector,
			clientUpdatedAt: mutation.updatedAt,
			serverUpdatedAt:
				vectorRow?.updatedAt?.toISOString() ||
				serverTask?.updatedAt?.toISOString() ||
				serverTask?.createdAt?.toISOString() ||
				null,
			clientId,
			authorUserId,
		});

		const normalizeTaskStatus = (
			raw: unknown,
			fallback: "pending" | "in_progress" | "completed" | "cancelled",
		): "pending" | "in_progress" | "completed" | "cancelled" => {
			switch (raw) {
				case "pending":
				case "in_progress":
				case "completed":
				case "cancelled":
					return raw;
				default:
					return fallback;
			}
		};

		const merged = mergeResult.mergedEntity;

		if (!serverTask) {
			if (!isValidUuid(merged.patientId)) {
				throw new Error(
					`Invalid or missing patientId UUID for clinical_task mutation: ${String(merged.patientId)}`,
				);
			}
			const patientId = String(merged.patientId);
			const [tenantPatient] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, organizationId),
						eq(patients.id, patientId),
					),
				)
				.limit(1);
			if (!tenantPatient) {
				throw new Error(
					`Patient ${patientId} not found in organization ${organizationId} for clinical_task`,
				);
			}

			const title =
				typeof merged.title === "string" && merged.title.trim().length > 0
					? merged.title.trim()
					: "";
			if (!title) {
				throw new Error("Clinical task title is required");
			}

			const taskType =
				typeof merged.taskType === "string" && merged.taskType.trim().length > 0
					? merged.taskType.trim()
					: "follow_up";

			const treatmentPlanId = isValidUuid(merged.treatmentPlanId)
				? String(merged.treatmentPlanId)
				: null;
			const assignedDoctorId = isValidUuid(merged.assignedDoctorId)
				? String(merged.assignedDoctorId)
				: null;
			const normalizedStatus = normalizeTaskStatus(merged.status, "pending");
			const description = merged.description ? String(merged.description) : null;
			const dueAt = merged.dueAt ? new Date(String(merged.dueAt)) : null;
			const now = new Date();

			const [inserted] = await tx
				.insert(clinicalTasks)
				.values({
					id: mutation.entityId,
					organizationId,
					patientId,
					treatmentPlanId,
					assignedDoctorId,
					taskType,
					status: normalizedStatus,
					title,
					description,
					dueAt,
					completedAt: normalizedStatus === "completed" ? now : null,
					updatedAt: now,
				})
				.returning({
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
				});

			await SyncQueueManager.upsertEntityVector(
				tx,
				organizationId,
				"clinical_task",
				mutation.entityId,
				mergeResult.updatedVector,
				mutation.mutationId,
			);

			return {
				status: "applied",
				mergedFields: mergeResult.changedFields,
				conflicts: [],
				entity: ensureEntityRecord(inserted),
			};
		}

		const now = new Date();
		const updateData: Partial<typeof clinicalTasks.$inferInsert> = {};
		if ("title" in merged && typeof merged.title === "string" && merged.title.trim()) {
			updateData.title = merged.title.trim();
		}
		if ("taskType" in merged && typeof merged.taskType === "string" && merged.taskType.trim()) {
			updateData.taskType = merged.taskType.trim();
		}
		if ("status" in merged) {
			const nextStatus = normalizeTaskStatus(merged.status, serverTask.status);
			updateData.status = nextStatus;
			updateData.completedAt =
				nextStatus === "completed" ? (serverTask.completedAt ?? now) : null;
		}
		if ("description" in merged) {
			updateData.description = merged.description ? String(merged.description) : null;
		}
		if ("assignedDoctorId" in merged) {
			updateData.assignedDoctorId = isValidUuid(merged.assignedDoctorId)
				? String(merged.assignedDoctorId)
				: null;
		}
		if ("dueAt" in merged) {
			updateData.dueAt = merged.dueAt ? new Date(String(merged.dueAt)) : null;
		}

		let updated = serverTask;
		if (Object.keys(updateData).length > 0) {
			updateData.updatedAt = now;
			const [row] = await tx
				.update(clinicalTasks)
				.set(updateData)
				.where(
					and(
						eq(clinicalTasks.organizationId, organizationId),
						eq(clinicalTasks.id, mutation.entityId),
					),
				)
				.returning({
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
				});
			if (row) {
				updated = row;
			}
		}

		await SyncQueueManager.upsertEntityVector(
			tx,
			organizationId,
			"clinical_task",
			mutation.entityId,
			mergeResult.updatedVector,
			mutation.mutationId,
		);

		const status: SyncMutationStatus = mergeResult.hasConflicts
			? "conflict_resolved"
			: mergeResult.changedFields.length > 0
				? "merged"
				: "applied";

		return {
			status,
			mergedFields: mergeResult.changedFields,
			conflicts: mergeResult.conflicts,
			entity: ensureEntityRecord(updated || merged),
		};
	}
}
