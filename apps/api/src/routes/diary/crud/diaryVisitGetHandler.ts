import { and, asc, desc, eq } from "drizzle-orm";
import type { TenantQueryContext } from "../../../core/routeFactories.js";
import { users, visitDiaries, visits } from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { auditMedicalAccessFromRequest } from "../../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../../security/medicalSecrecyWarden.js";
import {
	formatDoctorSpecialtyLabel,
	redactLegacyPinSignature,
} from "../../../services/clinical/DiarySigningCeremonyService.js";
import { diaryVisitParamsSchema } from "../types.js";

export async function handleDiaryVisitGet({
	organizationId: orgId,
	principal,
	tx,
	request: req,
	reply,
	afterRead,
}: TenantQueryContext): Promise<void> {
	const parsedVisitParams = diaryVisitParamsSchema.safeParse(req.params);
	if (!parsedVisitParams.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Идентификатор приёма в адресе должен быть UUID (visitId).",
		});
	}
	const { visitId } = parsedVisitParams.data;

	const staffRole = principal.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal.clinicalRole ?? null,
		canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
		isMedicalWorker: principal.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		afterRead(() =>
			auditMedicalAccessFromRequest(req, {
				organizationId: orgId,
				patientId: "unknown",
				action: "ACCESS_DENIED_DIARY",
				diagnosis: "Попытка несанкционированного доступа к дневнику приёма",
			}),
		);
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.diary.read",
			role: staffRole,
			message: `Отказ в доступе к дневнику приёма: ${evalAccess.reason}`,
		});
	}

	const [visitRow] = await tx
		.select()
		.from(visits)
		.where(and(eq(visits.id, visitId), eq(visits.organizationId, orgId)))
		.limit(1);
	if (!visitRow) {
		return reply.code(404).send({
			error: "VisitNotFound",
			message: "Приём не найден в этой клинике, дневник приёма открыть нельзя.",
		});
	}

	const allDiaries = await tx
		.select()
		.from(visitDiaries)
		.where(and(eq(visitDiaries.visitId, visitId), eq(visitDiaries.organizationId, orgId)))
		.orderBy(desc(visitDiaries.isLocked), desc(visitDiaries.updatedAt), asc(visitDiaries.id));

	const queryObj = isPlainRecord(req.query) ? req.query : null;
	const requestedTooth = queryObj && typeof queryObj.tooth === "string" ? queryObj.tooth.trim() : "";
	const requestedDiaryId = queryObj && typeof queryObj.diaryId === "string" ? queryObj.diaryId.trim() : "";
	const diary =
		(requestedDiaryId ? allDiaries.find((d) => d.id === requestedDiaryId) : undefined) ??
		(requestedTooth ? allDiaries.find((d) => (d.diagnosisTooth ?? "").trim() === requestedTooth) : undefined) ??
		allDiaries[0];

	const autosaveObj = isPlainRecord(visitRow.draftAutosave)
		? visitRow.draftAutosave
		: null;
	const autosaveDraft = autosaveObj && isPlainRecord(autosaveObj.draft)
		? autosaveObj.draft
		: null;
	const readDraftStr = (key: string): string =>
		autosaveDraft && typeof autosaveDraft[key] === "string" ? autosaveDraft[key] : "";
	const fallbackComplaint = visitRow.complaint || readDraftStr("complaint");
	const fallbackAnamnesis = visitRow.anamnesis || readDraftStr("anamnesis");
	const fallbackObjectiveStatus = visitRow.objectiveStatus || readDraftStr("objectiveStatus");
	const fallbackDiagnosis = visitRow.diagnosis || readDraftStr("diagnosis");
	const fallbackTreatmentPlan = visitRow.treatmentPlan || readDraftStr("treatmentPlan");

	if (!diary) {
		if (fallbackAnamnesis || fallbackObjectiveStatus || fallbackDiagnosis || fallbackTreatmentPlan || fallbackComplaint) {
			return reply.send({
				diary: {
					id: null, organizationId: orgId, visitId: visitRow.id, patientId: visitRow.patientId,
					anamnesis: [fallbackComplaint, fallbackAnamnesis].filter(Boolean).join("\n\n") || "",
					statusLocalis: fallbackObjectiveStatus, diagnosisIcd10: fallbackDiagnosis, diagnosisTooth: "",
					treatmentDescription: fallbackTreatmentPlan, complications: "", comorbidities: "", content: "",
					isLocked: false, lockedAt: null, diaryHash: null, instrumentTrayBarcode: null, version: 1,
					cryptoSignaturePkcs7: null, requiresResign: false, isSynced: false, createdAt: visitRow.createdAt, updatedAt: visitRow.updatedAt,
				},
			});
		}
		return reply.send({ diary: null });
	}

	afterRead(() =>
		auditMedicalAccessFromRequest(req, {
			organizationId: orgId,
			patientId: visitRow.patientId ?? diary.patientId,
			action: "VIEW_CLINICAL_DIARY",
			diagnosis: diary.diagnosisIcd10 ? `${diary.diagnosisIcd10} (${diary.diagnosisTooth ? `зуб ${diary.diagnosisTooth}` : "без зуба"})` : "Дневник приёма",
		}),
	);

	const signingUserId = diary.doctorId ?? diary.lockedByUserId ?? diary.authorId ?? diary.draftAuthorId ?? null;
	let doctorFullName: string | null = null;
	let doctorSpecialty: string | null = null;
	if (typeof signingUserId === "string" && signingUserId.length > 0) {
		const [docUser] = await tx
			.select({ fullName: users.fullName, specialties: users.specialties })
			.from(users)
			.where(and(eq(users.id, signingUserId), eq(users.organizationId, orgId)))
			.limit(1);
		if (docUser) {
			doctorFullName = typeof docUser.fullName === "string" && docUser.fullName.trim() ? docUser.fullName.trim() : null;
			doctorSpecialty = formatDoctorSpecialtyLabel(docUser.specialties);
		}
	}

	const serializedDiaries = allDiaries.map((row) => ({
		...row,
		cryptoSignaturePkcs7: redactLegacyPinSignature(row.cryptoSignaturePkcs7),
		requiresResign: Boolean(row.isLocked && !row.cryptoSignaturePkcs7),
	}));
	const hasRequiresResign = serializedDiaries.some((row) => row.requiresResign);

	return reply.send({
		diary: {
			...diary,
			cryptoSignaturePkcs7: redactLegacyPinSignature(diary.cryptoSignaturePkcs7),
			requiresResign: Boolean(diary.isLocked && !diary.cryptoSignaturePkcs7),
			doctorFullName,
			doctorSpecialty,
		},
		diaries: serializedDiaries,
		hasRequiresResign,
	});
}
