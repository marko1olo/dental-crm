import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { db } from "../../db/client.js";
import { isValidUuid } from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	convertLeadSchema,
	convertLeadToAppointment,
	createPatientFromLead,
} from "../leadsConversionModules/index.js";

const LEAD_CONVERSION_PERMISSION = {
	anyOf: ["patients.write", "schedule.write"],
} as const;
const LEAD_CONVERSION_AUTH = {
	allowClinicTokenWithoutStaff: false,
	allowAdminSecretBypass: true,
};

const leadIdParamsSchema = z
	.object({
		id: z.string(),
	})
	.strict();

export async function registerLeadConversionRoutes(app: FastifyInstance): Promise<void> {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/leads/:id/convert",
		permission: LEAD_CONVERSION_PERMISSION,
		authOptions: LEAD_CONVERSION_AUTH,
		idempotency: "optional_header",
		paramsSchema: leadIdParamsSchema,
		handler: async ({ organizationId, params, request: req, reply }) => {
			const { id } = params;
			if (!isValidUuid(id)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор обращения.",
				});
			}
			const convertParsed = convertLeadSchema.safeParse(req.body);
			if (!convertParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Проверьте данные конвертации лида: даты, кресло и врач.",
				});
			}

			return await convertLeadToAppointment({
				db,
				wsBroker,
				organizationId,
				leadId: id,
				payload: convertParsed.data,
				req,
				reply,
			});
		},
	});

	const createPatientFromLeadHandler = async (
		organizationId: string,
		id: string,
		req: FastifyRequest,
		reply: FastifyReply,
	) => {
		if (!isValidUuid(id)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный идентификатор обращения.",
			});
		}
		return await createPatientFromLead({
			db,
			wsBroker,
			organizationId,
			leadId: id,
			req,
			reply,
		});
	};

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/leads/:id/create-patient",
		permission: LEAD_CONVERSION_PERMISSION,
		authOptions: LEAD_CONVERSION_AUTH,
		idempotency: "optional_header",
		paramsSchema: leadIdParamsSchema,
		handler: async ({ organizationId, params, request, reply }) =>
			createPatientFromLeadHandler(organizationId, params.id, request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/leads/:id/convert-to-patient",
		permission: LEAD_CONVERSION_PERMISSION,
		authOptions: LEAD_CONVERSION_AUTH,
		idempotency: "optional_header",
		paramsSchema: leadIdParamsSchema,
		handler: async ({ organizationId, params, request, reply }) =>
			createPatientFromLeadHandler(organizationId, params.id, request, reply),
	});
}
