import type { FastifyInstance } from "fastify";
import { safeLogError } from "../../observability/logger.js";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery, type TenantMutationContext } from "../../core/routeFactories.js";
import type { FastifyReply, FastifyRequest } from "fastify";
import { ClinicalTaskOwnershipError } from "../../db/clinicalTasksQuery.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import {
	ClinicalRouter,
} from "../../services/clinical/ClinicalRouter.js";
import {
	clinicalPhaseCompletionSchema,
	clinicalPhaseCompletionValidationMessage,
	resolveClinicalStaffRole,
	UUID_PATTERN,
} from "./types.js";

const CLINICAL_TREATMENT_AUTH = {
	requireStaffToken: true,
} as const;

const CLINICAL_TREATMENT_STRICT_AUTH = {
	requireStaffToken: true,
} as const;

const clinicalTaskStatusUpdateSchema = z
	.object({
		status: z
			.enum(["pending", "in_progress", "completed", "cancelled"])
			.default("completed"),
	})
	.strict();

const clinicalTasksQuerySchema = z
	.object({
		patientId: z.string().regex(UUID_PATTERN).optional(),
	})
	.strict();

class ClinicalTaskNotFoundError extends Error {
	constructor() {
		super("Клиническая задача не найдена в этой организации.");
		this.name = "ClinicalTaskNotFoundError";
	}
}

const clinicalTaskParamsSchema = z
	.object({
		taskId: z.string().regex(UUID_PATTERN),
	})
	.strict();

const clinicalTaskCreateSchema = z
	.object({
		patientId: z.string().regex(UUID_PATTERN),
		title: z.string().trim().min(1).max(300),
		description: z.string().max(4000).nullable().optional(),
		taskType: z
			.string()
			.trim()
			.min(1)
			.max(100)
			.optional()
			.default("custom_reminder"),
		treatmentPlanId: z.string().regex(UUID_PATTERN).nullable().optional(),
		assignedDoctorId: z.string().regex(UUID_PATTERN).nullable().optional(),
		dueAt: z.string().trim().datetime({ offset: true }).nullable().optional(),
	})
	.strict();

function ensureClinicalTaskAccess(
	principal: TenantMutationContext["principal"] | null | undefined,
	request: FastifyRequest,
	reply: FastifyReply,
	permission: "clinical.tasks.read" | "clinical.tasks.write",
	message: string,
): boolean {
	const staffRole =
		permission === "clinical.tasks.read"
			? (principal?.role ?? request.user?.role ?? null)
			: (principal?.role ?? resolveClinicalStaffRole(request));
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal?.clinicalRole ?? null,
		canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
		isMedicalWorker: principal?.isMedicalWorker,
	});
	if (evalAccess.hasClinicalAccess) return true;
	reply.code(403).send({
		error: "PermissionDenied",
		permission,
		role: staffRole,
		message,
	});
	return false;
}

/**
 * Treatment phases, handovers, clinical routing tasks, and CRM tasks.
 */
export async function registerClinicalTreatmentRoutes(app: FastifyInstance) {
	/**
	 * Завершение клинического этапа и передача пациента следующему врачу.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/phase-completions",
		permission: "clinical.write",
		authOptions: CLINICAL_TREATMENT_STRICT_AUTH,
		idempotency: "required_header",
		onHandlerError: (error, reply) => {
			if (error instanceof ClinicalTaskOwnershipError) {
				reply.code(404).send({
					error: "ClinicalTaskReferenceNotFound",
					message: error.message,
					field: error.field,
				});
				return true;
			}
			return false;
		},
		handler: async ({ principal, organizationId: orgId, tx, request, reply }) => {
			const staffRole = principal?.role ?? resolveClinicalStaffRole(request);
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				isMedicalWorker: principal?.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.phase.write",
					role: staffRole,
					message:
						"Передача между клиническими этапами ограничена 152-ФЗ и 323-ФЗ ст. 13: требуются права клинического персонала.",
				});
			}

			const parsed = clinicalPhaseCompletionSchema.safeParse(
				request.body ?? {},
			);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ClinicalPhaseValidationError",
					message: clinicalPhaseCompletionValidationMessage,
				});
			}

			const {
				patientId,
				completedPhaseCode,
				treatmentPlanId,
				assignedDoctorId,
				toothCodes,
				notes,
			} = parsed.data;

			const task = await new ClinicalRouter().handlePhaseCompletion(
				orgId,
				{
					patientId,
					completedPhaseCode,
					notes: notes ?? null,
					toothCodes,
					treatmentPlanId: treatmentPlanId ?? null,
					assignedDoctorId: assignedDoctorId ?? null,
				},
				tx,
			);
			if (!task) {
				return reply.code(400).send({
					error: "ClinicalPhaseValidationError",
					message: clinicalPhaseCompletionValidationMessage,
				});
			}
			return reply.code(201).send(task);
		},
	});

	/** Задачи, созданные передачей между этапами. Это то, что видит следующий врач, открывая карту. */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/clinical/tasks",
		permission: "clinical.read",
		authOptions: CLINICAL_TREATMENT_AUTH,
		handler: async ({ principal, organizationId: orgId, tx, request, reply }) => {
			try {
				if (
					!ensureClinicalTaskAccess(
						principal,
						request,
						reply,
						"clinical.tasks.read",
						"Доступ к клиническим задачам ограничен 152-ФЗ и 323-ФЗ ст. 13: требуются права клинического персонала.",
					)
				) {
					return;
				}
				const parsedQuery = clinicalTasksQuerySchema.safeParse(
					request.query ?? {},
				);
				if (!parsedQuery.success) {
					return reply.code(400).send({
						error: "ClinicalTaskValidationError",
						message: "Ошибка валидации: patientId должен быть UUID.",
					});
				}
				const { patientId } = parsedQuery.data;
				const tasks = await new ClinicalRouter().listTasks(orgId, patientId, tx);
				return reply.code(200).send(tasks);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Внутренняя ошибка сервера при получении клинических задач.",
				});
			}
		},
	});

	/**
	 * Создание клинической задачи (произвольной или по пресету) в `clinical_tasks`.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinical/tasks",
		permission: "clinical.write",
		authOptions: CLINICAL_TREATMENT_STRICT_AUTH,
		idempotency: "required_header",
		bodySchema: clinicalTaskCreateSchema,
		validationErrorCode: "ClinicalTaskValidationError",
		validationErrorMessage:
			"Проверьте данные задачи: нужны patientId (UUID), название и корректный срок ISO 8601.",
		onHandlerError: (error, reply) => {
			if (error instanceof ClinicalTaskOwnershipError) {
				reply.code(404).send({
					error: "ClinicalTaskReferenceNotFound",
					message: error.message,
					field: error.field,
				});
				return true;
			}
			return false;
		},
		handler: async ({ principal, organizationId: orgId, tx, body, request, reply }) => {
			if (
				!ensureClinicalTaskAccess(
					principal,
					request,
					reply,
					"clinical.tasks.write",
					"Создание клинических задач ограничено 152-ФЗ и 323-ФЗ ст. 13: требуются права клинического персонала.",
				)
			) {
				return;
			}
			const trimmedDescription = body.description?.trim() ?? "";
			const created = await new ClinicalRouter().createTask(
				orgId,
				{
					patientId: body.patientId,
					title: body.title,
					description: trimmedDescription !== "" ? trimmedDescription : null,
					taskType: body.taskType,
					treatmentPlanId: body.treatmentPlanId ?? null,
					assignedDoctorId: body.assignedDoctorId ?? null,
					dueAt: body.dueAt ?? null,
				},
				tx,
			);
			return reply.code(201).send(created);
		},
	});

	const handleClinicalTaskStatusUpdate = async ({
		principal,
		organizationId: orgId,
		tx,
		request,
		reply,
	}: TenantMutationContext) => {
		if (
			!ensureClinicalTaskAccess(
				principal,
				request,
				reply,
				"clinical.tasks.write",
				"Изменение статуса клинических задач ограничено 152-ФЗ и 323-ФЗ ст. 13: требуются права клинического персонала.",
			)
		) {
			return;
		}

		const parsedParams = clinicalTaskParamsSchema.safeParse(
			request.params ?? {},
		);
		if (!parsedParams.success) {
			return reply.code(400).send({
				error: "ClinicalTaskValidationError",
				message: "Ошибка валидации: taskId должен быть UUID.",
			});
		}
		const { taskId } = parsedParams.data;

		const parsedBody = clinicalTaskStatusUpdateSchema.safeParse(
			request.body ?? {},
		);
		if (!parsedBody.success) {
			return reply.code(400).send({
				error: "ClinicalTaskValidationError",
				message: "Недопустимый статус клинической задачи.",
			});
		}
		const { status } = parsedBody.data;

		const updated = await new ClinicalRouter().updateTaskStatus(
			orgId,
			taskId,
			status,
			tx,
		);
		if (!updated) {
			return reply.code(404).send({
				error: "ClinicalTaskNotFound",
				message: "Клиническая задача не найдена в этой организации.",
			});
		}
		return reply.code(200).send(updated);
	};

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/clinical/tasks/:taskId",
		permission: "clinical.write",
		authOptions: CLINICAL_TREATMENT_STRICT_AUTH,
		idempotency: "required_header",
		handler: handleClinicalTaskStatusUpdate,
	});

	/**
	 * Удаление клинической задачи из `clinical_tasks`.
	 * door-validation: none — удаление клинической задачи по URL-параметру :taskId без тела запроса
	 */
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/clinical/tasks/:taskId",
		permission: "clinical.write",
		authOptions: CLINICAL_TREATMENT_STRICT_AUTH,
		idempotency: "required_header",
		paramsSchema: clinicalTaskParamsSchema,
		validationErrorCode: "ClinicalTaskValidationError",
		validationErrorMessage: "Ошибка валидации: taskId должен быть UUID.",
		onHandlerError: (error, reply) => {
			if (error instanceof ClinicalTaskNotFoundError) {
				reply.code(404).send({
					error: "ClinicalTaskNotFound",
					message: "Клиническая задача не найдена в этой организации.",
				});
				return true;
			}
			return false;
		},
		handler: async ({ principal, organizationId: orgId, tx, params, request, reply }) => {
			if (
				!ensureClinicalTaskAccess(
					principal,
					request,
					reply,
					"clinical.tasks.write",
					"Удаление клинических задач ограничено 152-ФЗ и 323-ФЗ ст. 13: требуются права клинического персонала.",
				)
			) {
				return;
			}

			const deleted = await new ClinicalRouter().deleteTask(orgId, params.taskId, tx);
			if (!deleted) {
				throw new ClinicalTaskNotFoundError();
			}
			return reply.code(200).send({ success: true, id: params.taskId });
		},
	});

	// COMPETITOR FEATURE #47: crm::конструктор_типов_задач_без_привязки_к_визиту
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/crm/custom-task-types",
		permission: "clinical.read",
		authOptions: CLINICAL_TREATMENT_STRICT_AUTH,
		handler: async ({ principal, tx, organizationId: orgId, request, reply }) => {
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
						permission: "clinical.tasks.read",
						role: staffRole,
						message:
							"Доступ к типам CRM-задач ограничен 152-ФЗ и 323-ФЗ ст. 13: требуются права клинического персонала.",
					};
				}

				const { getCustomCrmTaskTypesFromDb } = await import(
					"../../db/customCrmTaskTypesQuery.js"
				);
				return getCustomCrmTaskTypesFromDb(orgId, tx);
			} catch (error: unknown) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				reply.code(500);
				return {
					error: "InternalServerError",
					message: "Внутренняя ошибка сервера при получении типов CRM-задач.",
				};
			}
		},
	});
}
