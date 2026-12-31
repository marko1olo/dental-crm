/**
 * apps/api/src/routes/orthodontics/cephRoutes.ts
 *
 * Fastify эндпоинты цефалометрического анализа ТРГ (Мандаты 8b, 8e, 8z).
 * Реальная персистентность 16 ориентиров и угловых расчетов ТРГ в PostgreSQL 18
 * через JSONB профиль пациента `patients.administrative_profile`.
 */

import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, asc, eq } from "drizzle-orm";
import {
	CEPHA29_MAX_BASE64_CHARS,
	cepha29DetectRequestSchema,
} from "@dental/shared/radiology/cepha29Math";
import { defineStreamRoute, defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { updatePatientAdministrativeProfileInDb } from "../../db/patientsQuery.js";
import { patients } from "../../db/schema.js";
import { imagingStudies } from "../../db/schema/imaging.js";
import { createResponseCloseAbortScope } from "../../lib/outboundCircuitBreaker.js";
import { safeLogError } from "../../observability/logger.js";
import {
	Cepha29AbortedError,
	Cepha29InvalidImageError,
	Cepha29ModelUnavailableError,
	Cepha29TimeoutError,
	decodeImageBase64Strict,
	defaultCepha29OnnxEngine,
} from "../../services/radiology/cepha29OnnxEngine.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import { cephAnalysisSaveSchema, patientParamsSchema } from "./types.js";

function asPlainRecord(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return {};
	}
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		out[k] = v;
	}
	return out;
}

function asPlainRecordOrNull(value: unknown): Record<string, unknown> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return null;
	}
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		out[k] = v;
	}
	return out;
}

export function registerCephRoutes(app: FastifyInstance, prefix = "/api/orthodontics") {
	/**
	 * POST /api/orthodontics/ceph/detect-landmarks
	 * Офлайн-детекция 29 цефалометрических ориентиров (23 костных/зубных + 6 мягкотканных)
	 * через `onnxruntime-node` БЕЗ открытой PG-транзакции на время инференса.
	 * Регистрируется ровно один раз без дублирующего `/api/v1` алиаса.
	 */
	if (prefix === "/api/orthodontics") {
		defineStreamRoute(app, {
			method: "POST",
			path: "/api/orthodontics/ceph/detect-landmarks",
		permission: "clinical.read",
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		bodyLimit: CEPHA29_MAX_BASE64_CHARS + 256 * 1024,
		bodySchema: cepha29DetectRequestSchema,
		validationErrorMessage: "Некорректные параметры запроса автоматической разметки ТРГ",
		handler: async ({ organizationId: orgId, body, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					ok: false,
					error: "InvalidIdempotencyKey",
					message: "Некорректный заголовок ключа повтора запроса.",
				});
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			let imageBuffer: Buffer;
			try {
				imageBuffer = decodeImageBase64Strict(body.imageBase64);
			} catch (err: unknown) {
				if (err instanceof Cepha29InvalidImageError) {
					return reply.code(400).send({
						ok: false,
						error: err.code,
						message: err.message,
					});
				}
				request.log.warn({ err: safeLogError(err), orgId }, "Unexpected error decoding ceph base64");
				return reply.code(400).send({
					ok: false,
					error: "InvalidImage",
					message: "Не удалось прочитать изображение ТРГ.",
				});
			}

			const abortScope = createResponseCloseAbortScope(reply.raw);

			try {
				const result = await defaultCepha29OnnxEngine.detect({
					imageBuffer,
					facing: body.facing,
					mode: body.mode,
					...(body.preprocess !== undefined ? { preprocess: body.preprocess } : {}),
					signal: abortScope.signal,
				});
				request.log.info(
					{
						orgId,
						facingUsed: result.facingUsed,
						autoFlipTriggered: result.autoFlipTriggered,
						passCount: result.passCount,
						meanConf16: result.meanConf16,
						meanConfSoft: result.meanConfSoft,
						fallbackUsed: result.fallbackUsed,
						latencyMs: result.latencyMs,
						inferenceMs: result.inferenceMs,
						imageWidth: result.imageWidth,
						imageHeight: result.imageHeight,
					},
					"Cepha29 landmark detection completed",
				);
				return reply.code(200).send(result);
			} catch (err: unknown) {
				if (err instanceof Cepha29InvalidImageError) {
					return reply.code(400).send({
						ok: false,
						error: err.code,
						message: err.message,
					});
				}
				if (err instanceof Cepha29ModelUnavailableError) {
					request.log.warn({ err: safeLogError(err), orgId }, "Cepha29 model unavailable");
					return reply.code(503).send({
						ok: false,
						error: err.code,
						message: err.message,
					});
				}
				if (err instanceof Cepha29TimeoutError) {
					request.log.warn({ err: safeLogError(err), orgId }, "Cepha29 inference timed out");
					return reply.code(504).send({
						ok: false,
						error: err.code,
						message: err.message,
					});
				}
				if (err instanceof Cepha29AbortedError) {
					return reply.code(499).send({
						ok: false,
						error: err.code,
						message: err.message,
					});
				}
				request.log.error({ err: safeLogError(err), orgId }, "Cepha29 landmark detection failed");
				return reply.code(500).send({
					ok: false,
					error: "Cepha29DetectionFailed",
					message: "Не удалось выполнить автоматическую разметку ТРГ. Повторите попытку позже.",
				});
			} finally {
				abortScope.cleanup();
			}
		},
		});
	}

	/**
	 * POST /api/orthodontics/:patientId/ceph-analysis
	 * Фиксация цефалометрического исследования ТРГ в карте пациента (PostgreSQL 18).
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: `${prefix}/:patientId/ceph-analysis`,
		permission: "clinical.write",
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		idempotency: "optional_header",
		paramsSchema: patientParamsSchema,
		bodySchema: cephAnalysisSaveSchema,
		validationErrorMessage: "Некорректные параметры цефалометрического анализа",
		execute: async ({ tx, organizationId: orgId, params: { patientId }, body, reply }) => {
			const [patient] = await tx
				.select({
					id: patients.id,
					fullName: patients.fullName,
					administrativeProfile: patients.administrativeProfile,
				})
				.from(patients)
				.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
				.orderBy(asc(patients.id))
				.for("no key update")
				.limit(1);
			if (!patient) {
				return reply.code(404).send({ error: "PatientNotFound", message: "Пациент не найден" });
			}

			if (body.imagingStudyId) {
				const [study] = await tx
					.select({ id: imagingStudies.id })
					.from(imagingStudies)
					.where(
						and(
							eq(imagingStudies.id, body.imagingStudyId),
							eq(imagingStudies.organizationId, orgId),
							eq(imagingStudies.patientId, patientId),
						),
					)
					.limit(1);

				if (!study) {
					return reply.code(404).send({
						error: "ImagingStudyNotFound",
						message: "Рентгенологическое исследование ТРГ не найдено в профиле пациента или принадлежит другой организации",
					});
				}
			}

			const adminProfile = asPlainRecord(patient.administrativeProfile);
			const nowIso = new Date().toISOString();
			const studyId = body.id || `ceph-${randomUUID()}`;

			const studyRecord = {
				id: studyId,
				organizationId: orgId,
				patientId,
				imagingStudyId: body.imagingStudyId ?? null,
				patientName: body.patientName || patient.fullName,
				imageUrl: body.imageUrl ?? null,
				landmarks: body.landmarks ?? {},
				scaleMmPerPixel: body.scaleMmPerPixel ?? 0.15,
				analysis: body.analysis ?? {},
				source: body.source ?? "manual",
				backendUsed: body.backendUsed ?? "Цефалометрический модуль",
				isCalibratedFallback: Boolean(body.isCalibratedFallback),
				placedCount: body.placedCount ?? Object.keys(body.landmarks ?? {}).length,
				latencyMs: body.latencyMs ?? 0,
				savedAt: nowIso,
			};

			const currentOrtho = asPlainRecord(adminProfile.orthodonticProgress);
			const existingHistory = Array.isArray(currentOrtho.cephHistory) ? currentOrtho.cephHistory : [];
			const history = [...existingHistory, studyRecord];

			const updatedOrtho = {
				...currentOrtho,
				cephAnalysis: studyRecord,
				cephHistory: history.slice(-20),
				lastActionDate: nowIso,
				lastActionSummary: `Цефалометрический анализ ТРГ: ${studyRecord.placedCount} ориентиров`,
			};

			await updatePatientAdministrativeProfileInDb(
				orgId,
				patientId,
				{
					...adminProfile,
					orthodonticProgress: updatedOrtho,
				},
				tx,
			);

			if (body.imagingStudyId) {
				const diagnosisObj = asPlainRecordOrNull(body.analysis?.diagnosis);
				const summaryText =
					body.analysis?.clinicalProtocolText ||
					(typeof diagnosisObj?.clinicalProtocolText === "string" ? diagnosisObj.clinicalProtocolText : undefined) ||
					body.analysis?.protocol043Text ||
					(typeof diagnosisObj?.protocol043Text === "string" ? diagnosisObj.protocol043Text : undefined) ||
					body.analysis?.summaryRu ||
					(typeof diagnosisObj?.summaryRu === "string" ? diagnosisObj.summaryRu : undefined) ||
					`Цефалометрический анализ ТРГ (${studyRecord.placedCount} точек)`;
				await tx
					.update(imagingStudies)
					.set({
						aiSummary: summaryText,
					})
					.where(
						and(
							eq(imagingStudies.id, body.imagingStudyId),
							eq(imagingStudies.organizationId, orgId),
							eq(imagingStudies.patientId, patientId),
						),
					);
			}

			return {
				success: true,
				id: studyId,
				savedAt: nowIso,
				study: studyRecord,
			};
		},
	});

	/**
	 * GET /api/orthodontics/:patientId/ceph-analysis
	 * Получение актуального цефалометрического анализа ТРГ из PostgreSQL 18.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: `${prefix}/:patientId/ceph-analysis`,
		permission: "clinical.read",
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		paramsSchema: patientParamsSchema,
		validationErrorMessage: "Некорректный идентификатор пациента",
		query: async ({ tx, organizationId: orgId, params: { patientId }, reply }) => {
			const [patient] = await tx
				.select({
					id: patients.id,
					administrativeProfile: patients.administrativeProfile,
				})
				.from(patients)
				.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
				.limit(1);
			if (!patient) {
				return reply.code(404).send({ error: "PatientNotFound", message: "Пациент не найден" });
			}

			const adminProfile = asPlainRecord(patient.administrativeProfile);
			const orthoProgress = asPlainRecord(adminProfile.orthodonticProgress);
			const study = asPlainRecordOrNull(orthoProgress.cephAnalysis) ?? asPlainRecordOrNull(adminProfile.cephAnalysis) ?? null;

			return {
				success: true,
				study,
			};
		},
	});
}
