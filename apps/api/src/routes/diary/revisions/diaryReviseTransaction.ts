import { and, asc, count, eq } from "drizzle-orm";
import { type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { visitDiaries, visitDiaryRevisions } from "../../../db/schema.js";
import {
	computeDiaryHash,
	syncVisitEmkFromDiarySoap,
} from "../../../services/clinical/DiarySigningCeremonyService.js";
import { isDoctorOrClinicalSigner } from "../types.js";
import type { ReviseInputData, ReviseTxResult } from "./revisionsTypes.js";

export async function executeDiaryReviseTx(params: {
	id: string;
	orgId: string;
	userId: string | null;
	role: string;
	body: ReviseInputData;
	tx?: TenantDb;
}): Promise<ReviseTxResult> {
	const { id, orgId, userId, role, body, tx: externalTx } = params;

	const runWrite = async (tx: TenantDb): Promise<ReviseTxResult> => {
		const [existing] = await tx
			.select()
			.from(visitDiaries)
			.where(and(eq(visitDiaries.id, id), eq(visitDiaries.organizationId, orgId)))
			.orderBy(asc(visitDiaries.id))
			.for("update");

		if (!existing) return { kind: "not_found" as const };
		if (!existing.isLocked) return { kind: "not_locked" as const };

		const isAuthorized =
			isDoctorOrClinicalSigner(role) ||
			(Boolean(userId) && (existing.doctorId === userId || existing.authorId === userId || existing.lockedByUserId === userId));
		if (!isAuthorized) return { kind: "forbidden" as const };

		const nextTrayBarcode = body.instrumentTrayBarcode !== undefined ? body.instrumentTrayBarcode.trim() : (existing.instrumentTrayBarcode ?? "");

		const newHash = computeDiaryHash(
			existing.visitId,
			existing.patientId ?? "",
			body.complaint ?? existing.complaint,
			body.anamnesis ?? existing.anamnesis,
			body.statusLocalis ?? existing.statusLocalis,
			body.treatmentDescription ?? existing.treatmentDescription,
			body.diagnosisIcd10 ?? existing.diagnosisIcd10,
			body.diagnosisTooth ?? existing.diagnosisTooth,
			body.complications ?? existing.complications,
			body.comorbidities ?? existing.comorbidities,
		);
		const priorVersion = existing.version ?? 1;

		const updatedRows = await tx
			.update(visitDiaries)
			.set({
				complaint: body.complaint ?? existing.complaint,
				anamnesis: body.anamnesis ?? existing.anamnesis, statusLocalis: body.statusLocalis ?? existing.statusLocalis,
				diagnosisIcd10: body.diagnosisIcd10 ?? existing.diagnosisIcd10, diagnosisTooth: body.diagnosisTooth ?? existing.diagnosisTooth,
				treatmentDescription: body.treatmentDescription ?? existing.treatmentDescription,
				complications: body.complications ?? existing.complications, comorbidities: body.comorbidities ?? existing.comorbidities,
				instrumentTrayBarcode: body.instrumentTrayBarcode !== undefined ? nextTrayBarcode || null : existing.instrumentTrayBarcode,
				diaryHash: newHash, cryptoSignaturePkcs7: null, version: priorVersion + 1, updatedAt: new Date(),
			})
			.where(and(eq(visitDiaries.id, id), eq(visitDiaries.organizationId, orgId), eq(visitDiaries.isLocked, true), eq(visitDiaries.version, priorVersion)))
			.returning({ id: visitDiaries.id });

		if (updatedRows.length === 0) return { kind: "update_lost" as const };

		await tx.insert(visitDiaryRevisions).values({
			organizationId: orgId, diaryId: existing.id,
			previousComplaint: existing.complaint,
			previousAnamnesis: existing.anamnesis,
			previousStatusLocalis: existing.statusLocalis, previousDiagnosisIcd10: existing.diagnosisIcd10,
			previousDiagnosisTooth: existing.diagnosisTooth, previousTreatmentDescription: existing.treatmentDescription,
			previousComplications: existing.complications, previousComorbidities: existing.comorbidities,
			previousInstrumentTrayBarcode: existing.instrumentTrayBarcode, revisionReason: body.revisionReason, revisedByUserId: userId,
		});

		await syncVisitEmkFromDiarySoap(tx, {
			visitId: existing.visitId, organizationId: orgId,
			complaint: body.complaint ?? existing.complaint,
			anamnesis: body.anamnesis ?? existing.anamnesis,
			statusLocalis: body.statusLocalis ?? existing.statusLocalis, diagnosisIcd10: body.diagnosisIcd10 ?? existing.diagnosisIcd10,
			diagnosisTooth: body.diagnosisTooth ?? existing.diagnosisTooth, treatmentDescription: body.treatmentDescription ?? existing.treatmentDescription,
		});

		const [tally] = await tx.select({ total: count() }).from(visitDiaryRevisions).where(and(eq(visitDiaryRevisions.diaryId, existing.id), eq(visitDiaryRevisions.organizationId, orgId)));
		return { kind: "ok" as const, hash: newHash, revisionCount: tally?.total ?? 0 };
	};

	return externalTx ? runWrite(externalTx) : withTenantWriteCtx(orgId, runWrite);
}
