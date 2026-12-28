import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { safeLogError } from "../../observability/logger.js";
import { z } from "zod";
import { definePublicRoute, defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { isValidUuid } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { recentPatientViewBodySchema } from "./types.js";

const CLINICAL_DIAGNOSIS_AUTH = {
	requireStaffToken: true,
} as const;

class ClinicalDiagnosisRouteError extends Error {
	readonly statusCode: number;
	readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "ClinicalDiagnosisRouteError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

const catalog804nQuerySchema = z
	.object({
		q: z.string().max(200).optional(),
		category: z.string().max(120).optional(),
	})
	.strict();

const icd10QuerySchema = z
	.object({
		q: z.string().max(200).optional(),
		group: z.string().max(120).optional(),
	})
	.strict();

/**
 * Diagnostic, statutory classification, and patient history route handlers.
 * (Order 804n, ICD-10 nomenclature, recent patient cards, and lost patient analytics).
 */
export async function registerClinicalDiagnosisRoutes(app: FastifyInstance) {
	// STATUTORY CLINICAL CATALOGS (Order 804n, ICD-10, 1-Click EMR Protocols)
	const handleGet804nCatalog = async (
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const parsedQuery = catalog804nQuerySchema.safeParse(request.query ?? {});
		if (!parsedQuery.success) {
			return reply.status(400).send({
				error: "ValidationError",
				message: "Некорректные параметры запроса справочника 804н.",
			});
		}
		const query = parsedQuery.data;
		const { getStatutory804nCatalog } = await import(
			"../../services/clinical/statutoryCatalogs.js"
		);
		const items = getStatutory804nCatalog({
			...(query.q ? { q: query.q } : {}),
			...(query.category ? { category: query.category } : {}),
		});
		return reply.status(200).send(items);
	};

	definePublicRoute(app, {
		method: "GET",
		path: "/api/clinical/804n",
		handler: async ({ request, reply }) => handleGet804nCatalog(request, reply),
	});
	definePublicRoute(app, {
		method: "GET",
		path: "/api/clinical/nomenclature",
		handler: async ({ request, reply }) => handleGet804nCatalog(request, reply),
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/clinical/icd10",
		handler: async ({ request, reply }) => {
			const parsedQuery = icd10QuerySchema.safeParse(request.query ?? {});
			if (!parsedQuery.success) {
				return reply.status(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса справочника МКБ-10.",
				});
			}
			const query = parsedQuery.data;
			const { getStatutoryIcd10Catalog } = await import(
				"../../services/clinical/statutoryCatalogs.js"
			);
			const items = getStatutoryIcd10Catalog({
				...(query.q ? { q: query.q } : {}),
				...(query.group ? { group: query.group } : {}),
			});
			return reply.status(200).send(items);
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/hr/recent-patients",
		permission: { anyOf: ["clinical.read", "patients.read"] },
		authOptions: { requireStaffToken: true },
		handler: async ({ principal, organizationId, tx, request, reply }) => {
			try {
				const userId = principal?.userId;
				if (!organizationId || !userId) {
					return reply.status(401).send({
						error: "Unauthorized",
						message: "Не удалось определить организацию или идентификатор сотрудника.",
					});
				}
				const { getRecentPatientHistoryFromDb } = await import(
					"../../db/recentPatientHistoryQuery.js"
				);
				const rows = await getRecentPatientHistoryFromDb(organizationId, userId, tx);
				return reply.status(200).send(rows);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Внутренняя ошибка сервера при получении недавних пациентов.",
				});
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/hr/recent-patients",
		permission: { anyOf: ["clinical.read", "patients.read", "patients.write"] },
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		onHandlerError: (err, reply) => {
			if (err instanceof ClinicalDiagnosisRouteError) {
				reply.status(err.statusCode).send({
					error: err.code,
					message: err.message,
				});
				return true;
			}
			reply.request.log.error({ err: safeLogError(err) }, "Raw DB error sanitized");
			reply.status(500).send({
				error: "InternalServerError",
				message: "Внутренняя ошибка сервера при записи открытия карточки пациента.",
			});
			return true;
		},
		handler: async ({ principal, organizationId, tx, request, reply }) => {
			const userId = principal?.userId;
			if (!organizationId || !userId) {
				throw new ClinicalDiagnosisRouteError(
					401,
					"Unauthorized",
					"Не удалось определить организацию или идентификатор сотрудника.",
				);
			}
			const parsedBody = recentPatientViewBodySchema.safeParse(
				request.body ?? {},
			);
			if (!parsedBody.success) {
				throw new ClinicalDiagnosisRouteError(
					400,
					"PatientIdRequired",
					"Не указан пациент, карточку которого открыли.",
				);
			}
			const patientId =
				typeof parsedBody.data.patientId === "string"
					? parsedBody.data.patientId.trim()
					: "";
			if (!patientId) {
				throw new ClinicalDiagnosisRouteError(
					400,
					"PatientIdRequired",
					"Не указан пациент, карточку которого открыли.",
				);
			}
			if (!isValidUuid(patientId)) {
				throw new ClinicalDiagnosisRouteError(
					400,
					"ValidationError",
					"Идентификатор пациента должен быть корректным UUID.",
				);
			}
			const { recordPatientViewInDb } = await import(
				"../../db/recentPatientHistoryQuery.js"
			);
			const result = await recordPatientViewInDb(organizationId, userId, patientId, tx);
			if (!result.recorded) {
				throw new ClinicalDiagnosisRouteError(
					404,
					"PatientNotFound",
					"Пациент не найден в этой клинике.",
				);
			}
			return reply.status(200).send({ recorded: true });
		},
	});

	// COMPETITOR FEATURE #6: маркетинг::фильтр_потерянных_пациентов_в_отчете
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/analytics/lost-patients-filters",
		permission: "clinical.read",
		authOptions: CLINICAL_DIAGNOSIS_AUTH,
		handler: async ({ principal, tx, organizationId, request, reply }) => {
			try {
				const staffRole = principal?.role ?? request.user?.role ?? null;
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole: principal?.clinicalRole ?? null,
					canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
					isMedicalWorker: principal?.isMedicalWorker,
				});
				if (!evalAccess.hasClinicalAccess) {
					reply.code(403);
					return {
						error: "PermissionDenied",
						permission: "clinical.analytics.read",
						role: staffRole,
						message:
							"Доступ к фильтрам потерянных пациентов ограничен 152-ФЗ и 323-ФЗ ст. 13: требуются права клинического персонала.",
					};
				}

				const { getLostPatientsFiltersFromDb } = await import(
					"../../db/lostPatientsFiltersQuery.js"
				);
				return getLostPatientsFiltersFromDb(organizationId, tx);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				reply.code(500);
				return {
					error: "InternalServerError",
					message: "Внутренняя ошибка сервера при фильтрации потерянных пациентов.",
				};
			}
		},
	});
}
