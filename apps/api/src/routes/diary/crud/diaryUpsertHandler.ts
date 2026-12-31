import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { defineTenantMutation } from "../../../core/routeFactories.js";
import type { TenantDb } from "../../../db/client.js";
import { visits } from "../../../db/schema.js";
import { unguardedBypassAllowed } from "../../../security/bypass.js";
import { evaluateClinicalAccess } from "../../../security/medicalSecrecyWarden.js";
import { DiarySigningError } from "../../../services/clinical/DiarySigningCeremonyService.js";
import { sendDiaryNotSavedReply } from "../signing/handleSigningError.js";
import {
	DIARY_CLINIC_UNKNOWN_SAVE_MESSAGE,
	DIARY_SIGNING_ROLE_MESSAGE,
	diaryUpsertSchema,
	isDoctorOrClinicalSigner,
} from "../types.js";
import {
	DiaryLockedUseReviseError,
	type DiaryUpsertData,
	executeSaveOrSignDiaryTx,
} from "./saveOrSignDiaryTx.js";

async function runDiaryUpsertCore(params: {
	tx: TenantDb;
	orgId: string;
	userId: string | null;
	data: DiaryUpsertData;
	signerAuthorized: boolean;
	reply: FastifyReply;
}): Promise<Record<string, unknown> | undefined> {
	const { tx, orgId, userId, data, signerAuthorized, reply } = params;
	const [visitForDiary] = await tx
		.select({ id: visits.id, patientId: visits.patientId })
		.from(visits)
		.where(and(eq(visits.id, data.visitId), eq(visits.organizationId, orgId)))
		.limit(1);
	if (!visitForDiary) {
		reply.code(403).send({
			error: "VisitNotInClinic",
			message: "Приём не найден в этой клинике — дневник приёма к нему не привязать.",
		});
		return undefined;
	}
	if (visitForDiary.patientId !== data.patientId) {
		reply.code(400).send({
			error: "PatientVisitMismatch",
			message: "Пациент в запросе не совпадает с карточкой этого приёма.",
		});
		return undefined;
	}

	const saved = await executeSaveOrSignDiaryTx({
		data,
		orgId,
		userId,
		tx,
		signerAuthorized,
		redirectLockedDraftToRevise: true,
	});
	return {
		success: true,
		id: saved.diaryId,
		hash: saved.signing?.hash ?? saved.draftHash ?? null,
		requiresResign: saved.requiresResign,
	};
}

async function handleDiarySigningErrorReply(err: unknown, reply: FastifyReply): Promise<boolean> {
	if (err instanceof DiaryLockedUseReviseError) {
		reply.code(409).send({
			error: "DiaryLockedUseRevise",
			diaryId: err.diaryId,
			revisePath: `/api/diaries/${err.diaryId}/revise`,
			message: err.message,
		});
		return true;
	}
	if (err instanceof DiarySigningError) {
		if (err.code === "AlreadyLocked") {
			reply.code(403).send({ error: "DiaryLocked", message: err.message });
			return true;
		}
		if (err.code === "DoctorOrClinicalSignerRequired") {
			reply.code(403).send({ error: "DoctorOrClinicalSignerRequired", message: err.message });
			return true;
		}
		if (
			[
				"Icd10Required",
				"Icd10Invalid",
				"SoapIncomplete",
				"ToothRequired",
				"ToothInvalid",
				"PepDoctorForbidden",
			].includes(err.code)
		) {
			reply.code(422).send({ error: err.code, message: err.message });
			return true;
		}
		if (err.code === "PinRejected") {
			reply.code(403).send({ error: "PinRejected", message: err.message });
			return true;
		}
		if (err.code === "NotSaved") {
			return sendDiaryNotSavedReply(reply);
		}
		reply.code(404).send({ error: "NotFound", message: err.message });
		return true;
	}
	return false;
}

export function registerDiaryUpsertRoute(app: FastifyInstance): void {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/diaries",
		idempotency: "required_header",
		authOptions: {
			requireStaffToken: true,
			missingOrgPayload: {
				error: "OrgRequired",
				message: DIARY_CLINIC_UNKNOWN_SAVE_MESSAGE,
			},
		},
		permission: {
			customCheck: (principal, _request, reply) => {
				const evalAccess = evaluateClinicalAccess(principal.role, {
					clinicalRole: principal.clinicalRole ?? null,
					canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
					isMedicalWorker: principal.isMedicalWorker,
				});
				if (
					!evalAccess.hasClinicalAccess &&
					!unguardedBypassAllowed("DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS")
				) {
					reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.diary.write",
						role: principal.role,
						message: `Отказ в записи дневника приёма: ${evalAccess.reason}. Набранный текст остаётся в форме, не закрывайте окно приёма.`,
					});
					return false;
				}
				return true;
			},
		},
		bodySchema: diaryUpsertSchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage:
			"Проверьте поля дневника приёма. Нужны корректные visitId и patientId (UUID).",
		onHandlerError: (err, reply) => handleDiarySigningErrorReply(err, reply),
		handler: async ({
			tx,
			principal,
			organizationId: orgId,
			idempotencyKey,
			body: data,
			reply,
		}) => {
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}
			const userId = principal.userId;
			const role = principal.role || "assistant";
			data.organizationId = orgId;

			const signerAuthorized = isDoctorOrClinicalSigner(role, {
				clinicalRole: principal.clinicalRole ?? null,
				canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
				isMedicalWorker: principal.isMedicalWorker,
			});

			if (data.status === "signed" && !signerAuthorized) {
				reply.code(403).send({
					error: "OnlyDoctorsCanSign",
					message: DIARY_SIGNING_ROLE_MESSAGE,
				});
				return undefined;
			}

			return await runDiaryUpsertCore({ tx, orgId, userId, data, signerAuthorized, reply });
		},
	});
}
