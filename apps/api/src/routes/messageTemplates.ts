import {
	createMessageTemplateSchema,
	renderMessageTemplateInputSchema,
	updateMessageTemplateSchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { resolveClinicAiPrivacyPolicyInTx } from "../ai/privacy/aiPrivacyFirewall.js";
import {
	defineStreamRoute,
	defineTenantMutation,
} from "../core/routeFactories.js";
import type { TenantDb } from "../db/client.js";
import { and, eq } from "drizzle-orm";
import { patients } from "../db/schema.js";
import {
	checkOutboundDraftWithDecisions,
	type OutboundDraftGuardOptions,
	type OutboundDraftGuardResult,
} from "../services/communications/outboundDraftDecisionsGuard.js";
import {
	MessageTemplateSecrecyError,
	createMessageTemplate,
	deleteMessageTemplate,
	getMessageTemplates,
	hasAnyMessageTemplates,
	queryMessageTemplatesReadOnly,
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

const renderMessageTemplateRouteBodySchema = renderMessageTemplateInputSchema
	.extend({
		runDraftGuard: z.boolean().optional(),
	})
	.strict();

export interface MessageTemplateRouteDeps {
	readonly draftGuardOptions?: Omit<OutboundDraftGuardOptions, "expectedPatientFullName" | "expectedPatientPhone"> | undefined;
	readonly inspectDraft?: (
		draftText: string,
		options?: OutboundDraftGuardOptions,
	) => Promise<OutboundDraftGuardResult>;
}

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

export async function registerMessageTemplateRoutes(
	app: FastifyInstance,
	deps: MessageTemplateRouteDeps = {},
) {
	const templateAuthOptions = {
		requireStaffToken: true,
		allowClinicTokenWithoutStaff: false,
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
		handler: async ({ organizationId, runReadTx, runWriteTx, request, reply }) => {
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

			// Steady-state GET stays strictly on PG18 READ ONLY; write TX opens only to seed an empty org.
			const readResult = await runReadTx(async (tx) => {
				const exists = await hasAnyMessageTemplates(orgId, tx);
				if (!exists) return null;
				return queryMessageTemplatesReadOnly(orgId, query.data, tx);
			});
			const templates =
				readResult ??
				(await runWriteTx((tx) => getMessageTemplates(orgId, query.data, tx)));
			return reply.send({
				success: true,
				data: templates,
				total: templates.length,
			});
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

	// External Decisions API draft guard MUST run strictly outside any PG transaction (`defineStreamRoute`, mandate 8e fail-open).
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/v1/message-templates/render",
		permission: readPermission,
		authOptions: templateAuthOptions,
		handler: async ({ organizationId: orgId, runReadTx, request, reply }) => {
			if (!orgId) {
				return reply.code(401).send({ error: "Unauthorized" });
			}
			const parsedInput = renderMessageTemplateRouteBodySchema.safeParse(
				request.body,
			);
			if (!parsedInput.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры для рендеринга шаблона",
					details: parsedInput.error.errors,
				});
			}

			const { runDraftGuard, ...renderInput } = parsedInput.data;
			const { result, privacyMode, patientFullName, patientPhone } =
				await runReadTx(async (tx) => {
					const rendered = await renderMessageTemplate(orgId, renderInput, tx);
					if (!runDraftGuard) {
						return {
							result: rendered,
							privacyMode: undefined,
							patientFullName: undefined,
							patientPhone: undefined,
						};
					}
					const policy = await resolveClinicAiPrivacyPolicyInTx(tx, orgId);
					let fullName: string | undefined;
					let phone: string | undefined;
					if (renderInput.patientId) {
						const [patient] = await tx
							.select({ fullName: patients.fullName, phone: patients.phone })
							.from(patients)
							.where(
								and(
									eq(patients.id, renderInput.patientId),
									eq(patients.organizationId, orgId),
								),
							)
							.limit(1);
						fullName = patient?.fullName ?? undefined;
						phone = patient?.phone ?? undefined;
					}
					return {
						result: rendered,
						privacyMode: policy.privacyMode,
						patientFullName: fullName,
						patientPhone: phone,
					};
				});

			let draftGuard: OutboundDraftGuardResult | undefined;
			if (runDraftGuard && result.renderedText.trim().length > 0) {
				const inspect = deps.inspectDraft ?? checkOutboundDraftWithDecisions;
				const expectedName =
					patientFullName ??
					(renderInput.variables?.patient_name !== undefined &&
					renderInput.variables.patient_name !== null
						? String(renderInput.variables.patient_name)
						: undefined);
				const expectedPhone =
					patientPhone ??
					(renderInput.variables?.patient_phone !== undefined &&
					renderInput.variables.patient_phone !== null
						? String(renderInput.variables.patient_phone)
						: undefined);
				draftGuard = await inspect(result.renderedText, {
					...deps.draftGuardOptions,
					...(deps.draftGuardOptions?.privacyMode === undefined && privacyMode !== undefined
						? { privacyMode }
						: {}),
					...(expectedName ? { expectedPatientFullName: expectedName } : {}),
					...(expectedPhone ? { expectedPatientPhone: expectedPhone } : {}),
				});
			}

			return reply.send({
				success: true,
				data: result,
				...(draftGuard !== undefined ? { draftGuard } : {}),
			});
		},
	});
}

export default registerMessageTemplateRoutes;
