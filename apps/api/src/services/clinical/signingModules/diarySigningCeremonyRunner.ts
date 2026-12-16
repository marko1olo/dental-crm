import { and, asc, eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../../../db/rls.js";
import { visitDiaries } from "../../../db/schema.js";
import { Icd10ClinicalValidator } from "../Icd10ClinicalValidator.js";
import type { FastifyBaseLogger } from "fastify";
import { buildEmkDiagnosisText, computeDiaryHash } from "./diaryHashCalculator.js";
import { dispatchDiarySigningSideEffects, type DiarySideEffectsLogger, type DiaryStockDeduction } from "./diarySideEffectsAsyncDispatcher.js";
import { visitDiaryRevisions } from "../../../db/schema.js";
import {
	DiarySigningError, formatDoctorSpecialtyLabel, redactLegacyPinSignature,
	resolveSignatureForStorage, SIMPLE_PIN_EP_MARK, type DiaryDbTransaction,
} from "./signatureTypeVerifier.js";
import { markVisitSigned, recordSigningAuditLog, syncVisitEmkFromDiarySoap } from "./diaryVisitStateSynchronizer.js";

export interface DiarySigningResult {
	diaryId: string; hash: string; lockedAt: Date;
	completedTreatmentItems: number; deductions: DiaryStockDeduction[]; auditLogId: string | null;
	/** true — врач явно подтвердил автоподстановку Z01.2 при пустом диагнозе (флаг confirmIcd10Default). */
	icd10DefaultApplied: boolean;
}

/**
 * Проверка полноты SOAP при подписании (ДЕФЕКТ R26-D2, P1).
 * Раньше церемония проверяла только МКБ-10 и зуб — дневник можно было подписать
 * с пустыми Subjective (жалобы), Objective (status localis) и Plan (описание лечения).
 */
export function validateDiarySoapCompleteness(diary: {
	complaint: string | null; anamnesis: string | null; statusLocalis: string | null; treatmentDescription: string | null;
}): void {
	const missing: string[] = [];
	if (!diary.complaint?.trim()) missing.push("жалобы (Subjective)");
	if (!diary.anamnesis?.trim()) missing.push("анамнез");
	if (!diary.statusLocalis?.trim()) missing.push("status localis (Objective)");
	if (!diary.treatmentDescription?.trim()) missing.push("описание лечения (Plan)");
	if (missing.length > 0) {
		throw new DiarySigningError(
			"SoapIncomplete",
			`Дневник приёма не заполнен полностью — подписание запрещено. Отсутствуют разделы: ${missing.join(", ")}.`,
		);
	}
}

/**
 * Церемония цифрового подписания дневника приёма в транзакции.
 */
export async function runDiarySigningCeremony(
	tx: DiaryDbTransaction,
	params: {
		diaryId: string;
		organizationId: string;
		userId: string | null;
		pkcs7Signature: string | null;
		/**
		 * Явное подтверждение врача на автоподстановку Z01.2 при пустом диагнозе (Мандат 8e).
		 * Без этого флага подписание пустого диагноза — честный отказ (Icd10Required).
		 * С флагом — подстановка выполняется и фиксируется записью в ревизию дневника.
		 */
		confirmIcd10Default?: boolean;
		logger?: FastifyBaseLogger | DiarySideEffectsLogger | undefined;
	},
): Promise<DiarySigningResult> {
	const { diaryId, organizationId, userId } = params;
	const [diary] = await tx
		.select().from(visitDiaries)
		.where(and(eq(visitDiaries.id, diaryId), eq(visitDiaries.organizationId, organizationId)))
		.orderBy(asc(visitDiaries.id))
		.limit(1).for("update");
	if (!diary) throw new DiarySigningError("NotFound", "Дневник приёма не найден. Сохраните черновик и повторите.");
	if (diary.isLocked) throw new DiarySigningError("AlreadyLocked", "Дневник уже подписан.");

	// ДЕФЕКТ R26-D2 (P1): полнота SOAP обязательна для подписания.
	validateDiarySoapCompleteness(diary);

	// ДЕФЕКТ R26-D3 (P0): пустой диагноз больше не подставляется молча.
	const rawIcd10 = diary.diagnosisIcd10?.trim() ?? "";
	const confirmIcd10Default = params.confirmIcd10Default === true;
	let effectiveIcd10: string;
	if (!rawIcd10 && confirmIcd10Default) {
		// Осознанное подтверждение врача: подставляем Z01.2 и фиксируем запись в ревизию
		// дневника — кто и на что заменил пустой диагноз — видно по записям (forensic 043/у).
		await tx.insert(visitDiaryRevisions).values({
			organizationId: organizationId,
			diaryId,
			previousComplaint: diary.complaint,
			previousAnamnesis: diary.anamnesis,
			previousStatusLocalis: diary.statusLocalis,
			previousDiagnosisIcd10: diary.diagnosisIcd10,
			previousDiagnosisTooth: diary.diagnosisTooth,
			previousTreatmentDescription: diary.treatmentDescription,
			previousComplications: diary.complications,
			previousComorbidities: diary.comorbidities,
			previousInstrumentTrayBarcode: diary.instrumentTrayBarcode,
			revisionReason: "Врач подтвердил автоподстановку Z01.2 («Стоматологическое обследование») при пустом диагнозе МКБ-10 при подписании дневника приёма.",
			revisedByUserId: userId,
		});
		effectiveIcd10 = "Z01.2";
	} else {
		const validation = Icd10ClinicalValidator.validate(diary.diagnosisIcd10, diary.diagnosisTooth?.trim() || undefined);
		if (!validation.isValid) {
			// Пустой код при отсутствии подтверждения врача — честный отказ (Icd10Required).
			throw new DiarySigningError(validation.errorCode, validation.errorMessage);
		}
		effectiveIcd10 = validation.normalizedCode;
	}
	const icd10DefaultApplied = !rawIcd10 && confirmIcd10Default;

	const hash = computeDiaryHash(
		diary.visitId,
		diary.patientId ?? "",
		diary.complaint,
		diary.anamnesis,
		diary.statusLocalis,
		diary.treatmentDescription,
		effectiveIcd10,
		diary.diagnosisTooth,
		diary.complications,
		diary.comorbidities,
	);
	const lockedAt = new Date();
	const sig = params.pkcs7Signature;
	const finalizedSignature = typeof sig === "string" && sig.startsWith(`${SIMPLE_PIN_EP_MARK}|`) && sig.endsWith("|")
		? `${sig}${hash.slice(0, 12)}` : sig;

	const lockedRows = await tx.update(visitDiaries).set({
		isLocked: true, lockedAt, lockedByUserId: userId, coSignedByUserId: userId,
		authorId: userId, doctorId: userId, diagnosisIcd10: effectiveIcd10, diaryHash: hash,
		cryptoSignaturePkcs7: finalizedSignature, updatedAt: lockedAt,
	}).where(and(eq(visitDiaries.id, diaryId), eq(visitDiaries.organizationId, organizationId), eq(visitDiaries.isLocked, false)))
	.returning({ id: visitDiaries.id });
	if (lockedRows.length === 0) throw new DiarySigningError("AlreadyLocked", "Дневник подписан и заблокирован.");

	const sideEffects = await dispatchDiarySigningSideEffects(tx, {
		organizationId,
		visitId: diary.visitId,
		userId,
		logger: params.logger,
	});
	const auditLogId = await recordSigningAuditLog(tx, {
		organizationId, patientId: diary.patientId, diaryId, userId, action: "VISIT_SIGNED_AND_LOCKED",
	});

	if (diary.visitId) {
		await syncVisitEmkFromDiarySoap(tx, {
			visitId: diary.visitId, organizationId, complaint: diary.complaint, anamnesis: diary.anamnesis, statusLocalis: diary.statusLocalis,
			diagnosisIcd10: effectiveIcd10, diagnosisTooth: diary.diagnosisTooth, treatmentDescription: diary.treatmentDescription,
		});
		await markVisitSigned(tx, { visitId: diary.visitId, organizationId, lockedAt });
	}

	return {
		diaryId, hash, lockedAt, completedTreatmentItems: sideEffects.completedTreatmentItems,
		deductions: sideEffects.deductions, auditLogId, icd10DefaultApplied,
	};
}

export class DiarySigningCeremonyService {
	static computeHash = computeDiaryHash;
	static resolveSignature = resolveSignatureForStorage;
	static redactSignature = redactLegacyPinSignature;
	static formatSpecialty = formatDoctorSpecialtyLabel;
	static buildEmkDiagnosis = buildEmkDiagnosisText;
	static syncVisitEmk = syncVisitEmkFromDiarySoap;
	static runCeremony = runDiarySigningCeremony;
	static validateClinicalProtocol = Icd10ClinicalValidator.validate;
	static isDentalIcd10 = Icd10ClinicalValidator.isDentalIcd10;
	static isToothSpecificDiagnosis = Icd10ClinicalValidator.isToothSpecificDiagnosis;
	static isValidFdiTooth = Icd10ClinicalValidator.isValidFdiTooth;
	static parseAndValidateTeeth = Icd10ClinicalValidator.parseAndValidateTeeth;

	static async signDiary(params: Parameters<typeof runDiarySigningCeremony>[1]): Promise<DiarySigningResult> {
		return await withTenantWriteCtx(params.organizationId, (tx) => runDiarySigningCeremony(tx, params));
	}
}
