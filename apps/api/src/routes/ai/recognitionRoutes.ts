/**
 * @file apps/api/src/routes/ai/recognitionRoutes.ts
 * @description Fastify routes for AI radiographic & clinical recognition jobs.
 */

import { safeLogError } from "../../observability/logger.js";
import {
	aiRecognitionJobResponseSchema,
	aiRecognitionJobSchema,
	createAiRecognitionJobSchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import {
	createAiRecognitionJobInDb,
	listAiRecognitionJobsFromDb,
} from "../../db/aiQuery.js";
import { getImagingStudyById } from "../../db/imagingQuery.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { registerClinicalAiRoutes } from "./clinicalAiRoutes.js";
import { registerThreeTierPlanRoutes } from "./threeTierPlanRoutes.js";

const aiRecognitionValidationMessage =
	"AI-задача не создана: выберите пациента или снимок и тип черновика.";
const aiRecognitionPatientMissingMessage =
	"Пациент не найден. Выберите пациента из актуальной карты.";
const aiRecognitionStudyMissingMessage =
	"Снимок не найден. Выберите снимок из карты пациента.";
const aiRecognitionStudyPatientMismatchMessage =
	"Снимок привязан к другому пациенту. Проверьте карту перед созданием AI-черновика.";

function sendAiRecognitionScopeError(
	reply: FastifyReply,
	statusCode: 404 | 409,
	message: string,
) {
	return reply.code(statusCode).send({
		error: "AiRecognitionScopeError",
		message,
	});
}

const AI_RECOGNITION_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const AI_RECOGNITION_READ_AUTH = {
	...AI_RECOGNITION_AUTH,
} as const;

export async function registerRecognitionRoutes(app: FastifyInstance): Promise<void> {
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/ai/recognition-jobs",
		permission: { anyOf: ["clinical.read", "workstation.read"] },
		authOptions: AI_RECOGNITION_READ_AUTH,
		handler: async ({ principal, organizationId: orgId, request, reply }) => {
			const staffRole = principal?.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				isMedicalWorker: principal?.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.read",
					role: staffRole,
					message: `Отказ в доступе к задачам распознавания снимков: ${evalAccess.reason}`,
				});
			}
			try {
				return z
					.array(aiRecognitionJobSchema)
					.parse(await listAiRecognitionJobsFromDb(orgId));
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при получении списка задач распознавания ИИ.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/ai/recognition-jobs",
		permission: { anyOf: ["clinical.write", "workstation.write", "settings.write"] },
		authOptions: AI_RECOGNITION_AUTH,
		handler: async ({ principal, organizationId: orgId, runReadTx, request, reply }) => {
			const staffRole = principal?.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				isMedicalWorker: principal?.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.write",
					role: staffRole,
					message: `Отказ в запуске распознавания снимков: ${evalAccess.reason}`,
				});
			}
			try {
				const parsedInput = createAiRecognitionJobSchema.safeParse(request.body);
				if (!parsedInput.success) {
					return reply.code(400).send({
						error: "AiRecognitionValidationError",
						message: aiRecognitionValidationMessage,
					});
				}
				const input = parsedInput.data;
				const scopeResult = await runReadTx(async (tx) => {
					const patient = input.patientId
						? await getPatientByIdFromDb(orgId, input.patientId, tx)
						: null;
					if (input.patientId && !patient) {
						return {
							kind: "error" as const,
							statusCode: 404 as const,
							message: aiRecognitionPatientMissingMessage,
						};
					}
					const imagingStudy = input.imagingStudyId
						? await getImagingStudyById(orgId, input.imagingStudyId, tx)
						: null;
					if (input.imagingStudyId && !imagingStudy) {
						return {
							kind: "error" as const,
							statusCode: 404 as const,
							message: aiRecognitionStudyMissingMessage,
						};
					}
					if (patient && imagingStudy && imagingStudy.patientId !== patient.id) {
						return {
							kind: "error" as const,
							statusCode: 409 as const,
							message: aiRecognitionStudyPatientMismatchMessage,
						};
					}
					return {
						kind: "ok" as const,
						resolvedPatientId:
							patient?.id ?? imagingStudy?.patientId ?? input.patientId ?? null,
					};
				});

				if (scopeResult.kind === "error") {
					return sendAiRecognitionScopeError(
						reply,
						scopeResult.statusCode,
						scopeResult.message,
					);
				}

				const job = await createAiRecognitionJobInDb(orgId, {
					...input,
					patientId: scopeResult.resolvedPatientId,
				});

				return reply
					.code(201)
					.send(aiRecognitionJobResponseSchema.parse({ job }));
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при создании задачи распознавания снимка.",
				});
			}
		},
	});

	await registerClinicalAiRoutes(app);
	await registerThreeTierPlanRoutes(app);
}
