import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { db } from "../../db/client.js";
import {
	extractIdempotencyKey,
	isValidUuid,
} from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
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
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/leads/:id/convert",
		permission: LEAD_CONVERSION_PERMISSION,
		authOptions: LEAD_CONVERSION_AUTH,
		paramsSchema: leadIdParamsSchema,
		handler: async ({ organizationId, params, request: req, reply }) => {
			const idempotencyKey = extractIdempotencyKey(req);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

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

			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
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
		const idempotencyKey = extractIdempotencyKey(req);
		if (idempotencyKey && !isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
			});
		}

		if (!isValidUuid(id)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный идентификатор обращения.",
			});
		}
		if (idempotencyKey) {
			reply.header("Idempotency-Key", idempotencyKey);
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

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/leads/:id/create-patient",
		permission: LEAD_CONVERSION_PERMISSION,
		authOptions: LEAD_CONVERSION_AUTH,
		paramsSchema: leadIdParamsSchema,
		handler: async ({ organizationId, params, request, reply }) =>
			createPatientFromLeadHandler(organizationId, params.id, request, reply),
	});
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/leads/:id/convert-to-patient",
		permission: LEAD_CONVERSION_PERMISSION,
		authOptions: LEAD_CONVERSION_AUTH,
		paramsSchema: leadIdParamsSchema,
		handler: async ({ organizationId, params, request, reply }) =>
			createPatientFromLeadHandler(organizationId, params.id, request, reply),
	});
}
