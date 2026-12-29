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

async function handleAbonementError(err: unknown, reply: FastifyReply): Promise<boolean> {
	if (err instanceof AbonementDomainError) {
		await reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
			...(err.details ? { details: err.details } : {}),
		});
		return true;
	}
	return false;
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
		onHandlerError: handleAbonementError,
		handler: async ({ organizationId, principal, tx, body, reply }) => {
			const abonement = await createPatientAbonement(
				organizationId,
				body,
				tx,
				principal.userId ?? null,
			);
			return reply.code(201).send({ ok: true, abonement });
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/abonements/:id/redeem",
		permission: { anyOf: ["finance.write", "clinical.write"] },
		idempotency: "required_header",
		paramsSchema: redeemAbonementParamsSchema,
		bodySchema: redeemAbonementBodySchema,
		onHandlerError: handleAbonementError,
		handler: async ({ organizationId, principal, tx, params, body, reply }) => {
			const result = await redeemPatientAbonementUnit(
				organizationId,
				params.id,
				body,
				tx,
				new Date(),
				principal.userId ?? null,
			);
			return reply.send({ ok: true, ...result });
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/loyalty/abonements/:id/refund",
		permission: { anyOf: ["finance.write", "patients.write"] },
		idempotency: "required_header",
		paramsSchema: redeemAbonementParamsSchema,
		bodySchema: refundAbonementBodySchema,
		onHandlerError: handleAbonementError,
		handler: async ({ organizationId, principal, tx, params, body, reply }) => {
			const result = await refundPatientAbonementZoZpp(
				organizationId,
				params.id,
				body,
				tx,
				principal.userId ?? null,
			);
			return reply.send({ ok: true, ...result });
		},
	});
}
