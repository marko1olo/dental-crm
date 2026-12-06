import {
	createPatientAbonementBodySchema,
	patientAbonementsListQuerySchema,
	redeemAbonementBodySchema,
	redeemAbonementParamsSchema,
	refundAbonementBodySchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import {
	AbonementDomainError,
	createPatientAbonement,
	listPatientAbonements,
	redeemPatientAbonementUnit,
	refundPatientAbonementZoZpp,
} from "../../services/loyalty/abonementService.js";

function handleAbonementError(reply: FastifyReply, err: unknown) {
	if (err instanceof AbonementDomainError) {
		return reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
			...(err.details ? { details: err.details } : {}),
		});
	}
	throw err;
}

export async function registerLoyaltyAbonementRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/loyalty/abonements",
		permission: { anyOf: ["finance.read", "patients.read"] },
		querySchema: patientAbonementsListQuerySchema,
		handler: async ({ organizationId, tx, query, reply }) => {
			const items = await listPatientAbonements(tx, organizationId, query);
			return reply.send({ ok: true, items });
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/abonements",
		permission: { anyOf: ["finance.write", "patients.write"] },
		idempotency: "required_header",
		bodySchema: createPatientAbonementBodySchema,
		handler: async ({ organizationId, tx, body, reply }) => {
			try {
				const abonement = await createPatientAbonement(
					organizationId,
					body,
					tx,
				);
				return reply.code(201).send({ ok: true, abonement });
			} catch (err) {
				return handleAbonementError(reply, err);
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/abonements/:id/redeem",
		permission: { anyOf: ["finance.write", "clinical.write"] },
		idempotency: "required_header",
		paramsSchema: redeemAbonementParamsSchema,
		bodySchema: redeemAbonementBodySchema,
		handler: async ({ organizationId, tx, params, body, reply }) => {
			try {
				const result = await redeemPatientAbonementUnit(
					organizationId,
					params.id,
					body,
					tx,
				);
				return reply.send({ ok: true, ...result });
			} catch (err) {
				return handleAbonementError(reply, err);
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/abonements/:id/refund",
		permission: { anyOf: ["finance.write", "patients.write"] },
		idempotency: "required_header",
		paramsSchema: redeemAbonementParamsSchema,
		bodySchema: refundAbonementBodySchema,
		handler: async ({ organizationId, tx, params, body, reply }) => {
			try {
				const result = await refundPatientAbonementZoZpp(
					organizationId,
					params.id,
					body,
					tx,
				);
				return reply.send({ ok: true, ...result });
			} catch (err) {
				return handleAbonementError(reply, err);
			}
		},
	});
}
