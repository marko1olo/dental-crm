import { isValidUuid } from "@dental/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../core/routeFactories.js";
import { treatmentPlanQuerySchema } from "./treatmentPlan/pipelineTypes.js";
import { aggregatePipelineData } from "./treatmentPlan/pipelineDataAggregator.js";
import { handleCreateBudgetLink } from "./treatmentPlan/budgetLinkHandler.js";
import {
	handleApproveTreatmentPlan,
	handleCreateTreatmentPlan,
	handleListTreatmentPlans,
	handleUpdateTreatmentPlan,
	handleUpdateTreatmentPlanStatus,
	handleUpdateTreatmentPlanStage,
} from "./treatmentPlan/treatmentPlanCrudHandlers.js";
import {
	handleGetTreatmentPlanById,
	handleListPatientTreatmentPlans,
	handleUpsertPatientTreatmentPlan,
} from "./treatmentPlan/patientTreatmentPlanHandlers.js";
import { handleSignTreatmentPlanPep } from "./treatmentPlan/pep/index.js";
import { handleStageTransition } from "./treatmentPlan/stageTransitionHandler.js";
import {
	handleTreatmentPlanRouteError,
	TreatmentPlanRouteError,
} from "./treatmentPlan/treatmentPlanRouteError.js";
import {
	checkAndGenerateDropoutRecalls,
	createSinglePlanDropoutRecall,
} from "../services/patients/treatmentPlanDropoutService.js";

export * from "./treatmentPlan/pipelineTypes.js";
export * from "./treatmentPlan/treatmentPlanCrudHandlers.js";
export * from "./treatmentPlan/pep/index.js";
export * from "./treatmentPlan/patientTreatmentPlanHandlers.js";

function checkHasRoute(server: unknown, method: string, url: string): boolean {
	if (typeof server !== "object" || server === null) return false;
	const hasRoute = Reflect.get(server, "hasRoute");
	return typeof hasRoute === "function"
		? Boolean(Reflect.apply(hasRoute, server, [{ method, url }]))
		: false;
}

export const dropoutPreventionRunBodySchema = z.object({
	minDays: z.coerce.number().int().min(1).optional().default(14),
}).strict();

export const dropoutRecallBodySchema = z.object({
	notes: z.string().trim().optional(),
}).strict();

const TREATMENT_PLAN_READ_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const TREATMENT_PLAN_WRITE_PERMISSION = {
	anyOf: ["clinical.write", "finance.write", "patients.write"] as const,
} as const;

const TREATMENT_PLAN_WRITE_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const treatmentPlanIdParamsSchema = z.object({ id: z.string() });
const treatmentPlanPatientParamsSchema = z.object({ patientId: z.string() });
const treatmentPlanStageParamsSchema = z.object({ id: z.string(), stageId: z.string() });

export const treatmentPlanRoutes: FastifyPluginAsync = async (server) => {
	// 0a. GET /api/treatment-plans/:id — Получение плана лечения по ID со связями
	// F9: единственный канонический путь — множественное /api/treatment-plans.
	// Сингулярные и /v1-алиасы снесены (0 живых потребителей, проверено rg по web/android/packages).
	if (!checkHasRoute(server, "GET", "/api/treatment-plans/:id")) {
		defineTenantQuery(server, {
			path: "/api/treatment-plans/:id",
			permission: "clinical.read",
			authOptions: TREATMENT_PLAN_READ_AUTH,
			paramsSchema: treatmentPlanIdParamsSchema,
			query: async ({ req, reply, organizationId, tx, params }) =>
				handleGetTreatmentPlanById(req, reply, organizationId, tx, params.id),
		});
	}

	// 0b. GET /api/patients/:patientId/treatment-plans — Список планов конкретного пациента
	const getPatientPlansPaths = [
		"/api/patients/:patientId/treatment-plans",
		"/api/treatment-plans/patient/:patientId",
	];
	// Примечание F9: оба пути живые — nested канон, flat используется как
	// документированный alt-fallback в patientsApi.ts:761. /v1-алиас снесён (0 потребителей).
	if (!checkHasRoute(server, "GET", "/api/patients/:patientId/treatment-plans")) {
		for (const path of getPatientPlansPaths) {
			defineTenantQuery(server, {
				path,
				permission: "clinical.read",
				authOptions: TREATMENT_PLAN_READ_AUTH,
				paramsSchema: treatmentPlanPatientParamsSchema,
				query: async ({ req, reply, organizationId, tx, params }) =>
					handleListPatientTreatmentPlans(req, reply, organizationId, tx, params.patientId),
			});
		}
	}

	// 0c. POST /api/patients/:patientId/treatment-plans — Сохранение / создание ревизии плана лечения
	if (!checkHasRoute(server, "POST", "/api/patients/:patientId/treatment-plans")) {
		defineTenantMutation(server, {
			method: "POST",
			path: "/api/patients/:patientId/treatment-plans",
			permission: TREATMENT_PLAN_WRITE_PERMISSION,
			authOptions: TREATMENT_PLAN_WRITE_AUTH,
			idempotency: "optional_header",
			paramsSchema: treatmentPlanPatientParamsSchema,
			onHandlerError: handleTreatmentPlanRouteError,
			execute: async ({ req, reply, organizationId, tx, params, principal }) =>
				handleUpsertPatientTreatmentPlan(
					req,
					reply,
					organizationId,
					tx,
					params.patientId,
					principal.userId,
				),
		});
	}

	// 0. GET /api/treatment-plans — Список планов лечения клиники
	defineTenantQuery(server, {
		path: "/api/treatment-plans",
		permission: "clinical.read",
		authOptions: TREATMENT_PLAN_READ_AUTH,
		query: async ({ req, reply, organizationId, tx }) =>
			handleListTreatmentPlans(req, reply, organizationId, tx),
	});

	// 1. GET /api/v1/treatment-plans/pipeline — 5-колоночная оперативная воронка координатора
	defineTenantQuery(server, {
		path: "/api/v1/treatment-plans/pipeline",
		permission: "clinical.read",
		authOptions: TREATMENT_PLAN_READ_AUTH,
		query: async ({ req, reply, organizationId, tx }) => {
			const parsed = treatmentPlanQuerySchema.safeParse(req.query);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "InvalidQueryParams",
					message:
						"Некорректные параметры запроса воронки планов лечения: " +
						parsed.error.issues.map((i) => i.message).join("; "),
					issues: parsed.error.issues,
				};
			}

			return aggregatePipelineData(organizationId, parsed.data, tx);
		},
	});

	// 2. POST /api/treatment-plans/:id/create-budget-link — создание ссылки на подписание сметы
	// F9: канон — plural; раньше регистрировался только /v1-путь, а живой клиент
	// QuickClinicalInsertBar звал plural (404-ловушка). Оба потребителя сведены на канон.
	defineTenantMutation(server, {
		method: "POST",
		path: "/api/treatment-plans/:id/create-budget-link",
		permission: TREATMENT_PLAN_WRITE_PERMISSION,
		authOptions: TREATMENT_PLAN_WRITE_AUTH,
		idempotency: "optional_header",
		paramsSchema: treatmentPlanIdParamsSchema,
		onHandlerError: handleTreatmentPlanRouteError,
		execute: async ({ req, reply, organizationId, tx, params, principal }) =>
			handleCreateBudgetLink(req, reply, organizationId, tx, params.id, principal.userId),
	});

	// 3. POST /api/treatment-plans — Создание плана лечения с этапами и процедурами
	// F9: /v1 и сингулярные алиасы снесены — 0 живых потребителей.
	defineTenantMutation(server, {
		method: "POST",
		path: "/api/treatment-plans",
		permission: TREATMENT_PLAN_WRITE_PERMISSION,
		authOptions: TREATMENT_PLAN_WRITE_AUTH,
		idempotency: "optional_header",
		onHandlerError: handleTreatmentPlanRouteError,
		execute: async ({ req, reply, organizationId, tx, principal }) =>
			handleCreateTreatmentPlan(req, reply, organizationId, tx, principal.userId),
	});

	// 4. PATCH /api/treatment-plans/:id/stages/:stageId — Обновление этапа плана лечения (канон без /v1-алиаса)
	defineTenantMutation(server, {
		method: "PATCH",
		path: "/api/treatment-plans/:id/stages/:stageId",
		permission: TREATMENT_PLAN_WRITE_PERMISSION,
		authOptions: TREATMENT_PLAN_WRITE_AUTH,
		idempotency: "optional_header",
		paramsSchema: treatmentPlanStageParamsSchema,
		onHandlerError: handleTreatmentPlanRouteError,
		execute: async ({ req, reply, organizationId, tx, params }) =>
			handleUpdateTreatmentPlanStage(req, reply, organizationId, tx, params.id, params.stageId),
	});

	// 5. POST /api/treatment-plans/:id/sign-pep — Подписание плана через ПЭП (СМС / QR-код)
	defineTenantMutation(server, {
		method: "POST",
		path: "/api/treatment-plans/:id/sign-pep",
		permission: TREATMENT_PLAN_WRITE_PERMISSION,
		authOptions: TREATMENT_PLAN_WRITE_AUTH,
		idempotency: "optional_header",
		paramsSchema: treatmentPlanIdParamsSchema,
		onHandlerError: handleTreatmentPlanRouteError,
		execute: async ({ req, reply, organizationId, tx, params, principal }) =>
			handleSignTreatmentPlanPep(req, reply, organizationId, tx, params.id, principal.userId),
	});

	// 6. PATCH /api/treatment-plans/:id — Обновление плана лечения
	defineTenantMutation(server, {
		method: "PATCH",
		path: "/api/treatment-plans/:id",
		permission: TREATMENT_PLAN_WRITE_PERMISSION,
		authOptions: TREATMENT_PLAN_WRITE_AUTH,
		idempotency: "optional_header",
		paramsSchema: treatmentPlanIdParamsSchema,
		onHandlerError: handleTreatmentPlanRouteError,
		execute: async ({ req, reply, organizationId, tx, params, principal }) =>
			handleUpdateTreatmentPlan(req, reply, organizationId, tx, params.id, principal.userId),
	});

	// 6b. PATCH /api/treatment-plans/:id/status — Обновление статуса плана лечения
	defineTenantMutation(server, {
		method: "PATCH",
		path: "/api/treatment-plans/:id/status",
		permission: TREATMENT_PLAN_WRITE_PERMISSION,
		authOptions: TREATMENT_PLAN_WRITE_AUTH,
		idempotency: "optional_header",
		paramsSchema: treatmentPlanIdParamsSchema,
		onHandlerError: handleTreatmentPlanRouteError,
		execute: async ({ req, reply, organizationId, tx, params, principal }) =>
			handleUpdateTreatmentPlanStatus(req, reply, organizationId, tx, params.id, principal.userId),
	});

	// 7. POST /api/treatment-plans/:id/approve — Утверждение плана лечения
	defineTenantMutation(server, {
		method: "POST",
		path: "/api/treatment-plans/:id/approve",
		permission: TREATMENT_PLAN_WRITE_PERMISSION,
		authOptions: TREATMENT_PLAN_WRITE_AUTH,
		idempotency: "optional_header",
		paramsSchema: treatmentPlanIdParamsSchema,
		onHandlerError: handleTreatmentPlanRouteError,
		execute: async ({ req, reply, organizationId, tx, params, principal }) =>
			handleApproveTreatmentPlan(req, reply, organizationId, tx, params.id, principal.userId),
	});

	// 8. POST /api/v1/treatment-plans/:id/transition-stage — Перемещение плана между этапами воронки
	// Канон воронки координатора — /api/v1 (useTreatmentPipelineState). Единственный путь.
	defineTenantMutation(server, {
		method: "POST",
		path: "/api/v1/treatment-plans/:id/transition-stage",
		permission: TREATMENT_PLAN_WRITE_PERMISSION,
		authOptions: TREATMENT_PLAN_WRITE_AUTH,
		idempotency: "optional_header",
		paramsSchema: treatmentPlanIdParamsSchema,
		onHandlerError: handleTreatmentPlanRouteError,
		execute: async ({ req, reply, organizationId, tx, params, principal }) =>
			handleStageTransition(req, reply, organizationId, tx, params.id, principal.userId),
	});

	// 9. POST /api/v1/treatment-plans/dropout-prevention/run — Пакетная генерация задач куратора по анти-отвалу (14–21д)
	defineTenantMutation(server, {
		method: "POST",
		path: "/api/v1/treatment-plans/dropout-prevention/run",
		permission: TREATMENT_PLAN_WRITE_PERMISSION,
		authOptions: TREATMENT_PLAN_WRITE_AUTH,
		idempotency: "optional_header",
		bodySchema: dropoutPreventionRunBodySchema,
		validationErrorMessage: "Некорректные параметры запуска профилактики отвала.",
		execute: async ({ body, organizationId, tx }) => {
			const result = await checkAndGenerateDropoutRecalls(organizationId, body.minDays, tx);
			return {
				success: true,
				data: result,
			};
		},
	});

	// 10. POST /api/v1/treatment-plans/:id/create-dropout-recall — Одиночная задача куратору по анти-отвалу
	defineTenantMutation(server, {
		method: "POST",
		path: "/api/v1/treatment-plans/:id/create-dropout-recall",
		permission: TREATMENT_PLAN_WRITE_PERMISSION,
		authOptions: TREATMENT_PLAN_WRITE_AUTH,
		idempotency: "optional_header",
		paramsSchema: treatmentPlanIdParamsSchema,
		bodySchema: dropoutRecallBodySchema,
		validationErrorMessage: "Некорректные параметры создания задачи куратору.",
		onHandlerError: handleTreatmentPlanRouteError,
		execute: async ({ body, organizationId, tx, params }) => {
			const planId = params.id.trim();
			if (!planId || !isValidUuid(planId)) {
				throw new TreatmentPlanRouteError(
					400,
					"ValidationError",
					"Идентификатор плана лечения должен быть валидным UUID.",
					{ includeSuccessFalse: true },
				);
			}
			const result = await createSinglePlanDropoutRecall(organizationId, planId, body.notes, tx);
			if (!result.success) {
				if (result.errorCode === "TreatmentPlanNotFound") {
					throw new TreatmentPlanRouteError(
						404,
						"TreatmentPlanNotFound",
						result.message,
						{ includeSuccessFalse: true },
					);
				}
				throw new TreatmentPlanRouteError(400, "ValidationError", result.message, {
					includeSuccessFalse: true,
				});
			}
			return result;
		},
	});
};

export default treatmentPlanRoutes;
