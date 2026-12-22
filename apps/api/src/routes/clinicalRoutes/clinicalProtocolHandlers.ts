import {
	clinicalRuleEvaluationInputSchema,
	clinicalRuleEvaluationResponseSchema,
	clinicalRuleSchema,
	createClinicalRuleSchema,
	updateClinicalRuleSchema,
} from "@dental/shared";
import { safeLogError } from "../../observability/logger.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import {
	ClinicalRuleNotFoundError,
	createClinicalRuleInDb,
	deleteClinicalRuleInDb,
	evaluateClinicalRulesInDb,
	getClinicalRules,
	updateClinicalRuleInDb,
} from "../../db/clinicalQuery.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import {
	UUID_PATTERN,
	clinicalRuleEvaluationValidationMessage,
	clinicalRuleMutationValidationMessage,
	parseClinicalPayload,
	resolveClinicalStaffRole,
} from "./types.js";

const CLINICAL_PROTOCOL_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const CLINICAL_TEMPLATES_AUTH = {
	allowClinicTokenWithoutStaff: false,
} as const;

/**
 * Clinical protocols, statutory evaluation rules, EMR templates, and security enforcements.
 */
export async function registerClinicalProtocolRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/clinical/rules/evaluate",
		permission: "clinical.read",
		authOptions: CLINICAL_PROTOCOL_AUTH,
		handler: async ({ principal, organizationId: orgId, tx, request, reply }) => {
			try {
				const staffRole = principal?.role ?? resolveClinicalStaffRole(request);
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole: principal?.clinicalRole ?? null,
					canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
					isMedicalWorker: principal?.isMedicalWorker,
				});
				if (!evalAccess.hasClinicalAccess) {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.rules.read",
						role: staffRole,
						message:
							"Проверка клинических правил ограничена 152-ФЗ и 323-ФЗ: требуются права клинического персонала.",
					});
				}
				const input = parseClinicalPayload(
					clinicalRuleEvaluationInputSchema,
					request.body,
				);
				if (!input) {
					return reply.code(400).send({
						error: "ClinicalRuleValidationError",
						message: clinicalRuleEvaluationValidationMessage,
					});
				}
				const evaluation = await evaluateClinicalRulesInDb(orgId, input, tx);
				const blockingRule = evaluation.evaluations.find(
					(e) => !e.resolved && e.severity === "blocker",
				);
				const hasWarnings = Boolean(
					blockingRule ||
						evaluation.summary.blockers > 0 ||
						evaluation.summary.warnings > 0,
				);
				const warningMessage = blockingRule
					? `Клиническое противопоказание: ${blockingRule.message}`
					: null;

				return reply.send(
					clinicalRuleEvaluationResponseSchema.parse({
						...evaluation,
						hasWarnings,
						warningMessage,
					}),
				);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Внутренняя ошибка сервера при расчете клинических правил.",
				});
			}
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/clinical/rules",
		permission: "clinical.read",
		authOptions: CLINICAL_PROTOCOL_AUTH,
		handler: async ({ principal, tx, organizationId: orgId, request, reply }) => {
			try {
				const staffRole = principal?.role ?? resolveClinicalStaffRole(request);
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole: principal?.clinicalRole ?? null,
					canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
					isMedicalWorker: principal?.isMedicalWorker,
				});
				if (!evalAccess.hasClinicalAccess) {
					reply.code(403);
					return {
						error: "PermissionDenied",
						permission: "clinical.rules.read",
						role: staffRole,
						message:
							"Доступ к клиническим правилам ограничен 152-ФЗ и 323-ФЗ: требуются права клинического персонала.",
					};
				}
				return await getClinicalRules(orgId, tx);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				reply.code(500);
				return {
					error: "InternalServerError",
					message: "Внутренняя ошибка сервера при получении клинических правил.",
				};
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/rules",
		permission: "clinical.write",
		authOptions: CLINICAL_PROTOCOL_AUTH,
		idempotency: "optional_header",
		handler: async ({ principal, organizationId: orgId, tx, request, reply }) => {
			try {
				const staffRole = principal?.role ?? resolveClinicalStaffRole(request);
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole: principal?.clinicalRole ?? null,
					canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
					isMedicalWorker: principal?.isMedicalWorker,
				});
				if (!evalAccess.hasClinicalAccess) {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.rules.write",
						role: staffRole,
						message:
							"Управление клиническими правилами ограничено 152-ФЗ и 323-ФЗ: требуются права клинического персонала.",
					});
				}
				const input = parseClinicalPayload(
					createClinicalRuleSchema,
					request.body,
				);
				if (!input) {
					return reply.code(400).send({
						error: "ClinicalRuleValidationError",
						message: clinicalRuleMutationValidationMessage,
					});
				}
				const created = await createClinicalRuleInDb(orgId, input, tx);
				return reply.send(clinicalRuleSchema.parse(created));
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Внутренняя ошибка сервера при создании клинического правила.",
				});
			}
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/clinical/rules/:ruleId",
		permission: "clinical.write",
		authOptions: CLINICAL_PROTOCOL_AUTH,
		idempotency: "optional_header",
		handler: async ({ principal, organizationId: orgId, tx, request, reply }) => {
			try {
				const staffRole = principal?.role ?? resolveClinicalStaffRole(request);
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole: principal?.clinicalRole ?? null,
					canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
					isMedicalWorker: principal?.isMedicalWorker,
				});
				if (!evalAccess.hasClinicalAccess) {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.rules.write",
						role: staffRole,
						message:
							"Управление клиническими правилами ограничено 152-ФЗ и 323-ФЗ: требуются права клинического персонала.",
					});
				}

				const rawParams = request.params;
				const ruleId =
					rawParams &&
					typeof rawParams === "object" &&
					"ruleId" in rawParams &&
					typeof rawParams.ruleId === "string"
						? rawParams.ruleId
						: "";
				if (!ruleId || !UUID_PATTERN.test(ruleId)) {
					return reply.code(400).send({
						error: "ClinicalRuleValidationError",
						message: "Ошибка валидации: ruleId должен быть UUID.",
					});
				}
				const body =
					request.body && typeof request.body === "object" ? request.body : {};
				const input = parseClinicalPayload(updateClinicalRuleSchema, {
					...body,
					id: ruleId,
				});
				if (!input) {
					return reply.code(400).send({
						error: "ClinicalRuleValidationError",
						message: clinicalRuleMutationValidationMessage,
					});
				}
				const updated = await updateClinicalRuleInDb(orgId, input, tx);
				return reply.send(clinicalRuleSchema.parse(updated));
			} catch (error: unknown) {
				if (error instanceof ClinicalRuleNotFoundError) {
					return reply.code(404).send({
						error: "ClinicalRuleNotFound",
						message: "Правило не найдено.",
					});
				}
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Внутренняя ошибка сервера при обновлении клинического правила.",
				});
			}
		},
	});

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/clinical/rules/:ruleId",
		permission: "clinical.write",
		authOptions: CLINICAL_PROTOCOL_AUTH,
		idempotency: "optional_header",
		handler: async ({ principal, organizationId: orgId, tx, request, reply }) => {
			try {
				const rawParams = request.params;
				const ruleId =
					rawParams &&
					typeof rawParams === "object" &&
					"ruleId" in rawParams &&
					typeof rawParams.ruleId === "string"
						? rawParams.ruleId
						: "";
				if (!ruleId || !UUID_PATTERN.test(ruleId)) {
					return reply.code(400).send({
						error: "ClinicalRuleValidationError",
						message: clinicalRuleMutationValidationMessage,
					});
				}

				const staffRole = principal?.role ?? resolveClinicalStaffRole(request);
				const evalAccess = evaluateClinicalAccess(staffRole, {
					clinicalRole: principal?.clinicalRole ?? null,
					canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
					isMedicalWorker: principal?.isMedicalWorker,
				});
				if (!evalAccess.hasClinicalAccess) {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.rules.write",
						role: staffRole,
						message:
							"Управление клиническими правилами ограничено 152-ФЗ и 323-ФЗ: требуются права клинического персонала.",
					});
				}

				const deleted = await deleteClinicalRuleInDb(orgId, ruleId, tx);
				if (!deleted) {
					return reply.code(404).send({
						error: "ClinicalRuleNotFound",
						message: "Правило не найдено.",
					});
				}
				return reply.code(200).send({ id: ruleId, deleted: true });
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Внутренняя ошибка сервера при удалении клинического правила.",
				});
			}
		},
	});

	const emrTemplatesQuerySchema = z
		.object({
			q: z.string().trim().max(200).optional(),
			category: z.string().trim().max(120).optional(),
		})
		.strict();

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/emr/templates",
		permission: "clinical.read",
		authOptions: CLINICAL_TEMPLATES_AUTH,
		handler: async ({ principal, request, reply }) => {
			const staffRole = principal?.role ?? resolveClinicalStaffRole(request);
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				isMedicalWorker: principal?.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.templates.read",
					role: staffRole,
					message:
						"Доступ к шаблонам медкарты ограничен 152-ФЗ и 323-ФЗ: требуются права клинического персонала.",
				});
			}
			const parsed = emrTemplatesQuerySchema.safeParse(request.query ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры фильтрации шаблонов ЭМК.",
					details: parsed.error.issues,
				});
			}

			const { q, category } = parsed.data;
			const { getStatutoryEmrTemplates } = await import(
				"../../services/clinical/statutoryCatalogs.js"
			);
			const items = getStatutoryEmrTemplates({
				...(q ? { q } : {}),
				...(category ? { category } : {}),
			});
			return reply.status(200).send(items);
		},
	});
}
