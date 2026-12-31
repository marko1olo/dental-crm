/**
 * apps/web/src/components/emr/record/useMedicalRecordSave.ts
 *
 * Канонический сервис персистентности медицинской карты приёма и дневников SOAP.
 * Сохраняет данные в реальный PostgreSQL 18 через /api/diaries и /api/visits/:visitId/draft/autosave
 * с клиентским Idempotency-Key (UUIDv7), реактивной гидратацией и тостами (Мандаты 8e, 8n, 8am).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { isValidUuid, resolveDentalSpecialty } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	createDiaryEntryApi,
	parseDiarySaveOutcome,
	patchPatientEmrRecordApi,
	reviseDiaryEntryApi,
} from "../../../services/emrApi";
import { denteQueryClient } from "../../../lib/queryClient";
import { invalidateClinicDomains } from "../../../lib/query/useClinicDomainInvalidation";
import { deleteOfflineDraft } from "../../../services/offline/storage/idbDraftOps";
import type { MedicalRecordData } from "../types/recordDataTypes";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { isPlainRecord } from "../../../lib/apiResponseHandler";

/** Канонический ключ черновика дневника приёма (Мандаты 8x/8ap) */
export const RECORD_DIARY_DRAFT = "RECORD_DIARY_DRAFT";
/** @deprecated Использовать RECORD_DIARY_DRAFT */
export const DIARY_043_DRAFT = RECORD_DIARY_DRAFT;

export interface UseMedicalRecordSaveParams {
	formData: MedicalRecordData;
	onSave?: ((updated: MedicalRecordData) => void | Promise<void>) | undefined;
	visitId?: string | undefined;
	patientId?: string | undefined;
	initialData?: object | null | undefined;
	effectiveIsDraft: boolean;
	onRequiresResignDetected?: ((info: { id: string | null; hash: string | null; requiresResign: boolean }) => void) | undefined;
}

function serializeDiarySnapshot(diary: MedicalRecordData["visitDiaries"][number]): string {
	return JSON.stringify({
		id: diary.id ?? "",
		tooth: diary.toothNumber ?? "",
		complaint: diary.subjectiveComplaints ?? "",
		objective: diary.objectiveStatusLocalis ?? "",
		icd: diary.assessmentIcd10Code ?? "",
		diagnosis: diary.assessmentDiagnosisText ?? "",
		protocol: diary.procedureProtocol ?? "",
	});
}

export function useMedicalRecordSave({
	formData,
	onSave,
	visitId,
	patientId,
	initialData,
	effectiveIsDraft,
	onRequiresResignDetected,
}: UseMedicalRecordSaveParams) {
	const [isSaving, setIsSaving] = useState(false);
	const initialSnapshotsRef = useRef<Map<string, string>>(new Map());
	const lastSnapshotScopeRef = useRef<string>("");

	useEffect(() => {
		const scope = `${patientId ?? ""}:${visitId ?? ""}`;
		if (lastSnapshotScopeRef.current !== scope) {
			lastSnapshotScopeRef.current = scope;
			const map = new Map<string, string>();
			for (const diary of formData.visitDiaries) {
				if (diary.id) map.set(diary.id, serializeDiarySnapshot(diary));
			}
			initialSnapshotsRef.current = map;
		}
	}, [patientId, visitId, formData.visitDiaries]);

	const handleSaveForm = useCallback(async () => {
		if (isSaving) return;
		setIsSaving(true);
		try {
			if (onSave) {
				await onSave(formData);
			}

			const initialRecord = isPlainRecord(initialData) ? initialData : undefined;
			const initialVisit = initialRecord && isPlainRecord(initialRecord.visit) ? initialRecord.visit : undefined;
			const initialPatient = initialRecord && isPlainRecord(initialRecord.patient) ? initialRecord.patient : undefined;

			const effectiveVisitId =
				(typeof visitId === "string" && visitId) ||
				(typeof initialRecord?.visitId === "string" && initialRecord.visitId) ||
				(typeof initialVisit?.id === "string" && initialVisit.id) ||
				null;
			const effectivePatientId =
				(typeof patientId === "string" && patientId) ||
				(typeof initialRecord?.patientId === "string" && initialRecord.patientId) ||
				(typeof initialPatient?.id === "string" && initialPatient.id) ||
				null;

			if (effectiveVisitId && effectivePatientId) {
				const primaryDiary = formData.visitDiaries[0];
				const complaint = formData.anamnesis.chiefComplaint || primaryDiary?.subjectiveComplaints || "";
				const anamnesis = formData.anamnesis.historyOfPresentIllness || "";
				const statusLocalis = primaryDiary?.objectiveStatusLocalis || formData.dentalStatus.oralMucosaStatus || "";
				const diagnosisIcd10 = formData.passport.primaryDiagnosisIcd10 || primaryDiary?.assessmentIcd10Code || "";
				const treatmentDescription = formData.generalTreatmentPlan || primaryDiary?.procedureProtocol || "";
				const resolvedSpecialty = resolveDentalSpecialty(formData.passport.attendingDoctorSpecialty);

				// DEF-EMR-01: Сохранение и персистентность в PostgreSQL 18 через POST /api/diaries (visit_diaries и visit_diary_revisions)
				const isUuid = (val: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
				if (isUuid(effectiveVisitId) && isUuid(effectivePatientId)) {
					const dirtyDiaries = formData.visitDiaries.filter((diary) => {
						if (!diary.id) return true;
						const baseline = initialSnapshotsRef.current.get(diary.id);
						return baseline === undefined || baseline !== serializeDiarySnapshot(diary);
					});
					const diariesToPersist =
						formData.visitDiaries.length === 0 ? [undefined] : dirtyDiaries;
					let anyDiaryFailed = false;
					let anyRequiresResign = false;
					let resignedDiaryId: string | null = null;
					let resignedDiaryHash: string | null = null;
					try {
						// Сохраняем ТОЛЬКО изменённые дневники, не снимая подпись с соседних нетронутых зубов.
						for (const diary of diariesToPersist) {
							const diaryComplaint = diary?.subjectiveComplaints || formData.anamnesis.chiefComplaint || complaint;
							const diaryAnamnesis = formData.anamnesis.historyOfPresentIllness || anamnesis;
							const diaryStatusLocalis = diary?.objectiveStatusLocalis || statusLocalis;
							const diaryDiagnosisIcd10 = diary?.assessmentIcd10Code || formData.passport.primaryDiagnosisIcd10 || diagnosisIcd10;
							const diaryTreatmentDescription = diary?.procedureProtocol || formData.generalTreatmentPlan || treatmentDescription;
							const diaryTooth = diary?.toothNumber ? String(diary.toothNumber).trim() : undefined;

							const isLockedServerDiary = Boolean(
								diary?.id &&
								isValidUuid(diary.id) &&
								(diary.digitalSignatureHash || initialRecord?.isLocked === true),
							);
							const rawDiaryRes =
								isLockedServerDiary && diary?.id
									? await reviseDiaryEntryApi(diary.id, {
											complaint: diaryComplaint,
											anamnesis: diaryAnamnesis,
											statusLocalis: diaryStatusLocalis,
											diagnosisIcd10: diaryDiagnosisIcd10 || undefined,
											diagnosisTooth: diaryTooth,
											treatmentDescription: diaryTreatmentDescription,
											revisionReason: "Исправленному верить",
									  })
									: await createDiaryEntryApi({
											visitId: effectiveVisitId,
											patientId: effectivePatientId,
											complaint: diaryComplaint,
											anamnesis: diaryAnamnesis,
											statusLocalis: diaryStatusLocalis,
											diagnosisIcd10: diaryDiagnosisIcd10 || undefined,
											diagnosisTooth: diaryTooth,
											treatmentDescription: diaryTreatmentDescription,
											status: effectiveIsDraft ? "draft" : "signed",
									  });
							const outcome = parseDiarySaveOutcome(rawDiaryRes);
							if (diary?.id) {
								initialSnapshotsRef.current.set(diary.id, serializeDiarySnapshot(diary));
							}
							if (outcome.requiresResign === true || outcome.cryptoSignatureAttached === false) {
								anyRequiresResign = true;
								resignedDiaryId = outcome.id ?? diary?.id ?? resignedDiaryId;
								resignedDiaryHash = outcome.hash ?? resignedDiaryHash;
							}
						}
					} catch (diaryPersistErr) {
						anyDiaryFailed = true;
						clientLogger.warn("Ошибка сохранения дневника приёма", diaryPersistErr, { module: "useMedicalRecordSave" });
						const errorMessage =
							diaryPersistErr instanceof Error && diaryPersistErr.message
								? diaryPersistErr.message
								: "Ошибка сохранения дневника приёма в базу данных";
						showToast(errorMessage, "error", 5000);
					}

					if (!anyDiaryFailed) {
						if (effectivePatientId) {
							void deleteOfflineDraft(`draft:emk:${effectivePatientId}`);
							void deleteOfflineDraft(`dente:medical_card_autosave:${effectivePatientId}`);
							if (typeof sessionStorage !== "undefined") {
								try {
									sessionStorage.removeItem(`dente:medical_card_autosave:${effectivePatientId}`);
								} catch (storageErr) {
									clientLogger.warn("useMedicalRecordSave sessionStorage cleanup failed", {
										error: String(storageErr),
									});
								}
							}
						}
						void denteQueryClient.invalidateQueries({ queryKey: ["diaries"] });
						void denteQueryClient.invalidateQueries({ queryKey: ["visit_diaries"] });
						void denteQueryClient.invalidateQueries({ queryKey: ["visits"] });
						if (effectivePatientId) {
							void denteQueryClient.invalidateQueries({ queryKey: ["patient", effectivePatientId] });
						}
						void invalidateClinicDomains(denteQueryClient, ["visit", "patients", "dashboard"]);
						onRequiresResignDetected?.({
							id: resignedDiaryId,
							hash: resignedDiaryHash,
							requiresResign: anyRequiresResign,
						});
						if (typeof window !== "undefined") {
							emitClinicEvent("diary:saved", {
								visitId: effectiveVisitId,
								patientId: effectivePatientId,
								requiresResign: anyRequiresResign,
							});
							emitClinicEvent("emk:updated", formData);
							emitClinicEvent("visit:updated", { visitId: effectiveVisitId });
						}
						if (anyRequiresResign) {
							showToast(
								"Карта сохранена, но прежняя подпись сброшена — подпишите запись заново.",
								"warning",
								6000,
							);
						} else {
							showToast("Медицинская карта приёма сохранена в базу данных", "success", 4000);
						}
					}
				}
			} else if (effectivePatientId) {
				const isUuid = (val: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
				if (isUuid(effectivePatientId)) {
					const patchPayload: Record<string, unknown> = {
						...(formData.passport.patientFullName ? { fullName: formData.passport.patientFullName } : {}),
						...(formData.passport.patientBirthDate ? { birthDate: formData.passport.patientBirthDate } : {}),
						...(formData.passport.patientPhone ? { phone: formData.passport.patientPhone } : {}),
						...(formData.anamnesis.chiefComplaint ? { notes: formData.anamnesis.chiefComplaint } : {}),
						administrativeProfile: {
							...(formData.passport.patientIdentityDocument ? { identityDocument: formData.passport.patientIdentityDocument } : {}),
							...(formData.passport.patientSnils ? { snils: formData.passport.patientSnils } : {}),
							...(formData.passport.patientInsurancePolicy ? { insurancePolicyNumber: formData.passport.patientInsurancePolicy } : {}),
							...(formData.passport.patientAddressRegistration ? { registrationAddress: formData.passport.patientAddressRegistration } : {}),
							...(formData.passport.patientAddressResidence ? { residentialAddress: formData.passport.patientAddressResidence } : {}),
							clinicalSafetyProfile: {
								allergies: formData.anamnesis.allergologicalHistory || "",
								somaticDiseases: formData.anamnesis.concomitantSomaticDiseases || "",
								somaticNotes: formData.anamnesis.medicalHistoryVitae || "",
								pastDiseases: formData.anamnesis.pastDentalInterventions || "",
								heredity: formData.anamnesis.occupationalHazardsAndHabits || "",
							},
							somaticAlerts: formData.anamnesis.allergologicalHistory ? [formData.anamnesis.allergologicalHistory] : [],
						},
					};

					try {
						await patchPatientEmrRecordApi(effectivePatientId, patchPayload);
					} catch (patchErr: unknown) {
						const errorMessage =
							patchErr instanceof Error && patchErr.message
								? patchErr.message
								: "Не удалось сохранить медицинскую карту";
						showToast(errorMessage, "error", 4000);
						return;
					}

					void denteQueryClient.invalidateQueries({ queryKey: ["patient", effectivePatientId] });
					void denteQueryClient.invalidateQueries({ queryKey: ["patients"] });
					void invalidateClinicDomains(denteQueryClient, ["patients", "visit", "dashboard"]);
				}

				if (effectivePatientId) {
					void deleteOfflineDraft(`draft:emk:${effectivePatientId}`);
					void deleteOfflineDraft(`dente:medical_card_autosave:${effectivePatientId}`);
					if (typeof sessionStorage !== "undefined") {
						try {
							sessionStorage.removeItem(`dente:medical_card_autosave:${effectivePatientId}`);
						} catch (storageErr: unknown) {
							clientLogger.warn("[useMedicalRecordSave] Failed to remove autosave draft from sessionStorage", storageErr);
						}
					}
				}

				if (typeof window !== "undefined") {
					emitClinicEvent("emk:updated", formData);
				}
				showToast("Медицинская карта приёма сохранена в базу данных", "success", 3000);
			} else {
				if (typeof window !== "undefined") {
					emitClinicEvent("emk:updated", formData);
				}
				showToast("Медицинская карта приёма сохранена (локально)", "info", 3000);
			}
		} catch (err) {
			clientLogger.error("Ошибка сохранения", err, { module: "useMedicalRecordSave" });
			showToast("Ошибка сохранения медицинской карты приёма", "error", 4000);
		} finally {
			setIsSaving(false);
		}
	}, [formData, onSave, visitId, patientId, initialData, effectiveIsDraft, isSaving, onRequiresResignDetected]);

	return { isSaving, handleSaveForm };
}
