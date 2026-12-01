/**
 * Маршруты задач CRM (CRM Tasks & Tickets).
 *
 * Мандаты 8k, 8s, 8e, 8d:
 * - Снижение трения: быстрые шаблоны стоматологических задач
 * - Автономия врача: быстрая смена статуса без обязательного ввода комментариев
 * - Полный жизненный цикл задач (GET /api/tasks, POST /api/tasks, PUT /api/tasks/:id)
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { clinicalTaskStatusSchema } from "@dental/shared";
import {
	defineTenantMutation,
	defineTenantQuery,
	type TenantMutationContext,
} from "../core/routeFactories.js";
import {
	createPatientTaskTicketInDb,
	deleteTaskTicketByIdInDb,
	getAllTaskTicketsFromDb,
	type PatientTaskTicketStatus,
	setTaskTicketStatusByIdInDb,
} from "../db/patientTaskTicketsQuery.js";

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TaskPresetDto = {
	id: string;
	title: string;
	label: string;
	description: string;
	taskType: string;
	slaDays: number;
	priority: "normal" | "high" | "urgent";
	hint: string;
};

export const CANONICAL_DENTAL_TASK_PRESETS: readonly TaskPresetDto[] = [
	{
		id: "preset-ortho-call",
		title: "Звонок ортодонта / контроль брекетов",
		label: "Звонок ортодонта / контроль брекетов",
		description:
			"Контрольный звонок ортодонтического пациента: оценка адаптации, целостности дуг, фиксации брекетов/элайнеров.",
		taskType: "orthodontics_recall",
		slaDays: 21,
		priority: "normal",
		hint: "Контроль брекетов/элайнеров через 3 недели",
	},
	{
		id: "preset-implant-check",
		title: "Контрольный осмотр после имплантации",
		label: "Контрольный осмотр после имплантации",
		description:
			"Осмотр зоны имплантации, контроль заживления слизистой, оценка стабильности формирователя десны / винтов.",
		taskType: "implant_check",
		slaDays: 10,
		priority: "high",
		hint: "Контрольный осмотр после имплантации через 10 дней",
	},
	{
		id: "preset-ztl-ready",
		title: "Готовность работы ЗТЛ",
		label: "Готовность работы ЗТЛ",
		description:
			"Проверка поступления ортопедической конструкции из зуботехнической лаборатории (ЗТЛ), контроль качества и вызов пациента на припасовку.",
		taskType: "ztl_ready",
		slaDays: 7,
		priority: "normal",
		hint: "Отследить готовность работы в лаборатории через 7 дней",
	},
	{
		id: "preset-recall-6m",
		title: "Напоминание о профгигиене через 6 мес",
		label: "Напоминание о профгигиене через 6 мес",
		description:
			"Плановый звонок/сообщение о наступлении срока профгигиены полости рта и контрольного профосмотра.",
		taskType: "recall_hygiene_6m",
		slaDays: 180,
		priority: "normal",
		hint: "Запланировать звонок о профгигиене через 6 месяцев",
	},
	{
		id: "preset-ct-planning",
		title: "Снимок КТ / планирование",
		label: "Снимок КТ / планирование",
		description:
			"Анализ КЛКТ/визиографии, виртуальная расстановка имплантов, разметка нижнечелюстного канала или заказ хирургического шаблона.",
		taskType: "ct_planning",
		slaDays: 3,
		priority: "high",
		hint: "Задача на анализ КТ и 3D-планирование за 3 дня",
	},
];

const createTaskBodySchema = z
	.object({
		title: z.string().min(1, "Название задачи обязательно"),
		description: z.string().nullable().optional(),
		patientId: z.string().regex(UUID_REGEX, "patientId должен быть UUID"),
		assignedToId: z
			.string()
			.regex(UUID_REGEX, "assignedToId должен быть UUID")
			.nullable()
			.optional(),
		priority: z
			.enum(["low", "normal", "high", "urgent"])
			.optional()
			.default("normal"),
		taskType: z.string().optional(),
	})
	.strict();

const updateTaskStatusBodySchema = z
	.object({
		status: clinicalTaskStatusSchema,
	})
	.strict();

const getTasksQuerySchema = z
	.object({
		patientId: z.string().optional(),
		status: z.string().optional(),
		assignedToId: z.string().optional(),
	})
	.strict();

const taskIdParamSchema = z
	.object({
		id: z.string().regex(UUID_REGEX),
	})
	.strict();

export const taskIdempotencyMutationOptionsWithOrgIdContext = {
	config: {
		tenantTxSelfManaged: true,
	},
	schema: {
		description:
			"CRM task mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
		headers: {
			type: "object",
			properties: {
				"idempotency-key": { type: "string" },
				"x-idempotency-key": { type: "string" },
				"organizationid": { type: "string" },
				"x-organization-id": { type: "string" },
			},
		},
	},
};

export const taskMutationRouteOptions = taskIdempotencyMutationOptionsWithOrgIdContext;

const TASKS_AUTH_OPTIONS = {
	allowAdminSecretBypass: true,
	allowClinicTokenWithoutStaff: true,
} as const;

const TASKS_READ_PERMISSION = {
	anyOf: ["clinical.read" as const, "schedule.read" as const, "patients.read" as const],
};

const TASKS_WRITE_PERMISSION = {
	anyOf: ["clinical.write" as const, "schedule.write" as const, "patients.write" as const],
};

export async function registerTasksRoutes(app: FastifyInstance) {
	/**
	 * Получение канонических шаблонов стоматологических задач (Мандат 8k).
	 */
	defineTenantQuery(app, {
		path: "/api/tasks/presets",
		permission: TASKS_READ_PERMISSION,
		authOptions: TASKS_AUTH_OPTIONS,
		handler: async () => CANONICAL_DENTAL_TASK_PRESETS,
	});

	/**
	 * Получение списка задач CRM по организации.
	 */
	defineTenantQuery(app, {
		path: "/api/tasks",
		permission: TASKS_READ_PERMISSION,
		authOptions: TASKS_AUTH_OPTIONS,
		querySchema: getTasksQuerySchema,
		validationErrorMessage: "Некорректные параметры фильтрации задач.",
		handler: async ({ tx, organizationId: orgId, query }) => {
			const patientId =
				query.patientId && UUID_REGEX.test(query.patientId)
					? query.patientId
					: undefined;
			const assignedToId =
				query.assignedToId && UUID_REGEX.test(query.assignedToId)
					? query.assignedToId
					: undefined;
			const statusParsed = clinicalTaskStatusSchema.safeParse(query.status);
			const status = statusParsed.success ? statusParsed.data : undefined;

			const filters: {
				patientId?: string;
				assignedToId?: string;
				status?: PatientTaskTicketStatus;
			} = {};
			if (patientId) filters.patientId = patientId;
			if (assignedToId) filters.assignedToId = assignedToId;
			if (status) filters.status = status;

			return getAllTaskTicketsFromDb(orgId, filters, tx);
		},
	});

	/**
	 * Создание задачи CRM.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/tasks",
		permission: TASKS_WRITE_PERMISSION,
		authOptions: TASKS_AUTH_OPTIONS,
		idempotency: "optional_header",
		bodySchema: createTaskBodySchema,
		validationErrorMessage: "Ошибка валидации задачи.",
		onHandlerError: (err, reply) => {
			reply.log.error(err);
			reply.status(500).send({
				error: "InternalServerError",
				message: "Не удалось создать задачу.",
			});
			return true;
		},
		handler: async ({ tx, principal, organizationId: orgId, body, request, reply }) => {
			// Если assignedToId не передан, берем текущего пользователя (соло-врач автономия)
			const currentUserId = principal.userId ?? request.user?.id;
			const effectiveAssignedToId =
				body.assignedToId ??
				(currentUserId && UUID_REGEX.test(currentUserId) ? currentUserId : null);

			const task = await createPatientTaskTicketInDb(
				orgId,
				body.patientId,
				{
					title: body.title.trim(),
					description: body.description?.trim() ?? null,
					assignedToId: effectiveAssignedToId,
					priority: body.priority,
				},
				tx,
			);

			reply.code(201);
			return task;
		},
	});

	/**
	 * Закрытие или смена статуса задачи (Мандат 8e).
	 */
	const handleStatusUpdate = async ({
		tx,
		organizationId: orgId,
		params,
		body,
		reply,
	}: TenantMutationContext<
		typeof taskIdParamSchema,
		undefined,
		typeof updateTaskStatusBodySchema
	>) => {
		const updated = await setTaskTicketStatusByIdInDb(
			orgId,
			params.id,
			body.status,
			tx,
		);
		if (!updated) {
			reply.code(404);
			return {
				error: "TaskNotFound",
				message: "Задача не найдена в этой организации.",
			};
		}

		return updated;
	};

	const onStatusUpdateError = (err: unknown, reply: import("fastify").FastifyReply) => {
		reply.log.error(err);
		reply.status(500).send({
			error: "InternalServerError",
			message: "Не удалось обновить статус задачи.",
		});
		return true;
	};

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/tasks/:id",
		permission: TASKS_WRITE_PERMISSION,
		authOptions: TASKS_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: taskIdParamSchema,
		bodySchema: updateTaskStatusBodySchema,
		validationErrorMessage: "Некорректные параметры обновления статуса задачи.",
		onHandlerError: onStatusUpdateError,
		handler: handleStatusUpdate,
	});
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/tasks/:id",
		permission: TASKS_WRITE_PERMISSION,
		authOptions: TASKS_AUTH_OPTIONS,
		idempotency: "exempt_idempotent_put_or_delete",
		paramsSchema: taskIdParamSchema,
		bodySchema: updateTaskStatusBodySchema,
		validationErrorMessage: "Некорректные параметры обновления статуса задачи.",
		onHandlerError: onStatusUpdateError,
		handler: handleStatusUpdate,
	});

	/**
	 * Удаление задачи.
	 * door-validation: none — удаление задачи по URL-параметру :id без тела запроса
	 */
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/tasks/:id",
		permission: TASKS_WRITE_PERMISSION,
		authOptions: TASKS_AUTH_OPTIONS,
		idempotency: "exempt_idempotent_put_or_delete",
		paramsSchema: taskIdParamSchema,
		validationErrorMessage: "Идентификатор задачи должен быть UUID.",
		onHandlerError: (err, reply) => {
			reply.log.error(err);
			reply.status(500).send({
				error: "InternalServerError",
				message: "Не удалось удалить задачу.",
			});
			return true;
		},
		handler: async ({ tx, organizationId: orgId, params, reply }) => {
			const deleted = await deleteTaskTicketByIdInDb(orgId, params.id, tx);
			if (!deleted) {
				reply.code(404);
				return {
					error: "TaskNotFound",
					message: "Задача не найдена.",
				};
			}

			return { success: true, id: params.id };
		},
	});
}
