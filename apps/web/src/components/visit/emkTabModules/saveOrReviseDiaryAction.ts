/**
 * apps/web/src/components/visit/emkTabModules/saveOrReviseDiaryAction.ts
 *
 * Сервис синхронизации и ревизии дневников приёма с Fastify API / PostgreSQL 18.
 * Автономия врача («Исправленному верить», Мандаты 8e, 8n).
 */

import { isValidUuid } from "@dental/shared";
import { denteQueryClient } from "../../../lib/queryClient";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	createDiaryEntryApi,
	fetchVisitDiaryByVisitIdApi,
	parseDiarySaveOutcome,
	reviseDiaryEntryApi,
	type DiarySaveOutcome,
} from "../../../services/emrApi";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export interface SaveOrReviseDiaryParams {
	readonly effectiveVisitId: string;
	readonly effectivePatientId: string;
	readonly visitNoteForm: Record<string, unknown>;
	readonly effectiveActiveTooth: number | null;
	readonly isSignedVisit: boolean;
	readonly isRevisingVisitNote: boolean;
	readonly onOutcome?: ((outcome: DiarySaveOutcome) => void) | undefined;
}

const isUuid = (val: unknown): val is string =>
	typeof val === "string" &&
	val.trim() === val &&
	isValidUuid(val);

export async function executeSaveOrReviseDiary(
	params: SaveOrReviseDiaryParams,
): Promise<boolean> {
	const {
		effectiveVisitId,
		effectivePatientId,
		visitNoteForm,
		effectiveActiveTooth,
		isSignedVisit,
		isRevisingVisitNote,
		onOutcome,
	} = params;

	if (!isUuid(effectiveVisitId) || !isUuid(effectivePatientId)) {
		showToast(
			"Не указан корректный идентификатор приёма или пациента для сохранения дневника",
			"error",
			5000,
		);
		return false;
	}

	try {
		const complaintText = String(visitNoteForm?.complaint || "").trim();
		const anamnesisText = String(visitNoteForm?.anamnesis || "").trim();
		const statusLocalisText = String(visitNoteForm?.objectiveStatus || "").trim();
		const diagnosisRaw = String(visitNoteForm?.diagnosis || "").trim();
		const diagnosisIcd10Code =
			String(visitNoteForm?.diagnosisIcd10 || "").trim() ||
			diagnosisRaw.match(/^[A-Z]\d{2}(?:\.\d{1,2})?/i)?.[0]?.toUpperCase();
		const treatmentText = String(visitNoteForm?.treatmentPlan || "").trim();
		const toothRaw = effectiveActiveTooth
			? String(effectiveActiveTooth)
			: visitNoteForm?.diagnosisTooth
				? String(visitNoteForm.diagnosisTooth)
				: undefined;

		const idempotencyKey =
			typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
				? crypto.randomUUID()
				: undefined;

		if (isSignedVisit && isRevisingVisitNote) {
			let targetDiaryId: string | null =
				typeof visitNoteForm?.diaryId === "string" && isUuid(visitNoteForm.diaryId)
					? visitNoteForm.diaryId
					: null;

			if (!targetDiaryId) {
				try {
					const diaryLookup = await fetchVisitDiaryByVisitIdApi(effectiveVisitId);
					if (diaryLookup && isUuid(diaryLookup.id)) {
						targetDiaryId = diaryLookup.id;
					}
				} catch (fetchErr) {
					clientLogger.warn(
						"saveOrReviseDiaryAction: ошибка поиска diaryId для ревизии",
						fetchErr,
						{ module: "saveOrReviseDiaryAction" },
					);
				}
			}

			let outcome: DiarySaveOutcome = {};
			if (targetDiaryId) {
				try {
					const rawReviseRes = await reviseDiaryEntryApi(
						targetDiaryId,
						{
							complaint: complaintText,
							anamnesis: anamnesisText,
							statusLocalis: statusLocalisText,
							diagnosisIcd10: diagnosisIcd10Code || undefined,
							diagnosisTooth: toothRaw,
							treatmentDescription: treatmentText,
							revisionReason: "Исправленному верить",
						},
						...(idempotencyKey ? [{ idempotencyKey }] : []),
					);
					const parsed = parseDiarySaveOutcome(rawReviseRes);
					outcome = {
						...parsed,
						id: parsed.id ?? targetDiaryId,
						...(parsed.requiresResign === true || parsed.cryptoSignatureAttached === false
							? { requiresResign: true }
							: {}),
					};
				} catch (reviseErr: unknown) {
					const errorMsg =
						reviseErr instanceof Error && reviseErr.message
							? reviseErr.message
							: "Ошибка сохранения ревизии дневника приёма («Исправленному верить»)";
					clientLogger.warn(
						"saveOrReviseDiaryAction: отказ ревизии дневника в /api/diaries/:id/revise",
						reviseErr,
						{ module: "saveOrReviseDiaryAction" },
					);
					showToast(errorMsg, "error", 5000);
					return false;
				}
			} else {
				try {
					const rawCreateRes = await createDiaryEntryApi(
						{
							visitId: effectiveVisitId,
							patientId: effectivePatientId,
							complaint: complaintText,
							anamnesis: anamnesisText,
							statusLocalis: statusLocalisText,
							diagnosisIcd10: diagnosisIcd10Code || undefined,
							diagnosisTooth: toothRaw,
							treatmentDescription: treatmentText,
							status: "signed",
						},
						...(idempotencyKey ? [{ idempotencyKey }] : []),
					);
					outcome = parseDiarySaveOutcome(rawCreateRes);
				} catch (createErr: unknown) {
					const errorMsg =
						createErr instanceof Error && createErr.message
							? createErr.message
							: "Ошибка сохранения ревизии дневника приёма";
					clientLogger.warn(
						"saveOrReviseDiaryAction: ошибка сохранения ревизии дневника по visitId",
						createErr,
						{ module: "saveOrReviseDiaryAction" },
					);
					showToast(errorMsg, "error", 5000);
					return false;
				}
			}

			onOutcome?.(outcome);
			void denteQueryClient.invalidateQueries({ queryKey: ["diaries"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["visit_diaries"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["visits"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["patient", effectivePatientId] });

			if (typeof window !== "undefined") {
				emitClinicEvent("diary:saved", {
					visitId: effectiveVisitId,
					patientId: effectivePatientId,
					...(outcome.requiresResign !== undefined ? { requiresResign: outcome.requiresResign } : {}),
				});
				emitClinicEvent("emk:updated", { visitId: effectiveVisitId, patientId: effectivePatientId });
				emitClinicEvent("visit:updated", { visitId: effectiveVisitId });
			}

			return true;
		}

		let saveOutcome: DiarySaveOutcome = {};
		try {
			const rawSaveRes = await createDiaryEntryApi(
				{
					visitId: effectiveVisitId,
					patientId: effectivePatientId,
					complaint: complaintText,
					anamnesis: anamnesisText,
					statusLocalis: statusLocalisText,
					diagnosisIcd10: diagnosisIcd10Code || undefined,
					diagnosisTooth: toothRaw,
					treatmentDescription: treatmentText,
					status: isSignedVisit ? "signed" : "draft",
				},
				...(idempotencyKey ? [{ idempotencyKey }] : []),
			);
			saveOutcome = parseDiarySaveOutcome(rawSaveRes);
		} catch (diaryErr: unknown) {
			const errorMsg =
				diaryErr instanceof Error && diaryErr.message
					? diaryErr.message
					: "Ошибка сохранения дневника приёма";
			clientLogger.warn(
				"saveOrReviseDiaryAction: ошибка сохранения дневника",
				diaryErr,
				{ module: "saveOrReviseDiaryAction" },
			);
			showToast(errorMsg, "error", 5000);
			return false;
		}

		onOutcome?.(saveOutcome);
		void denteQueryClient.invalidateQueries({ queryKey: ["diaries"] });
		void denteQueryClient.invalidateQueries({ queryKey: ["visit_diaries"] });
		void denteQueryClient.invalidateQueries({ queryKey: ["visits"] });
		void denteQueryClient.invalidateQueries({ queryKey: ["patient", effectivePatientId] });

		if (typeof window !== "undefined") {
			emitClinicEvent("diary:saved", {
				visitId: effectiveVisitId,
				patientId: effectivePatientId,
				...(saveOutcome.requiresResign !== undefined ? { requiresResign: saveOutcome.requiresResign } : {}),
			});
			emitClinicEvent("emk:updated", { visitId: effectiveVisitId, patientId: effectivePatientId });
			emitClinicEvent("visit:updated", { visitId: effectiveVisitId });
		}

		return true;
	} catch (diaryErr) {
		clientLogger.warn(
			"saveOrReviseDiaryAction: сетевая ошибка сохранения дневника",
			diaryErr,
			{ module: "saveOrReviseDiaryAction" },
		);
		showToast("Сетевая ошибка при сохранении дневника приёма", "error", 5000);
		return false;
	}
}
