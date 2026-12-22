/**
 * @file apps/api/src/routes/ai/clinicalAiRoutes.ts
 * @description Fastify routes for clinical AI dictation parsing, visit SOAP drafting, visit flow orchestration,
 * and treatment plan / post-visit personalization.
 */

import { safeLogError } from "../../observability/logger.js";
import {
	treatmentPlanPayloadSchema,
	treatmentPlanValidateAndCommentRequestSchema,
	visitFlowRequestSchema,
	visitNoteDraftRequestSchema,
	visitNoteDraftSchema,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { agentRouterClient } from "../../ai/agentRouterClient.js";
import { runWithAiPrivacyContext } from "../../ai/privacy/index.js";
import {
	buildDictationSystemPrompt,
	type DictationParseResult,
	type ParserContext,
} from "../../ai/dictationParser.js";
import { parseDictationLocally } from "../../ai/dictationParser/parserEngine.js";
import type { SmartAction } from "../../ai/dictationParser/types.js";
import { personalizePostVisitRecommendations } from "../../ai/postVisitPersonalize.js";
import { personalizeTreatmentPlan } from "../../ai/treatmentPlanPersonalize.js";
import { validateAndCommentTreatmentPlan } from "../../ai/treatmentPlanValidatorAndCommenter.js";
import { buildVisitDraftFromTranscript } from "../../ai/visitDraft.js";
import { runVisitFlow } from "../../ai/visitFlowOrchestrator.js";
import { defineStreamRoute } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { clinics, imagingAnnotations, imagingStudies, patients } from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";

const parseDictationSchema = z
	.object({
		text: z.string().min(1).max(20_000),
		type: z.enum(["schedule", "patient", "visit"]),
		volumeContext: z
			.object({
				studyId: z.string().uuid(),
				seriesId: z.string().max(120).optional(),
				organizationId: z.string().uuid(),
				patientId: z.string().uuid(),
				coordinates: z
					.record(z.string().max(64), z.number().finite().min(-10_000).max(10_000))
					.refine((rec) => Object.keys(rec).length <= 32, "Слишком много координат")
					.optional(),
			})
			.strict()
			.optional(),
	})
	.strict();

const postVisitPersonalizeSchema = z
	.object({
		careTopic: z.string().max(500),
		procedureName: z.string().max(500),
		toothOrArea: z.string().max(200),
		doctorFullName: z.string().max(200),
	})
	.strict();

const visitNoteDraftValidationMessage =
	"Черновик приема не собран: передайте текст диктовки и специальность врача.";
const aiRecognitionPatientMissingMessage =
	"Пациент не найден. Выберите пациента из актуальной карты.";

function sendVisitNoteDraftScopeError(
	reply: FastifyReply,
	statusCode: 404,
	message: string,
) {
	return reply.code(statusCode).send({
		error: "VisitNoteDraftScopeError",
		message,
	});
}

async function resolveClinicTimeZone(
	runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>,
	organizationId: string,
	logError: (obj: Record<string, unknown>, msg: string) => void,
): Promise<string | null> {
	try {
		return await runReadTx(async (tx) => {
			const [clinic] = await tx
				.select({ timezone: clinics.timezone })
				.from(clinics)
				.where(eq(clinics.organizationId, organizationId))
				.limit(1);
			return clinic?.timezone ?? null;
		});
	} catch (err: unknown) {
		logError({ err }, "[Dente] resolveClinicTimeZone failed");
		return null;
	}
}

const dictationLlmResultSchema = z.record(z.string(), z.unknown());

function parseDictationLlmJson(rawJson: string): DictationParseResult {
	const parsed: unknown = JSON.parse(rawJson);
	const result = dictationLlmResultSchema.safeParse(parsed);
	if (!result.success) {
		throw new Error("Некорректный формат JSON в ответе распознавания");
	}
	return result.data;
}

async function parseDictationWithLlmFallback(
	transcript: string,
	context: ParserContext,
	timeZone: string | null,
	scope: { organizationId: string; userId?: string | null | undefined },
): Promise<DictationParseResult> {
	const modelName =
		process.env.DENTAL_DICTATION_MODEL?.trim() || "qwen/qwen3.6-27b";
	const systemPrompt = buildDictationSystemPrompt(context, timeZone);
	const response = await agentRouterClient.createChatCompletion({
		model: modelName,
		temperature: 0.1,
		organizationId: scope.organizationId,
		userId: scope.userId,
		feature: "dictation_parse",
		messages: [
			{ role: "system", content: systemPrompt },
			{ role: "user", content: `Текст диктовки: "${transcript}"` },
		],
	});
	const content = response.choices?.[0]?.message?.content;
	if (!content) {
		throw new Error("Пустой ответ сервиса распознавания диктовки");
	}
	try {
		return parseDictationLlmJson(content.trim());
	} catch {
		const match = content.match(/\{[\s\S]*\}/);
		if (match?.[0]) {
			return parseDictationLlmJson(match[0]);
		}
		throw new Error("Некорректный формат JSON в ответе распознавания");
	}
}

export async function registerClinicalAiRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/ai/parse-dictation",
		permission: "clinical.write",
		bodySchema: parseDictationSchema,
		validationErrorCode: "ParseDictationValidationError",
		validationErrorMessage: "Неверный формат для AI-разбора.",
		handler: async ({ principal, organizationId, body, runReadTx, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "Unauthorized", message: "Контекст клиники не определён." });
			}
			const orgId = organizationId;
			try {
				const { text, type, volumeContext } = body;
				let dictationKnownPiiNames: string[] | undefined;
				if (volumeContext) {
					if (volumeContext.organizationId !== orgId) {
						return reply.code(403).send({
							error: "TenantMismatch",
							message: "Контекст снимка не принадлежит текущей клинике.",
						});
					}
					const scopedPatient = await runReadTx((tx) =>
						getPatientByIdFromDb(orgId, volumeContext.patientId, tx),
					);
					if (!scopedPatient) {
						return reply.code(404).send({
							error: "PatientNotFound",
							message: "Пациент для аннотации снимка не найден в клинике.",
						});
					}
					if (scopedPatient.fullName) {
						dictationKnownPiiNames = [scopedPatient.fullName];
					}
				}

				const result = await runWithAiPrivacyContext(
					{
						organizationId: orgId,
						...(principal?.userId ? { userId: principal.userId } : {}),
						feature: "dictation_parse",
						...(dictationKnownPiiNames ? { knownPiiNames: dictationKnownPiiNames } : {}),
					},
					async (): Promise<DictationParseResult | SmartAction> => {
						const localResult = parseDictationLocally(text, type);
						if (localResult) {
							return localResult;
						}
						const timeZone = await resolveClinicTimeZone(
							runReadTx,
							orgId,
							(obj, msg) => request.log.warn(obj, msg),
						);
						return parseDictationWithLlmFallback(text, type, timeZone, {
							organizationId: orgId,
							userId: principal?.userId ?? null,
						});
					},
				);

				const resultRecord = isPlainRecord(result) ? result : undefined;
				const rawToothUpdates = Array.isArray(resultRecord?.toothUpdates)
					? resultRecord.toothUpdates
					: [];
				const toothUpdates = rawToothUpdates.filter(
					(u): u is { code: string; state: string } =>
						isPlainRecord(u) && typeof u.code === "string" && typeof u.state === "string",
				);
				const emkRecord = isPlainRecord(resultRecord?.emkUpdates)
					? resultRecord.emkUpdates
					: undefined;
				const emkComplaint =
					typeof emkRecord?.complaint === "string" ? emkRecord.complaint : undefined;

				if (
					volumeContext &&
					toothUpdates.length > 0 &&
					orgId === volumeContext.organizationId
				) {
					const scopeCheck = await runWriteTx(async (tx) => {
						const [patientRow] = await tx
							.select({ id: patients.id })
							.from(patients)
							.where(
								and(
									eq(patients.id, volumeContext.patientId),
									eq(patients.organizationId, orgId),
								),
							)
							.limit(1);
						if (!patientRow) {
							return "patient_not_found" as const;
						}
						const [studyRow] = await tx
							.select({ id: imagingStudies.id, patientId: imagingStudies.patientId })
							.from(imagingStudies)
							.where(
								and(
									eq(imagingStudies.id, volumeContext.studyId),
									eq(imagingStudies.organizationId, orgId),
								),
							)
							.limit(1);
						if (!studyRow) {
							return "study_not_found" as const;
						}
						if (studyRow.patientId !== volumeContext.patientId) {
							return "study_patient_mismatch" as const;
						}
						const valuesToInsert = toothUpdates.map((update) => ({
							organizationId: orgId,
							patientId: volumeContext.patientId,
							studyId: volumeContext.studyId,
							annotationType: "tooth" as const,
							toothCode: update.code,
							coordinates: volumeContext.coordinates || null,
							notes: emkComplaint || update.state,
						}));
						await tx.insert(imagingAnnotations).values(valuesToInsert);
						return "ok" as const;
					});
					if (scopeCheck === "patient_not_found") {
						return reply.code(404).send({
							error: "PatientNotFound",
							message: "Пациент для аннотации снимка не найден.",
						});
					}
					if (scopeCheck === "study_not_found") {
						return reply.code(404).send({
							error: "StudyNotFound",
							message: "Снимок для аннотации не найден.",
						});
					}
					if (scopeCheck === "study_patient_mismatch") {
						return reply.code(409).send({
							error: "StudyPatientMismatch",
							message: "Снимок принадлежит другому пациенту.",
						});
					}
				}

				return reply.send(result);
			} catch (err: unknown) {
				request.log.error({ err: safeLogError(err) }, "Raw DB error sanitized");
				return reply.code(500).send({
					error: "ParseDictationError",
					message: "Ошибка разбора диктовки. Повторите попытку.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/ai/visit-note-draft",
		permission: "clinical.read",
		bodySchema: visitNoteDraftRequestSchema,
		validationErrorCode: "VisitNoteDraftValidationError",
		validationErrorMessage: visitNoteDraftValidationMessage,
		handler: async ({ principal, organizationId, body, runReadTx, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "Unauthorized", message: "Контекст клиники не определён." });
			}
			const orgId = organizationId;
			try {
				const patient = await runReadTx((tx) =>
					getPatientByIdFromDb(orgId, body.patientId, tx),
				);
				if (!patient) {
					return sendVisitNoteDraftScopeError(
						reply,
						404,
						aiRecognitionPatientMissingMessage,
					);
				}

				return visitNoteDraftSchema.parse(
					await runWithAiPrivacyContext(
						{
							organizationId: orgId,
							...(principal?.userId ? { userId: principal.userId } : {}),
							feature: "visit_draft",
							knownPiiNames: patient.fullName ? [patient.fullName] : undefined,
						},
						() => buildVisitDraftFromTranscript(body.transcript, body.specialty),
					),
				);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при генерации черновика дневника приёма.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/ai/visit-flow",
		permission: "clinical.write",
		bodySchema: visitFlowRequestSchema,
		validationErrorCode: "VisitFlowValidationError",
		validationErrorMessage: "Некорректные параметры для AI-оркестрации визита.",
		handler: async ({ principal, organizationId, body, runReadTx, request, reply }) => {
			try {
				const knownPiiNames: string[] = [];
				if (body.doctorFullName) {
					knownPiiNames.push(body.doctorFullName);
				}
				if (organizationId && body.patientId) {
					const targetPatientId = body.patientId;
					const patientRow = await runReadTx((tx) =>
						getPatientByIdFromDb(organizationId, targetPatientId, tx),
					);
					if (patientRow?.fullName) {
						knownPiiNames.push(patientRow.fullName);
					}
				}
				const result = await runWithAiPrivacyContext(
					{
						...(organizationId ? { organizationId } : {}),
						...(principal?.userId ? { userId: principal.userId } : {}),
						feature: "visit_flow",
						...(knownPiiNames.length > 0 ? { knownPiiNames } : {}),
					},
					() => runVisitFlow(body),
				);
				return reply.send(result);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при выполнении клинического AI-сценария.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/ai/treatment-plan-personalize",
		permission: "clinical.read",
		bodySchema: treatmentPlanPayloadSchema,
		validationErrorCode: "TreatmentPlanValidationError",
		validationErrorMessage: "Некорректный план лечения для ИИ-персонализации.",
		handler: async ({ principal, organizationId, body, request, reply }) => {
			try {
				const knownPiiNames = body.doctorFullName?.trim()
					? [body.doctorFullName.trim()]
					: undefined;
				const result = await runWithAiPrivacyContext(
					{
						...(organizationId ? { organizationId } : {}),
						...(principal?.userId ? { userId: principal.userId } : {}),
						feature: "treatment_plan_personalize",
						...(knownPiiNames ? { knownPiiNames } : {}),
					},
					() => personalizeTreatmentPlan(body),
				);
				return reply.send(result);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при персонализации плана лечения.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/ai/treatment-plan-validate-and-comment",
		permission: "clinical.read",
		bodySchema: treatmentPlanValidateAndCommentRequestSchema,
		validationErrorCode: "TreatmentPlanValidationError",
		validationErrorMessage:
			"Некорректный формат плана лечения для клинической валидации и ИИ-комментария.",
		handler: async ({ principal, organizationId, body, request, reply }) => {
			try {
				const knownPiiNames = body.patientContext?.patientName
					? [body.patientContext.patientName]
					: undefined;
				const result = await runWithAiPrivacyContext(
					{
						...(organizationId ? { organizationId } : {}),
						...(principal?.userId ? { userId: principal.userId } : {}),
						feature: "treatment_plan_commentary",
						knownPiiNames,
					},
					() => validateAndCommentTreatmentPlan(body),
				);
				return reply.send(result);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при валидации и ИИ-комментировании плана лечения.",
				});
			}
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/ai/post-visit-personalize",
		permission: "clinical.read",
		bodySchema: postVisitPersonalizeSchema,
		validationErrorCode: "PostVisitPersonalizeValidationError",
		validationErrorMessage: "Некорректные параметры для ИИ-рекомендаций после приема.",
		handler: async ({ principal, organizationId, body, request, reply }) => {
			try {
				const knownPiiNames = body.doctorFullName.trim()
					? [body.doctorFullName.trim()]
					: undefined;
				const result = await runWithAiPrivacyContext(
					{
						...(organizationId ? { organizationId } : {}),
						...(principal?.userId ? { userId: principal.userId } : {}),
						feature: "post_visit_personalize",
						...(knownPiiNames ? { knownPiiNames } : {}),
					},
					() => personalizePostVisitRecommendations(body),
				);
				return reply.send(result);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при персонализации рекомендаций после приёма.",
				});
			}
		},
	});
}
