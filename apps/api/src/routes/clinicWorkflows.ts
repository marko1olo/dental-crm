import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../core/routeFactories.js";
import { clinicWorkflows } from "../db/schema.js";
import { extractIdempotencyKey, isValidUuid } from "../utils/httpIdempotency.js";

const createWorkflowSchema = z
	.object({
		name: z.string().min(1).max(255),
		definition: z.union([z.string(), z.record(z.unknown()), z.array(z.unknown())]),
		trigger: z.string().optional().nullable(),
		active: z.boolean().optional().default(false),
	})
	.strict();

const toggleWorkflowBodySchema = z
	.object({
		active: z.boolean().optional(),
	})
	.strict()
	.optional();

const workflowParamsSchema = z.object({
	id: z.string().uuid(),
});

function serializeWorkflow(wf: typeof clinicWorkflows.$inferSelect) {
	return {
		id: wf.id,
		organizationId: wf.organizationId,
		name: wf.name,
		trigger: wf.trigger,
		definition: wf.definition,
		active: wf.active,
		createdAt: wf.createdAt instanceof Date ? wf.createdAt.toISOString() : wf.createdAt,
		updatedAt: wf.updatedAt instanceof Date ? wf.updatedAt.toISOString() : wf.updatedAt,
	};
}

export async function registerClinicWorkflowsRoutes(app: FastifyInstance) {
	const workflowAuthOptions = {
		allowAdminSecretBypass: true,
		allowClinicTokenWithoutStaff: true,
	} as const;

	/**
	 * GET /api/clinic/workflows
	 * List workflows for organization (settings.read permission required).
	 */
	defineTenantQuery(app, {
		path: "/api/clinic/workflows",
		permission: "settings.read",
		authOptions: workflowAuthOptions,
		handler: async ({ tx, organizationId }) => {
			const rows = await tx
				.select()
				.from(clinicWorkflows)
				.where(eq(clinicWorkflows.organizationId, organizationId))
				.orderBy(clinicWorkflows.createdAt);

			return { workflows: rows.map(serializeWorkflow) };
		},
	});

	/**
	 * POST /api/clinic/workflows
	 * Create workflow expecting body { name: string, definition: string | object, trigger?: string }
	 * (settings.write permission required, default trigger to "manual" if omitted/falsy).
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinic/workflows",
		permission: "settings.write",
		authOptions: workflowAuthOptions,
		idempotency: "optional_header",
		bodySchema: createWorkflowSchema,
		handler: async ({ tx, organizationId, body, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID.",
				};
			}

			const { name, definition, trigger: rawTrigger, active } = body;

			let parsedDefinition: unknown = definition;
			if (typeof definition === "string") {
				try {
					parsedDefinition = JSON.parse(definition);
				} catch (err: unknown) {
					request.log.debug({ err }, "[clinicWorkflows] Definition is plain string, keeping raw value");
					parsedDefinition = definition;
				}
			}

			const trigger = rawTrigger && rawTrigger.trim() ? rawTrigger.trim() : "manual";

			const [created] = await tx
				.insert(clinicWorkflows)
				.values({
					organizationId,
					name,
					trigger,
					definition: parsedDefinition,
					active: active ?? false,
				})
				.returning();

			if (!created) {
				reply.status(500);
				return {
					error: "InternalServerError",
					message: "Не удалось создать сценарий автоматизации.",
				};
			}

			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			reply.status(201);
			return { workflow: serializeWorkflow(created) };
		},
	});

	/**
	 * POST /api/clinic/workflows/:id/toggle
	 * Toggle active boolean field for workflow matching :id and organization
	 * (settings.write permission required).
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/clinic/workflows/:id/toggle",
		permission: "settings.write",
		authOptions: workflowAuthOptions,
		idempotency: "optional_header",
		paramsSchema: workflowParamsSchema,
		bodySchema: toggleWorkflowBodySchema,
		handler: async ({ tx, organizationId, params, body, request, reply }) => {
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID.",
				};
			}

			const requestedActive = body?.active;

			const [existing] = await tx
				.select()
				.from(clinicWorkflows)
				.where(
					and(
						eq(clinicWorkflows.id, params.id),
						eq(clinicWorkflows.organizationId, organizationId),
					),
				)
				.orderBy(asc(clinicWorkflows.id))
				.for("update")
				.limit(1);

			if (!existing) {
				reply.status(404);
				return {
					error: "WorkflowNotFound",
					message: "Сценарий автоматизации не найден.",
				};
			}

			const nextActive = typeof requestedActive === "boolean" ? requestedActive : !existing.active;

			const [updated] = await tx
				.update(clinicWorkflows)
				.set({
					active: nextActive,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(clinicWorkflows.id, params.id),
						eq(clinicWorkflows.organizationId, organizationId),
					),
				)
				.returning();

			if (!updated) {
				reply.status(404);
				return {
					error: "WorkflowNotFound",
					message: "Сценарий автоматизации не найден.",
				};
			}

			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			return { workflow: serializeWorkflow(updated) };
		},
	});

	/**
	 * DELETE /api/clinic/workflows/:id
	 * Delete workflow matching :id and organization
	 * (settings.write permission required).
	 */
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/clinic/workflows/:id",
		permission: "settings.write",
		authOptions: workflowAuthOptions,
		idempotency: "exempt_idempotent_put_or_delete",
		paramsSchema: workflowParamsSchema,
		validationErrorMessage: "Некорректный ID сценария.",
		handler: async ({ tx, organizationId, params, reply }) => {
			const [deleted] = await tx
				.delete(clinicWorkflows)
				.where(
					and(
						eq(clinicWorkflows.id, params.id),
						eq(clinicWorkflows.organizationId, organizationId),
					),
				)
				.returning({ id: clinicWorkflows.id });

			if (!deleted) {
				reply.status(404);
				return {
					error: "WorkflowNotFound",
					message: "Сценарий автоматизации не найден.",
				};
			}

			return { ok: true, deleted: true, id: deleted.id };
		},
	});
}
