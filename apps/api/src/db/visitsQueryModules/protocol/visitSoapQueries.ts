import { createHash } from "node:crypto";
import {
	type VisitDraftAutosave,
	type VisitDraftAutosaveRequest,
	visitDraftAutosaveSchema,
} from "@dental/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { computeDiaryHash } from "../../../services/clinical/signingModules/diaryHashCalculator.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../rls.js";
import * as schema from "../../schema.js";
import type { VisitDraftAutosaveLookup } from "../types.js";

/**
 * Хэш текстового содержимого дневника SOAP для быстрой детекции изменений.
 */
export function hashTranscript(value: string): string {
	return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

/**
 * Получение текущего автосохранения дневника SOAP из базы данных.
 * Семантический интерфейс электронной карты приёма (Мандат 8x, Мандат 8ap).
 */
export async function getVisitDraftAutosaveFromDb(
	organizationId: string,
	visitId: string,
	passedTx?: TenantDb,
): Promise<VisitDraftAutosaveLookup> {
	const run = async (tx: TenantDb): Promise<VisitDraftAutosaveLookup> => {
		const [visit] = await tx
			.select()
			.from(schema.visits)
			.where(
				and(
					eq(schema.visits.id, visitId),
					eq(schema.visits.organizationId, organizationId),
				),
			)
			.limit(1);

		if (!visit) return { outcome: "visit_absent" };
		if (visit.status !== "draft") {
			return {
				outcome: "no_draft",
				visitId: visit.id,
				status: visit.status,
				signedAt: visit.signedAt ? visit.signedAt.toISOString() : null,
			};
		}

		if (isPlainRecord(visit.draftAutosave)) {
			const {
				lastAcceptedMutationId: _ignoredMutationId,
				lastAcceptedAt: _ignoredAcceptedAt,
				...cleanDraft
			} = visit.draftAutosave;
			const parsed = visitDraftAutosaveSchema.strip().safeParse(cleanDraft);
			if (parsed.success) {
				return {
					outcome: "draft",
					serverDraft: parsed.data,
				};
			}
		}

		const [existingDiary] = await tx
			.select({ diagnosisTooth: schema.visitDiaries.diagnosisTooth })
			.from(schema.visitDiaries)
			.where(
				and(
					eq(schema.visitDiaries.visitId, visitId),
					eq(schema.visitDiaries.organizationId, organizationId),
				),
			)
			.limit(1);

		// Черновик есть, автосохранения по нему ещё не было: заготовка собирается из полей самого визита
		return {
			outcome: "draft",
			serverDraft: {
				visitId: visit.id,
				patientId: visit.patientId,
				selectedSpecialty: "therapist", // default fallback
				transcript: visit.transcript || "",
				draft: {
					warnings: [],
					complaint: visit.complaint || "",
					anamnesis: visit.anamnesis || "",
					objectiveStatus: visit.objectiveStatus || "",
					diagnosis: visit.diagnosis || "",
					treatmentPlan: visit.treatmentPlan || "",
					diagnosisTooth: existingDiary?.diagnosisTooth || null,
				},
				baseRevision: visit.revision,
				clientDraftId: null,
				clientSavedAt: null,
				serverSavedAt: visit.updatedAt.toISOString(),
				transcriptHash: "",
			},
		};
	};
	return passedTx ? run(passedTx) : withTenantReadCtx(organizationId, run);
}

/** Семантический алиас для медицинской карты приёма (Мандат 8ap) */
export const getVisitDiaryAutosaveFromDb = getVisitDraftAutosaveFromDb;

/**
 * Атомарное обновление и автосохранение SOAP-протокола дневника визита.
 * Поддерживает автономию врача у кресла (Мандат 8e): мгновенный debounced autosave,
 * отсутствие блокировок и мягкая синхронизация с таблицей visit_diaries.
 */
export async function upsertVisitDraftAutosaveInDb(
	organizationId: string,
	input: VisitDraftAutosaveRequest,
	passedTx?: TenantDb,
): Promise<VisitDraftAutosave> {
	const run = async (tx: TenantDb): Promise<VisitDraftAutosave> => {
		const [visit] = await tx
			.select()
			.from(schema.visits)
			.where(
				and(
					eq(schema.visits.id, input.visitId),
					eq(schema.visits.organizationId, organizationId),
				),
			)
			.orderBy(asc(schema.visits.id))
			.limit(1)
			.for("update");

		if (!visit) throw new Error("Визит не найден");
		if (visit.status === "voided") {
			throw new Error("Прием уже закрыт или аннулирован");
		}

		const rawAutosave = visit.draftAutosave;
		const existingDraftAutosave =
			typeof rawAutosave === "object" && rawAutosave !== null && !Array.isArray(rawAutosave)
				? rawAutosave
				: {};
		const existingMutationId = Reflect.get(existingDraftAutosave, "lastAcceptedMutationId");
		const existingAcceptedAt = Reflect.get(existingDraftAutosave, "lastAcceptedAt");

		const serverDraft: VisitDraftAutosave = {
			visitId: input.visitId,
			patientId: input.patientId,
			selectedSpecialty: input.selectedSpecialty,
			transcript: input.transcript,
			draft: input.draft,
			baseRevision: input.baseRevision ?? null,
			clientDraftId: input.clientDraftId?.trim() || null,
			clientSavedAt: input.clientSavedAt ?? null,
			serverSavedAt: new Date().toISOString(),
			transcriptHash: hashTranscript(
				[
					input.transcript,
					input.draft.complaint,
					input.draft.anamnesis,
					input.draft.objectiveStatus,
					input.draft.diagnosis,
					input.draft.treatmentPlan,
				]
					.filter(Boolean)
					.join("|"),
			),
		};

		const persistedDraft: VisitDraftAutosave & {
			lastAcceptedMutationId?: string | null;
			lastAcceptedAt?: string | null;
		} = {
			...serverDraft,
			...(typeof existingMutationId === "string" && existingMutationId
				? { lastAcceptedMutationId: existingMutationId }
				: {}),
			...(typeof existingAcceptedAt === "string" && existingAcceptedAt
				? { lastAcceptedAt: existingAcceptedAt }
				: {}),
		};

		const now = new Date();
		const nextComplaint = input.draft.complaint?.trim() || visit.complaint || null;
		const nextAnamnesis = input.draft.anamnesis?.trim() || visit.anamnesis || null;
		const nextObjectiveStatus =
			input.draft.objectiveStatus?.trim() || visit.objectiveStatus || null;
		const nextDiagnosis = input.draft.diagnosis?.trim() || visit.diagnosis || null;
		const nextTreatmentPlan =
			input.draft.treatmentPlan?.trim() || visit.treatmentPlan || null;
		const nextTooth =
			input.draft.diagnosisTooth != null && String(input.draft.diagnosisTooth).trim() !== ""
				? String(input.draft.diagnosisTooth).trim()
				: input.draft.toothNumber != null && String(input.draft.toothNumber).trim() !== ""
					? String(input.draft.toothNumber).trim()
					: null;

		if (visit.status === "signed") {
			// Для подписанного визита сохраняем черновик ревизии в draftAutosave (Мандат 8e),
			// не затирая подписанные клинические поля визита и дневника до явного подтверждения («Исправленному верить»).
			const [saved] = await tx
				.update(schema.visits)
				.set({
					draftAutosave: persistedDraft,
					updatedAt: now,
				})
				.where(
					and(
						eq(schema.visits.organizationId, organizationId),
						eq(schema.visits.id, input.visitId),
					),
				)
				.returning({ id: schema.visits.id });

			if (!saved) throw new Error("Визит не найден");
			return serverDraft;
		}

		const [saved] = await tx
			.update(schema.visits)
			.set({
				draftAutosave: persistedDraft,
				transcript: input.transcript,
				complaint: nextComplaint,
				anamnesis: nextAnamnesis,
				objectiveStatus: nextObjectiveStatus,
				diagnosis: nextDiagnosis,
				treatmentPlan: nextTreatmentPlan,
				hygieneIndices:
					input.hygieneIndices ??
					Reflect.get(input.draft, "hygieneIndices") ??
					visit.hygieneIndices ??
					null,
				updatedAt: now,
			})
			.where(
				and(
					eq(schema.visits.organizationId, organizationId),
					eq(schema.visits.id, input.visitId),
				),
			)
			.returning({ id: schema.visits.id });

		if (!saved) throw new Error("Визит не найден");

		// Синхронизация с таблицей visitDiaries (дневники приёма) с изоляцией по зубу (Multi-Tooth ACID)
		if (
			nextComplaint ||
			nextAnamnesis ||
			nextObjectiveStatus ||
			nextDiagnosis ||
			nextTreatmentPlan ||
			nextTooth
		) {
			const toothCondition = nextTooth
				? eq(schema.visitDiaries.diagnosisTooth, nextTooth)
				: isNull(schema.visitDiaries.diagnosisTooth);

			const [existingDiary] = await tx
				.select()
				.from(schema.visitDiaries)
				.where(
					and(
						eq(schema.visitDiaries.visitId, input.visitId),
						eq(schema.visitDiaries.organizationId, organizationId),
						toothCondition,
					),
				)
				.limit(1);

			if (existingDiary && !existingDiary.isLocked) {
				const mergedComplaint = nextComplaint || existingDiary.complaint;
				const mergedAnamnesis = nextAnamnesis || existingDiary.anamnesis;
				const mergedStatusLocalis =
					nextObjectiveStatus || existingDiary.statusLocalis;
				const mergedDiagnosisIcd10 =
					nextDiagnosis || existingDiary.diagnosisIcd10;
				const mergedDiagnosisTooth =
					nextTooth || existingDiary.diagnosisTooth;
				const mergedTreatmentDescription =
					nextTreatmentPlan || existingDiary.treatmentDescription;
				const updatedHash = computeDiaryHash(
					input.visitId,
					visit.patientId,
					mergedComplaint,
					mergedAnamnesis,
					mergedStatusLocalis,
					mergedTreatmentDescription,
					mergedDiagnosisIcd10,
					mergedDiagnosisTooth,
					existingDiary.complications,
					existingDiary.comorbidities,
				);
				await tx
					.update(schema.visitDiaries)
					.set({
						complaint: mergedComplaint,
						anamnesis: mergedAnamnesis,
						statusLocalis: mergedStatusLocalis,
						diagnosisIcd10: mergedDiagnosisIcd10,
						diagnosisTooth: mergedDiagnosisTooth,
						treatmentDescription: mergedTreatmentDescription,
						diaryHash: updatedHash,
						updatedAt: now,
					})
					.where(
						and(
							eq(schema.visitDiaries.id, existingDiary.id),
							eq(schema.visitDiaries.organizationId, organizationId),
							eq(schema.visitDiaries.isLocked, false),
						),
					);
			} else if (!existingDiary) {
				const initialHash = computeDiaryHash(
					input.visitId,
					visit.patientId,
					nextComplaint || null,
					nextAnamnesis || "",
					nextObjectiveStatus || "",
					nextTreatmentPlan || "",
					nextDiagnosis || "",
					nextTooth || null,
				);
				await tx.insert(schema.visitDiaries).values({
					organizationId,
					visitId: input.visitId,
					patientId: visit.patientId,
					complaint: nextComplaint || null,
					anamnesis: nextAnamnesis || "",
					statusLocalis: nextObjectiveStatus || "",
					diagnosisIcd10: nextDiagnosis || "",
					diagnosisTooth: nextTooth || null,
					treatmentDescription: nextTreatmentPlan || "",
					content: "",
					diaryHash: initialHash,
					isLocked: false,
					version: 1,
					createdAt: now,
					updatedAt: now,
				});
			}
		}

		return serverDraft;
	};
	return passedTx ? run(passedTx) : withTenantWriteCtx(organizationId, run);
}

/** Семантический алиас для медицинской карты приёма (Мандат 8ap) */
export const upsertVisitDiaryAutosaveInDb = upsertVisitDraftAutosaveInDb;
