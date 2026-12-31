import { createHash } from "node:crypto";
import { extractGostCmsMetadata } from "@dental/shared";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { visitDiaries, visitDiaryRevisions } from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	computeDiaryHash,
	syncVisitEmkFromDiarySoap,
} from "../../../services/clinical/DiarySigningCeremonyService.js";
import { type DiarySignerPrincipalExtra, isDoctorOrClinicalSigner } from "../types.js";
import type { ReviseInputData, ReviseTxResult } from "./revisionsTypes.js";

const diaryReviseLog = createApiLogger("diaryReviseTransaction");

export async function archiveSignedDiaryRevisionInTx(
	tx: TenantDb,
	params: {
		existing: typeof visitDiaries.$inferSelect;
		orgId: string;
		userId: string | null;
		newHash: string;
		revisionReason?: string | undefined;
		revisedAt: Date;
	},
): Promise<{ previousVersion: number; revisionChainHash: string }> {
	const { existing, orgId, userId, newHash, revisionReason, revisedAt } = params;
	const priorVersion = existing.version ?? 1;

	const [lastRevision] = await tx
		.select({ revisionChainHash: visitDiaryRevisions.revisionChainHash })
		.from(visitDiaryRevisions)
		.where(
			and(
				eq(visitDiaryRevisions.organizationId, orgId),
				eq(visitDiaryRevisions.diaryId, existing.id),
			),
		)
		.orderBy(desc(visitDiaryRevisions.revisedAt), desc(visitDiaryRevisions.createdAt))
		.limit(1);

	let previousCertSerial: string | null = null;
	if (existing.cryptoSignaturePkcs7) {
		try {
			const meta = extractGostCmsMetadata(
				Buffer.from(existing.cryptoSignaturePkcs7, "base64"),
			);
			previousCertSerial = meta.certificateSerialNumber ?? null;
		} catch (err: unknown) {
			diaryReviseLog.warn(
				{ err: safeLogError(err), diaryId: existing.id },
				"Не удалось извлечь серийный номер предыдущей УКЭП при ревизии дневника",
			);
		}
	}

	const prevRevisionChainHash = lastRevision?.revisionChainHash ?? null;
	const revisionChainHash = createHash("sha256")
		.update(
			[
				prevRevisionChainHash ?? "GENESIS",
				existing.id,
				String(priorVersion),
				existing.diaryHash ?? "",
				newHash,
				revisionReason ?? "",
				userId ?? "",
				revisedAt.toISOString(),
			].join("|"),
			"utf8",
		)
		.digest("hex");

	await tx.insert(visitDiaryRevisions).values({
		organizationId: orgId,
		diaryId: existing.id,
		previousComplaint: existing.complaint,
		previousAnamnesis: existing.anamnesis,
		previousStatusLocalis: existing.statusLocalis,
		previousDiagnosisIcd10: existing.diagnosisIcd10,
		previousDiagnosisTooth: existing.diagnosisTooth,
		previousTreatmentDescription: existing.treatmentDescription,
		previousComplications: existing.complications,
		previousComorbidities: existing.comorbidities,
		previousInstrumentTrayBarcode: existing.instrumentTrayBarcode,
		revisionReason,
		previousVersion: priorVersion,
		previousDiaryHash: existing.diaryHash ?? null,
		newDiaryHash: newHash,
		previousCryptoSignaturePkcs7: existing.cryptoSignaturePkcs7 ?? null,
		previousCertSerial,
		previousSignedAt: existing.lockedAt ?? null,
		prevRevisionChainHash,
		revisionChainHash,
		revisedByUserId: userId,
		revisedAt,
	});

	return { previousVersion: priorVersion, revisionChainHash };
}

export async function executeDiaryReviseTx(params: {
	id: string;
	orgId: string;
	userId: string | null;
	role: string;
	body: ReviseInputData;
	tx?: TenantDb;
	signerExtra?: DiarySignerPrincipalExtra | undefined;
}): Promise<ReviseTxResult> {
	const { id, orgId, userId, role, body, tx: externalTx, signerExtra } = params;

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
			isDoctorOrClinicalSigner(role, signerExtra) ||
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
		const revisedAt = new Date();

		const updatedRows = await tx
			.update(visitDiaries)
			.set({
				complaint: body.complaint ?? existing.complaint,
				anamnesis: body.anamnesis ?? existing.anamnesis, statusLocalis: body.statusLocalis ?? existing.statusLocalis,
				diagnosisIcd10: body.diagnosisIcd10 ?? existing.diagnosisIcd10, diagnosisTooth: body.diagnosisTooth ?? existing.diagnosisTooth,
				treatmentDescription: body.treatmentDescription ?? existing.treatmentDescription,
				complications: body.complications ?? existing.complications, comorbidities: body.comorbidities ?? existing.comorbidities,
				instrumentTrayBarcode: body.instrumentTrayBarcode !== undefined ? nextTrayBarcode || null : existing.instrumentTrayBarcode,
				diaryHash: newHash, cryptoSignaturePkcs7: null, version: priorVersion + 1, updatedAt: revisedAt,
			})
			.where(and(eq(visitDiaries.id, id), eq(visitDiaries.organizationId, orgId), eq(visitDiaries.isLocked, true), eq(visitDiaries.version, priorVersion)))
			.returning({ id: visitDiaries.id });

		if (updatedRows.length === 0) return { kind: "update_lost" as const };

		await archiveSignedDiaryRevisionInTx(tx, {
			existing,
			orgId,
			userId,
			newHash,
			revisionReason: body.revisionReason,
			revisedAt,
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
