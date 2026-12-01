import {
	createMessageTemplateSchema,
	renderMessageTemplateInputSchema,
	updateMessageTemplateSchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import type { TenantDb } from "../db/client.js";
import {
	MessageTemplateSecrecyError,
	createMessageTemplate,
	deleteMessageTemplate,
	getMessageTemplateById,
	getMessageTemplates,
	renderMessageTemplate,
	updateMessageTemplate,
} from "../services/communications/messageTemplateService.js";

const templateQuerySchema = z
	.object({
		channel: z.string().optional(),
		scenario: z.string().optional(),
		intent: z.string().optional(),
		isActive: z
			.enum(["true", "false"])
			.optional()
			.transform((v) => (v === undefined ? undefined : v === "true")),
	})
	.strict();

const templateIdParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

function rejectMalformedIdempotencyHeader(
	request: FastifyRequest,
	reply: FastifyReply,
	idempotencyKey: string | null,
): boolean {
	const raw =
		request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
	const hasNonEmpty =
		typeof raw === "string"
			? raw.trim().length > 0
			: Array.isArray(raw) && raw.length > 0;
	if (hasNonEmpty && idempotencyKey === null) {
		reply.code(400).send({
			error: "ValidationError",
			message:
				"Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
		});
		return true;
	}
	if (idempotencyKey) {
		reply.header("Idempotency-Key", idempotencyKey);
	}
	return false;
}

export async function registerMessageTemplateRoutes(app: FastifyInstance) {
	const templateAuthOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	};
	const readPermission = {
		anyOf: ["communications.read", "settings.read"],
	} as const;
	const writePermission = {
		anyOf: ["communications.write", "settings.write"],
	} as const;

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/v1/message-templates",
		permission: readPermission,
		authOptions: templateAuthOptions,
		handler: async ({ organizationId, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "Unauthorized" });
			}
			const orgId = organizationId;
			const query = templateQuerySchema.safeParse(request.query ?? {});
			if (!query.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры фильтра шаблонов.",
				});
			}

			const templates = await runWriteTx((tx) =>
				getMessageTemplates(orgId, query.data, tx),
			);
			return reply.send({
				success: true,
				data: templates,
				total: templates.length,
			});
		},
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/settings/message-templates",
		permission: readPermission,
		authOptions: templateAuthOptions,
		handler: async ({ organizationId, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "Unauthorized" });
			}
			const orgId = organizationId;
			const query = templateQuerySchema.safeParse(request.query ?? {});
			if (!query.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры фильтра шаблонов.",
				});
			}

			const templates = await runWriteTx((tx) =>
				getMessageTemplates(orgId, query.data, tx),
			);
			return reply.send(templates);
		},
	});

	defineTenantQuery(app, {
		path: "/api/v1/message-templates/:id",
		permission: readPermission,
		authOptions: templateAuthOptions,
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const paramsParsed = templateIdParamsSchema.safeParse(request.params);
			if (!paramsParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Идентификатор шаблона сообщения должен быть валидным UUID.",
				});
			}
			const template = await getMessageTemplateById(
				orgId,
				paramsParsed.data.id,
				tx,
			);

			if (!template) {
				return reply.code(404).send({
					error: "NotFound",
					message: "Шаблон сообщения не найден в вашей клинике",
				});
			}

			return reply.send({ success: true, data: template });
		},
	});

	const handleCreateTemplate = async (params: {
		tx: TenantDb;
		organizationId: string;
		idempotencyKey: string | null;
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const { tx, organizationId, idempotencyKey, request, reply } = params;
		if (rejectMalformedIdempotencyHeader(request, reply, idempotencyKey)) {
			return;
		}

		const parsedInput = createMessageTemplateSchema.safeParse(request.body);
		if (!parsedInput.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректные параметры шаблона",
				details: parsedInput.error.errors,
			});
		}

		try {
			const template = await createMessageTemplate(
				organizationId,
				parsedInput.data,
				tx,
			);
			if (request.url.startsWith("/api/settings/")) {
				return reply.code(201).send(template);
			}
			return reply.code(201).send({ success: true, data: template });
		} catch (error) {
			if (error instanceof MessageTemplateSecrecyError) {
				return reply.code(422).send({
					error: "MedicalSecrecyViolation",
					message: error.message,
					detectedTerms: error.detectedTerms,
				});
			}
			throw error;
		}
	};

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/v1/message-templates",
		permission: writePermission,
		authOptions: templateAuthOptions,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId, idempotencyKey, request, reply }) =>
			handleCreateTemplate({
				tx,
				organizationId,
				idempotencyKey,
				request,
				reply,
			}),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/message-templates",
		permission: writePermission,
		authOptions: templateAuthOptions,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId, idempotencyKey, request, reply }) =>
			handleCreateTemplate({
				tx,
				organizationId,
				idempotencyKey,
				request,
				reply,
			}),
	});

	const handleUpdateTemplate = async (params: {
		tx: TenantDb;
		organizationId: string;
		idempotencyKey: string | null;
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const { tx, organizationId, idempotencyKey, request, reply } = params;
		if (rejectMalformedIdempotencyHeader(request, reply, idempotencyKey)) {
			return;
		}

		const paramsParsed = templateIdParamsSchema.safeParse(request.params);
		if (!paramsParsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Идентификатор шаблона сообщения должен быть валидным UUID.",
			});
		}
		const { id } = paramsParsed.data;

		const parsedInput = updateMessageTemplateSchema.safeParse(request.body);
		if (!parsedInput.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректные параметры обновления шаблона",
				details: parsedInput.error.errors,
			});
		}

		try {
			const template = await updateMessageTemplate(
				organizationId,
				id,
				parsedInput.data,
				tx,
			);
			if (request.url.startsWith("/api/settings/")) {
				return reply.send(template);
			}
			return reply.send({ success: true, data: template });
		} catch (error) {
			if (error instanceof MessageTemplateSecrecyError) {
				return reply.code(422).send({
					error: "MedicalSecrecyViolation",
					message: error.message,
					detectedTerms: error.detectedTerms,
				});
			}
			return reply.code(404).send({
				error: "NotFound",
				message:
					error instanceof Error
						? error.message
						: "Шаблон сообщения не найден",
			});
		}
	};

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/v1/message-templates/:id",
		permission: writePermission,
		authOptions: templateAuthOptions,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId, idempotencyKey, request, reply }) =>
			handleUpdateTemplate({
				tx,
				organizationId,
				idempotencyKey,
				request,
				reply,
			}),
	});
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/message-templates/:id",
		permission: writePermission,
		authOptions: templateAuthOptions,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId, idempotencyKey, request, reply }) =>
			handleUpdateTemplate({
				tx,
				organizationId,
				idempotencyKey,
				request,
				reply,
			}),
	});

	const handleDeleteTemplate = async (params: {
		tx: TenantDb;
		organizationId: string;
		idempotencyKey: string | null;
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const { tx, organizationId, idempotencyKey, request, reply } = params;
		if (rejectMalformedIdempotencyHeader(request, reply, idempotencyKey)) {
			return;
		}

		const paramsParsed = templateIdParamsSchema.safeParse(request.params);
		if (!paramsParsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Идентификатор шаблона сообщения должен быть валидным UUID.",
			});
		}

		try {
			await deleteMessageTemplate(organizationId, paramsParsed.data.id, tx);
			return reply.send({ success: true });
		} catch (error) {
			return reply.code(404).send({
				error: "NotFound",
				message:
					error instanceof Error
						? error.message
						: "Шаблон сообщения не найден",
			});
		}
	};

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/v1/message-templates/:id",
		permission: writePermission,
		authOptions: templateAuthOptions,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId, idempotencyKey, request, reply }) =>
			handleDeleteTemplate({
				tx,
				organizationId,
				idempotencyKey,
				request,
				reply,
			}),
	});
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/settings/message-templates/:id",
		permission: writePermission,
		authOptions: templateAuthOptions,
		idempotency: "optional_header",
		execute: async ({ tx, organizationId, idempotencyKey, request, reply }) =>
			handleDeleteTemplate({
				tx,
				organizationId,
				idempotencyKey,
				request,
				reply,
			}),
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/v1/message-templates/render",
		permission: readPermission,
		authOptions: templateAuthOptions,
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsedInput = renderMessageTemplateInputSchema.safeParse(
				request.body,
			);
			if (!parsedInput.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры для рендеринга шаблона",
					details: parsedInput.error.errors,
				});
			}

			const result = await renderMessageTemplate(orgId, parsedInput.data, tx);
			return reply.send({ success: true, data: result });
		},
	});
}

export default registerMessageTemplateRoutes;
