import { useCallback, useRef, type MutableRefObject } from "react";
import { dentalSpecialtySchema, generateUuidV7, type DentalSpecialty, type VisitDraftAutosave } from "@dental/shared";
import { isValidUuidString } from "../../../lib/resolveRealVisitId";
import type { VisitNoteForm } from "../../../AppHelpers";
import { queuePendingVisitSave, visitNoteDraftFromForm } from "../../../AppHelpers";
import { enqueueOfflineMutation } from "../../../services/offline/offlineStorage";
import { mergeClinical043DiariesNonDestructive } from "../../../services/sync/conflictResolver";
import { autosaveVisitDraftRawApi } from "../../../services/visitApi";
import { showToast } from "../../GlobalToast";
import { broadcastClinicalEntityChange } from "../../../services/storage";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { logger } from "../../../utils/logger";
import type { SaveSyncState } from "./visitSaveTypes.js";

function toDentalSpecialty(value: DentalSpecialty | string | null | undefined): DentalSpecialty {
	const parsed = dentalSpecialtySchema.safeParse(value);
	return parsed.success ? parsed.data : "universal";
}

interface UseVisitSaveExecutorParams {
	canSave: boolean;
	computeSignature: (form?: VisitNoteForm, tr?: string) => string;
	lastSavedSignatureRef: MutableRefObject<string>;
	currentFormRef: MutableRefObject<VisitNoteForm>;
	currentTranscriptRef: MutableRefObject<string>;
	isMountedRef: MutableRefObject<boolean>;
	visitId?: string | null | undefined;
	patientId?: string | null | undefined;
	organizationId?: string | null | undefined;
	activeVisit?: { id?: string; patientId?: string; organizationId?: string; revision?: number | null; [key: string]: unknown } | null | undefined;
	selectedSpecialty?: DentalSpecialty | string | null | undefined;
	silent?: boolean | undefined;
	setVisitNoteForm?: ((updater: (prev: VisitNoteForm) => VisitNoteForm) => void) | undefined;
	setSaveState: (state: SaveSyncState) => void;
	setLastSavedAt: (d: Date | null) => void;
	setHasUnsavedChanges: (val: boolean) => void;
	setServerDraftSyncState: (state: SaveSyncState) => void;
	setLastServerDraftSavedAt: (iso: string) => void;
	onSaveSuccess?: ((savedDraft?: VisitDraftAutosave | null) => void) | undefined;
	onSaveError?: ((error: unknown) => void) | undefined;
}

function isVisitDraftAutosave(val: unknown): val is VisitDraftAutosave {
	return (
		typeof val === "object" &&
		val !== null &&
		"serverSavedAt" in val &&
		typeof val.serverSavedAt === "string" &&
		"draft" in val &&
		typeof val.draft === "object" &&
		val.draft !== null
	);
}

function extractServerDraftFromResponse(raw: unknown): VisitDraftAutosave | null {
	const unwrapped = unwrapApiEnvelope(raw);
	if (typeof unwrapped !== "object" || unwrapped === null || !("serverDraft" in unwrapped)) {
		return null;
	}
	return isVisitDraftAutosave(unwrapped.serverDraft) ? unwrapped.serverDraft : null;
}

function readFiniteNumberField(obj: unknown, key: string): number | null {
	if (!isPlainRecord(obj)) return null;
	const value = obj[key];
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function extractConflictDetails(raw: unknown): {
	serverDraft: VisitDraftAutosave | null;
	revision: number | null;
	reason: string | null;
} {
	const unwrapped = unwrapApiEnvelope(raw);
	const serverDraft = extractServerDraftFromResponse(unwrapped);
	const revision =
		readFiniteNumberField(serverDraft, "revision") ??
		readFiniteNumberField(serverDraft, "baseRevision") ??
		readFiniteNumberField(unwrapped, "revision") ??
		readFiniteNumberField(unwrapped, "currentRevision");
	const reason =
		isPlainRecord(unwrapped) && typeof unwrapped.reason === "string"
			? unwrapped.reason
			: null;
	return { serverDraft, revision, reason };
}

export function useVisitSaveExecutor(params: UseVisitSaveExecutorParams) {
	const {
		canSave, computeSignature, lastSavedSignatureRef, currentFormRef, currentTranscriptRef,
		isMountedRef, visitId, patientId, organizationId, activeVisit, selectedSpecialty,
		silent, setVisitNoteForm, setSaveState, setLastSavedAt, setHasUnsavedChanges, setServerDraftSyncState,
		setLastServerDraftSavedAt, onSaveSuccess, onSaveError,
	} = params;

	const missingVisitIdsRef = useRef<Set<string>>(new Set());
	const inFlightSaveRef = useRef<Promise<{ success: boolean; queued?: boolean; error?: string; reason?: string }> | null>(null);

	return useCallback(
		async (opts?: { silent?: boolean; force?: boolean }): Promise<{ success: boolean; queued?: boolean; error?: string; reason?: string }> => {
			if (inFlightSaveRef.current) {
				return inFlightSaveRef.current;
			}

			const runSave = async (): Promise<{ success: boolean; queued?: boolean; error?: string; reason?: string }> => {
			const form = currentFormRef.current;
			const tr = currentTranscriptRef.current;
			if (!canSave) return { success: false, reason: "locked", error: "Карта закрыта для правок — сохранение недоступно" };

			const signature = computeSignature(form, tr);
			if (!opts?.force && signature === lastSavedSignatureRef.current) return { success: true };

			const effectiveVisitId = visitId || activeVisit?.id;
			const effectivePatientId = patientId || activeVisit?.patientId;
			const effectiveOrgId = organizationId || activeVisit?.organizationId;
			if (!effectiveVisitId || effectiveVisitId === "no-active-visit") return { success: true };

			const isOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
			const hasValidVisitUuid = isValidUuidString(effectiveVisitId);
			const hasValidPatientUuid = isValidUuidString(effectivePatientId);
			const activeVisitStatus =
				activeVisit?.id === effectiveVisitId && typeof activeVisit.status === "string"
					? activeVisit.status
					: undefined;
			const isNonDraftServerVisit =
				activeVisitStatus === "signed" || activeVisitStatus === "voided";
			const clientSavedAt = new Date().toISOString();
			const draftPayload = form ? visitNoteDraftFromForm(form, ["Автосохранение дневника приёма."]) : null;

			setSaveState("saving");
			setServerDraftSyncState("saving");

			const queueSave = async (
				payloadToQueue = draftPayload,
				signatureToMark = signature,
				baseRevisionOverride: number | null = activeVisit?.revision ?? null,
			) => {
				if (!payloadToQueue) {
					throw new Error("Не удалось сформировать черновик для локального сохранения");
				}
				const specialty = toDentalSpecialty(selectedSpecialty);
				await queuePendingVisitSave({
					visitId: effectiveVisitId, clientMutationId: generateUuidV7(),
					baseRevision: baseRevisionOverride, draft: payloadToQueue,
					doctorSummary: null, transcript: tr,
					selectedSpecialty: specialty,
				}, effectiveOrgId);

				// Канонический Outbox для syncGateway и CRDT 3-Way merge
				await enqueueOfflineMutation({
					entityType: "visit_diary",
					entityId: effectiveVisitId,
					action: "update",
					payload: {
						visitId: effectiveVisitId,
						patientId: effectivePatientId,
						draft: payloadToQueue,
						transcript: tr,
						baseRevision: baseRevisionOverride,
						selectedSpecialty: specialty,
						updatedAt: clientSavedAt,
					},
					organizationId: effectiveOrgId || undefined,
				});
				lastSavedSignatureRef.current = signatureToMark;
				if (isMountedRef.current) {
					setSaveState("queued");
					setHasUnsavedChanges(computeSignature(currentFormRef.current, currentTranscriptRef.current) !== signatureToMark);
				}
				setServerDraftSyncState("queued");
			};

			if (!isOnline || !hasValidPatientUuid || !hasValidVisitUuid || isNonDraftServerVisit || missingVisitIdsRef.current.has(effectiveVisitId)) {
				try { await queueSave(); return { success: true, queued: true, reason: "offline_queued" }; }
				catch (e) {
					logger.warn("[useVisitSaveExecutor] Failed to enqueue offline visit save:", e);
					setSaveState("error");
					setServerDraftSyncState("error");
					return { success: false, error: "Не удалось сохранить черновик на этом устройстве. Повторите сохранение или оставьте вкладку открытой." };
				}
			}

			try {
				const idempotencyKey = generateUuidV7();
				const response = await autosaveVisitDraftRawApi(
					effectiveVisitId,
					{
						patientId: effectivePatientId,
						selectedSpecialty: toDentalSpecialty(selectedSpecialty),
						transcript: tr,
						draft: draftPayload,
						baseRevision: activeVisit?.revision ?? null,
						clientDraftId: `visit-draft-${effectiveVisitId}`,
						clientSavedAt,
					},
					{ idempotencyKey },
				);

				if (response.status === 409) {
					let conflictDetails: {
						serverDraft: VisitDraftAutosave | null;
						revision: number | null;
						reason: string | null;
					} = { serverDraft: null, revision: null, reason: null };
					try {
						const rawConflict: unknown = await response.json();
						conflictDetails = extractConflictDetails(rawConflict);
					} catch (parseErr) {
						logger.warn("[useVisitSaveExecutor] Failed to parse 409 conflict JSON:", parseErr);
					}

					const serverConflictDraft = conflictDetails.serverDraft;
					if (serverConflictDraft?.draft && draftPayload) {
						const serverDraft = serverConflictDraft.draft;
						// CRDT 3-Way Merge: объединяем локальный дневник врача и серверную версию без потери данных
						const mergedDiary = mergeClinical043DiariesNonDestructive(
							{
								complaints: draftPayload.complaint ?? "",
								anamnesis: draftPayload.anamnesis ?? "",
								objective: draftPayload.objectiveStatus ?? "",
								diagnosis: draftPayload.diagnosis ?? "",
								treatment: draftPayload.treatmentPlan ?? "",
								authorName: "Врач (локально)",
							},
							{
								complaints: serverDraft.complaint ?? "",
								anamnesis: serverDraft.anamnesis ?? "",
								objective: serverDraft.objectiveStatus ?? "",
								diagnosis: serverDraft.diagnosis ?? "",
								treatment: serverDraft.treatmentPlan ?? "",
								authorName: "Сервер",
							},
						);

						const mergedForm: VisitNoteForm = {
							...currentFormRef.current,
							complaint: String(mergedDiary.complaints || currentFormRef.current.complaint || ""),
							anamnesis: String(mergedDiary.anamnesis || currentFormRef.current.anamnesis || ""),
							objectiveStatus: String(mergedDiary.objective || currentFormRef.current.objectiveStatus || ""),
							diagnosis: String(mergedDiary.diagnosis || currentFormRef.current.diagnosis || ""),
							treatmentPlan: String(mergedDiary.treatment || currentFormRef.current.treatmentPlan || ""),
						};

						currentFormRef.current = mergedForm;
						if (isMountedRef.current && setVisitNoteForm) {
							setVisitNoteForm(() => mergedForm);
						}

						const mergedDraftPayload = visitNoteDraftFromForm(mergedForm, [
							"Автосохранение объединённого дневника приёма.",
						]);
						const mergedSignature = computeSignature(mergedForm, tr);
						const resolvedRevision = conflictDetails.revision ?? activeVisit?.revision ?? null;
						const retrySavedAt = new Date().toISOString();

						try {
							const retryResponse = await autosaveVisitDraftRawApi(
								effectiveVisitId,
								{
									patientId: effectivePatientId,
									selectedSpecialty: toDentalSpecialty(selectedSpecialty),
									transcript: tr,
									draft: mergedDraftPayload,
									baseRevision: resolvedRevision,
									clientDraftId: `visit-draft-${effectiveVisitId}`,
									clientSavedAt: retrySavedAt,
								},
								{ idempotencyKey: generateUuidV7() },
							);
							if (!retryResponse.ok) {
								throw new Error(`HTTP ${retryResponse.status}`);
							}

							let retryServerDraft: VisitDraftAutosave | null = null;
							try {
								const retryRaw: unknown = await retryResponse.json();
								retryServerDraft = extractServerDraftFromResponse(retryRaw);
							} catch (retryParseErr) {
								logger.warn("[useVisitSaveExecutor] Failed to parse merged retry JSON:", retryParseErr);
							}

							const savedAtIso = retryServerDraft?.serverSavedAt ?? retrySavedAt;
							lastSavedSignatureRef.current = mergedSignature;
							if (isMountedRef.current) {
								setSaveState("saved");
								setLastSavedAt(new Date(savedAtIso));
								setHasUnsavedChanges(
									computeSignature(currentFormRef.current, currentTranscriptRef.current) !== mergedSignature,
								);
							}
							setServerDraftSyncState("saved");
							setLastServerDraftSavedAt(savedAtIso);
							onSaveSuccess?.(retryServerDraft ?? serverConflictDraft);
							try {
								broadcastClinicalEntityChange({
									entityType: "visit_draft",
									entityId: effectiveVisitId,
									patientId: effectivePatientId || undefined,
									updatedAt: savedAtIso,
								});
							} catch (broadcastErr) {
								logger.warn("[useVisitSaveExecutor] Failed to broadcast merged entity change:", broadcastErr);
							}
							if (!opts?.silent && !silent) {
								showToast("Черновик объединили с версией на сервере и сохранили.", "info", 3500);
							}
							return { success: true, reason: "conflict_merged_saved" };
						} catch (retryErr) {
							logger.warn("[useVisitSaveExecutor] Retry after 409 merge failed, queuing merged draft locally:", retryErr);
							try {
								await queueSave(mergedDraftPayload, mergedSignature, resolvedRevision);
								if (!opts?.silent && !silent) {
									showToast(
										"Объединили правки локально — отправим на сервер при следующем сохранении.",
										"warning",
										4500,
									);
								}
								return { success: true, queued: true, reason: "conflict_merged_queued" };
							} catch (queueErr) {
								logger.warn("[useVisitSaveExecutor] Failed to enqueue merged draft after 409 retry error:", queueErr);
								if (isMountedRef.current) setSaveState("error");
								setServerDraftSyncState("error");
								onSaveError?.(queueErr);
								if (!opts?.silent && !silent) {
									showToast(
										"Не удалось сохранить объединённый черновик. Правки остались в окне — нажмите «Повторить».",
										"error",
										4500,
									);
								}
								return {
									success: false,
									reason: "conflict_save_failed",
									error: "Не удалось сохранить объединённый черновик. Правки остались в окне.",
								};
							}
						}
					}

					if (conflictDetails.reason === "visit_closed") {
						if (isMountedRef.current) setSaveState("error");
						setServerDraftSyncState("error");
						onSaveError?.(new Error("visit_closed"));
						if (!opts?.silent && !silent) {
							showToast(
								"Приём уже закрыт — черновик нельзя сохранить на сервере. Правки остались в окне.",
								"error",
								4500,
							);
						}
						return {
							success: false,
							reason: "visit_closed",
							error: "Приём уже закрыт — черновик нельзя сохранить на сервере.",
						};
					}
				}

				if (response.status === 404) {
					// Visit row does not exist yet on server (e.g. only an appointment exists):
					// cache locally and stop repeating 404 requests for this ID until a real visit is created.
					if (missingVisitIdsRef.current.size > 50) {
						missingVisitIdsRef.current.clear();
					}
					missingVisitIdsRef.current.add(effectiveVisitId);
					logger.warn("[useVisitSaveExecutor] Visit not found on server (404), keeping draft locally:", effectiveVisitId);
					try { await queueSave(); return { success: true, queued: true, reason: "visit_not_found_queued" }; }
					catch (queueErr) {
						logger.warn("[useVisitSaveExecutor] Failed to enqueue local draft after 404:", queueErr);
						if (isMountedRef.current) setSaveState("error");
						setServerDraftSyncState("error");
						return { success: false, error: "Не удалось сохранить черновик на этом устройстве. Проверьте свободное место и повторите попытку." };
					}
				}

				if (!response.ok) throw new Error(`HTTP ${response.status}`);

				const rawResult: unknown = await response.json();
				const serverDraft = extractServerDraftFromResponse(unwrapApiEnvelope(rawResult));
				const savedAtIso = serverDraft?.serverSavedAt ?? clientSavedAt;
				lastSavedSignatureRef.current = signature;
				if (isMountedRef.current) {
					setSaveState("saved"); setLastSavedAt(new Date(savedAtIso));
					setHasUnsavedChanges(computeSignature(currentFormRef.current, currentTranscriptRef.current) !== signature);
				}
				setServerDraftSyncState("saved"); setLastServerDraftSavedAt(savedAtIso);
				onSaveSuccess?.(serverDraft);
				try {
					broadcastClinicalEntityChange({
						entityType: "visit_draft",
						entityId: effectiveVisitId,
						patientId: effectivePatientId || undefined,
						updatedAt: savedAtIso,
					});
				} catch (broadcastErr) {
					logger.warn("[useVisitSaveExecutor] Failed to broadcast clinical entity change:", broadcastErr);
				}
				return { success: true };
			} catch (syncError) {
				logger.warn("[useVisitSaveExecutor] Failed to sync visit draft, queuing locally:", syncError);
				try { await queueSave(); return { success: true, queued: true, reason: "offline_queued" }; }
				catch (queueErr) {
					logger.warn("[useVisitSaveExecutor] Failed to enqueue local draft after sync error:", queueErr);
					if (isMountedRef.current) setSaveState("error");
					setServerDraftSyncState("error"); onSaveError?.(syncError);
					if (!opts?.silent && !silent) showToast("Не удалось сохранить черновик: нет связи с сервером. Данные остались в окне — проверьте сеть и нажмите «Повторить».", "error", 4000);
					return { success: false, error: "Не удалось сохранить черновик — нет связи с сервером. Данные остались в окне." };
				}
			}
			};

			const pending = runSave();
			inFlightSaveRef.current = pending;
			try {
				return await pending;
			} finally {
				if (inFlightSaveRef.current === pending) {
					inFlightSaveRef.current = null;
				}
			}
		},
		[canSave, computeSignature, visitId, activeVisit, patientId, organizationId, selectedSpecialty, setVisitNoteForm, setSaveState, setLastSavedAt, setHasUnsavedChanges, setServerDraftSyncState, setLastServerDraftSavedAt, onSaveSuccess, onSaveError, silent, currentFormRef, currentTranscriptRef, lastSavedSignatureRef, isMountedRef],
	);
}
