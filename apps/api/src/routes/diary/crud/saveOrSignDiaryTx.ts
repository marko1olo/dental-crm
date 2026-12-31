import { and, asc, eq } from "drizzle-orm";
import { type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { visitDiaries, visits } from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { createApiLogger } from "../../../observability/index.js";
import {
	computeDiaryHash,
	DiarySigningError,
	type DiarySigningResult,
	resolveSignatureForStorage,
	runDiarySigningCeremony,
	syncVisitEmkFromDiarySoap,
} from "../../../services/clinical/DiarySigningCeremonyService.js";
import { archiveSignedDiaryRevisionInTx } from "../revisions/diaryReviseTransaction.js";
import type { z } from "zod";
import type { diaryUpsertSchema } from "../types.js";

const logger = createApiLogger("saveOrSignDiaryTx");

export type DiaryUpsertData = z.infer<typeof diaryUpsertSchema>;

export interface SaveOrSignOutcome {
	diaryId: string;
	signing: DiarySigningResult | null;
	draftHash: string | null;
	requiresResign: boolean;
}

export class DiaryLockedUseReviseError extends Error {
	constructor(
		readonly diaryId: string,
		message: string,
	) {
		super(message);
		this.name = "DiaryLockedUseReviseError";
	}
}

export async function executeSaveOrSignDiaryTx(params: {
	data: DiaryUpsertData;
	orgId: string;
	userId: string | null;
	tx?: TenantDb;
	signerAuthorized?: boolean | undefined;
	redirectLockedDraftToRevise?: boolean | undefined;
}): Promise<SaveOrSignOutcome> {
	const { data, orgId, userId, signerAuthorized, redirectLockedDraftToRevise } = params;
	const isSigning = data.status === "signed";

	const runInTx = async (tx: TenantDb): Promise<SaveOrSignOutcome> => {
		const targetTooth = data.diagnosisTooth?.trim() || null;

		// Единая детерминированная выборка всех дневников визита с FOR UPDATE (1 SELECT вместо 3!)
		const candidateDiaries = await tx
			.select()
			.from(visitDiaries)
			.where(
				and(
					eq(visitDiaries.visitId, data.visitId),
					eq(visitDiaries.organizationId, orgId),
				),
			)
			.orderBy(asc(visitDiaries.id))
			.for("update");

		let existing: typeof visitDiaries.$inferSelect | undefined;
		if (targetTooth) {
			existing =
				candidateDiaries.find((d) => d.diagnosisTooth === targetTooth) ??
				candidateDiaries.find((d) => !d.diagnosisTooth && !d.isLocked);
		} else {
			existing =
				candidateDiaries.find((d) => d.diagnosisTooth === null) ??
				(candidateDiaries.length === 1 ? candidateDiaries[0] : undefined) ??
				candidateDiaries.find((d) => !d.diagnosisTooth && !d.isLocked);
		}

		let diaryId: string;
		let savedRow: typeof visitDiaries.$inferSelect | undefined;
		if (existing) {
			if (existing.isLocked && isSigning) {
				throw new DiarySigningError("AlreadyLocked", "Дневник уже подписан.");
			}
			if (existing.isLocked && !isSigning && signerAuthorized === false) {
				throw new DiarySigningError(
					"DoctorOrClinicalSignerRequired",
					"Изменить уже подписанный дневник приёма может только лечащий врач или уполномоченный руководитель с правом подписи.",
				);
			}
			if (existing.isLocked && !isSigning && redirectLockedDraftToRevise === true) {
				throw new DiaryLockedUseReviseError(
					existing.id,
					"Дневник приёма уже подписан. Для внесения правки с пометкой «Исправленному верить» используйте маршрут ревизии.",
				);
			}

			const priorVersion = existing.version ?? 1;
			const updateData: Partial<typeof visitDiaries.$inferInsert> = {
				updatedAt: new Date(),
				draftAuthorId: userId,
				...(existing.isLocked ? { version: priorVersion + 1 } : {}),
			};
			if (!existing.authorId) updateData.authorId = userId;
			if (!existing.doctorId) updateData.doctorId = userId;
			if (data.complaint !== undefined) updateData.complaint = data.complaint;
			if (data.anamnesis !== undefined) updateData.anamnesis = data.anamnesis;
			if (data.statusLocalis !== undefined) updateData.statusLocalis = data.statusLocalis;
			if (data.diagnosisIcd10 !== undefined) updateData.diagnosisIcd10 = data.diagnosisIcd10;
			if (data.diagnosisTooth !== undefined) updateData.diagnosisTooth = data.diagnosisTooth;
			if (data.treatmentDescription !== undefined) updateData.treatmentDescription = data.treatmentDescription;
			if (data.complications !== undefined) updateData.complications = data.complications;
			if (data.comorbidities !== undefined) updateData.comorbidities = data.comorbidities;
			if (data.instrumentTrayBarcode !== undefined) updateData.instrumentTrayBarcode = data.instrumentTrayBarcode.trim() || null;

			const updatedRows = await tx
				.update(visitDiaries)
				.set(updateData)
				.where(and(eq(visitDiaries.id, existing.id), eq(visitDiaries.organizationId, orgId)))
				.returning();
			if (updatedRows.length === 0 || !updatedRows[0]) {
				throw new DiarySigningError("NotSaved", "Дневник приёма не удалось обновить на сервере.");
			}
			savedRow = updatedRows[0];
			diaryId = existing.id;
		} else {
			const inserted = await tx
				.insert(visitDiaries)
				.values({
					organizationId: orgId, visitId: data.visitId, patientId: data.patientId,
					complaint: data.complaint, anamnesis: data.anamnesis, statusLocalis: data.statusLocalis,
					diagnosisIcd10: data.diagnosisIcd10, diagnosisTooth: data.diagnosisTooth,
					treatmentDescription: data.treatmentDescription, complications: data.complications,
					comorbidities: data.comorbidities, draftAuthorId: userId, authorId: userId, doctorId: userId,
					instrumentTrayBarcode: typeof data.instrumentTrayBarcode === "string" ? data.instrumentTrayBarcode.trim() || null : (data.instrumentTrayBarcode ?? null),
				})
				.returning();
			if (!inserted[0]?.id) throw new DiarySigningError("NotSaved", "Дневник приёма не удалось сохранить на сервере.");
			savedRow = inserted[0];
			diaryId = inserted[0].id;
		}

		const [currentVisit] = await tx
			.select({ draftAutosave: visits.draftAutosave, revision: visits.revision })
			.from(visits)
			.where(and(eq(visits.id, data.visitId), eq(visits.organizationId, orgId)))
			.limit(1);

		// Собираем консолидированный диагноз визита из уже заблокированных строк candidateDiaries + savedRow (0 доп. SELECT!)
		const toothDiagnosesMap = new Map<string, string>();
		for (const d of candidateDiaries) {
			const effective = d.id === savedRow.id ? savedRow : d;
			if (effective.diagnosisIcd10) {
				const key = effective.diagnosisTooth?.trim() || "general";
				toothDiagnosesMap.set(
					key,
					effective.diagnosisTooth
						? `${effective.diagnosisIcd10} (${effective.diagnosisTooth})`
						: effective.diagnosisIcd10,
				);
			}
		}
		if (!existing && savedRow.diagnosisIcd10) {
			const key = savedRow.diagnosisTooth?.trim() || "general";
			toothDiagnosesMap.set(
				key,
				savedRow.diagnosisTooth
					? `${savedRow.diagnosisIcd10} (${savedRow.diagnosisTooth})`
					: savedRow.diagnosisIcd10,
			);
		}
		const consolidatedDiagnosis =
			toothDiagnosesMap.size > 1
				? Array.from(toothDiagnosesMap.values()).join(", ")
				: "";
		const singleToothDiagnosis =
			toothDiagnosesMap.size === 1 ? savedRow.diagnosisTooth : null;
		const resolvedVisitDiagnosis =
			consolidatedDiagnosis ||
			(savedRow.diagnosisIcd10 && singleToothDiagnosis
				? `${savedRow.diagnosisIcd10} (${singleToothDiagnosis})`
				: (savedRow.diagnosisIcd10 || data.diagnosisIcd10));

		const rawDraftAutosave: unknown = currentVisit?.draftAutosave;
		if (rawDraftAutosave !== undefined && rawDraftAutosave !== null && !isPlainRecord(rawDraftAutosave)) {
			logger.warn(
				{
					organizationId: orgId,
					visitId: data.visitId,
					payloadType: Array.isArray(rawDraftAutosave) ? "array" : typeof rawDraftAutosave,
				},
				"Corrupted non-object visits.draft_autosave detected during diary save; rebuilding autosave object",
			);
		}
		const existingDraftAutosave: Record<string, unknown> = isPlainRecord(rawDraftAutosave)
			? rawDraftAutosave
			: {};
		const rawNestedDraft: unknown = existingDraftAutosave.draft;
		if (rawNestedDraft !== undefined && rawNestedDraft !== null && !isPlainRecord(rawNestedDraft)) {
			logger.warn(
				{
					organizationId: orgId,
					visitId: data.visitId,
					payloadType: Array.isArray(rawNestedDraft) ? "array" : typeof rawNestedDraft,
				},
				"Corrupted non-object visits.draft_autosave.draft detected during diary save; rebuilding draft object",
			);
		}
		const existingDraftObj: Record<string, unknown> = isPlainRecord(rawNestedDraft)
			? rawNestedDraft
			: {};
		const updatedDraftAutosave = {
			...existingDraftAutosave,
			visitId: data.visitId,
			patientId: data.patientId,
			selectedSpecialty:
				typeof existingDraftAutosave.selectedSpecialty === "string" && existingDraftAutosave.selectedSpecialty
					? existingDraftAutosave.selectedSpecialty
					: "therapist",
			transcript: typeof existingDraftAutosave.transcript === "string" ? existingDraftAutosave.transcript : "",
			draft: {
				...existingDraftObj,
				...(data.complaint !== undefined ? { complaint: data.complaint } : {}),
				...(data.anamnesis !== undefined ? { anamnesis: data.anamnesis } : {}),
				...(data.statusLocalis !== undefined ? { objectiveStatus: data.statusLocalis } : {}),
				...(data.diagnosisIcd10 !== undefined ? { diagnosis: resolvedVisitDiagnosis } : {}),
				...(data.treatmentDescription !== undefined ? { treatmentPlan: data.treatmentDescription } : {}),
			},
			baseRevision: currentVisit?.revision ?? null,
			serverSavedAt: new Date().toISOString(),
		};

		const visitSyncData: Partial<typeof visits.$inferInsert> = {
			updatedAt: new Date(),
			draftAutosave: updatedDraftAutosave,
		};
		if (data.complaint !== undefined) visitSyncData.complaint = data.complaint;
		if (data.anamnesis !== undefined) visitSyncData.anamnesis = data.anamnesis;
		if (data.statusLocalis !== undefined) visitSyncData.objectiveStatus = data.statusLocalis;
		if (data.diagnosisIcd10 !== undefined) visitSyncData.diagnosis = resolvedVisitDiagnosis;
		if (data.treatmentDescription !== undefined) visitSyncData.treatmentPlan = data.treatmentDescription;
		await tx.update(visits).set(visitSyncData).where(and(eq(visits.id, data.visitId), eq(visits.organizationId, orgId)));

		if (!isSigning) {
			if (!savedRow) return { diaryId, signing: null, draftHash: null, requiresResign: false };
			const revisedAt = new Date();
			const draftHash = computeDiaryHash(
				savedRow.visitId,
				savedRow.patientId ?? "",
				savedRow.complaint,
				savedRow.anamnesis,
				savedRow.statusLocalis,
				savedRow.treatmentDescription,
				savedRow.diagnosisIcd10,
				savedRow.diagnosisTooth,
				savedRow.complications,
				savedRow.comorbidities,
			);
			const editedLockedDiary = Boolean(existing?.isLocked);
			if (existing && editedLockedDiary) {
				// Сохраняем криптодоказательство предыдущей подписанной редакции в цепочке ревизий и снимаем старую УКЭП с новой редакции
				await archiveSignedDiaryRevisionInTx(tx, {
					existing,
					orgId,
					userId,
					newHash: draftHash,
					revisionReason: "Клиническое дополнение дневника приёма врачом («Исправленному верить»)",
					revisedAt,
				});
			}
			await tx
				.update(visitDiaries)
				.set({
					diaryHash: draftHash,
					...(editedLockedDiary ? { cryptoSignaturePkcs7: null } : {}),
					updatedAt: revisedAt,
				})
				.where(and(eq(visitDiaries.id, diaryId), eq(visitDiaries.organizationId, orgId)));
			await syncVisitEmkFromDiarySoap(tx, {
				visitId: savedRow.visitId,
				organizationId: orgId,
				complaint: savedRow.complaint,
				anamnesis: savedRow.anamnesis,
				statusLocalis: savedRow.statusLocalis,
				diagnosisIcd10: consolidatedDiagnosis || savedRow.diagnosisIcd10,
				diagnosisTooth: consolidatedDiagnosis ? null : savedRow.diagnosisTooth,
				treatmentDescription: savedRow.treatmentDescription,
			});
			return { diaryId, signing: null, draftHash, requiresResign: editedLockedDiary };
		}

		const resolvedPost = await resolveSignatureForStorage({
			pkcs7Signature: data.pkcs7Signature ?? null, userId, organizationId: orgId, diaryHashForMark: null, executor: tx,
		});
		if (!resolvedPost.ok) {
			const errCode = resolvedPost.code === "PepDoctorForbidden" ? "PepDoctorForbidden" : ["PinInvalid", "PinNotSet", "PinRequired", "UserRequired"].includes(resolvedPost.code) ? "PinRejected" : "NotFound";
			throw new DiarySigningError(errCode, resolvedPost.message);
		}
		const signing = await runDiarySigningCeremony(tx, {
			diaryId,
			organizationId: orgId,
			userId,
			pkcs7Signature: resolvedPost.stored,
			confirmIcd10Default: data.confirmIcd10Default === true,
		});
		return { diaryId, signing, draftHash: null, requiresResign: false };
	};

	return params.tx
		? await runInTx(params.tx)
		: await withTenantWriteCtx(orgId, runInTx);
}
