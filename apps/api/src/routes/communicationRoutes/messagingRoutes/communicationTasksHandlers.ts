import {
	communicationTaskSchema,
	completeCommunicationTaskSchema,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantMutation } from "../../../core/routeFactories.js";
import { communicationEvents, communicationTasks } from "../../../db/schema.js";
import {
	communicationTaskNotFoundMessage,
	communicationTaskValidationMessage,
} from "../types.js";

class CommunicationTaskNotFoundError extends Error {}

export function registerCommunicationTasksHandlers(app: FastifyInstance): void {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/communications/tasks/complete",
		permission: "communications.write",
		idempotency: "optional_header",
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		onHandlerError: (error, reply) => {
			if (error instanceof CommunicationTaskNotFoundError) {
				reply.code(404).send({
					error: "CommunicationTaskNotFound",
					reason: "task_not_found",
					message: communicationTaskNotFoundMessage,
				});
				return true;
			}
			return false;
		},
		handler: async ({ organizationId, tx, req, reply }) => {
			const parsedInput = completeCommunicationTaskSchema.safeParse(req.body);
			if (!parsedInput.success) {
				return reply.code(400).send({
					error: "CommunicationTaskValidationError",
					message: communicationTaskValidationMessage,
				});
			}

			const [task] = await tx
				.select()
				.from(communicationTasks)
				.where(
					and(
						eq(communicationTasks.id, parsedInput.data.taskId),
						eq(communicationTasks.organizationId, organizationId),
					),
				)
				.limit(1);

			if (!task) {
				throw new CommunicationTaskNotFoundError("Задача коммуникации не найдена");
			}

				const outcome = parsedInput.data.outcome ?? "completed";
				const taskStatus: "completed" | "needs_call" =
					outcome === "no_answer" || outcome === "callback_requested"
						? "needs_call"
						: "completed";

				const [updatedTask] = await tx
					.update(communicationTasks)
					.set({
						status: taskStatus,
						lastEventAt: new Date(),
					})
					.where(
						and(
							eq(communicationTasks.id, task.id),
							eq(communicationTasks.organizationId, organizationId),
						),
					)
					.returning();

			if (!updatedTask) {
				throw new CommunicationTaskNotFoundError("Задача коммуникации не найдена");
			}

				await tx.insert(communicationEvents).values({
					organizationId,
					clinicId: task.clinicId,
					taskId: task.id,
					patientId: task.patientId,
					actorUserId: parsedInput.data.actorUserId ?? null,
					channel: task.channel,
					direction: "outbound",
					status: taskStatus,
					message:
						parsedInput.data.note ??
						`Задача переведена в статус ${outcome}`,
				});

			const result = updatedTask;

			return communicationTaskSchema.parse({
				...result,
				dueAt:
					result.dueAt instanceof Date
						? result.dueAt.toISOString()
						: String(result.dueAt),
				createdAt:
					result.createdAt instanceof Date
						? result.createdAt.toISOString()
						: String(result.createdAt),
				lastEventAt:
					result.lastEventAt instanceof Date
						? result.lastEventAt.toISOString()
						: result.lastEventAt
							? String(result.lastEventAt)
							: null,
			});
		},
	});
}
