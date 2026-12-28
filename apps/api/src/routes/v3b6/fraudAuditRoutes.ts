import {
	listFraudAuditAlertsQuerySchema,
	resolveFraudAuditAlertBodySchema,
	runFraudAuditScanBodySchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	FraudAuditDomainError,
	listFraudAuditAlertsInTx,
	resolveFraudAuditAlertInTx,
	runFraudAuditScanInTx,
} from "../../services/v3b6/fraudDetectionEngine.js";

const alertIdParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

async function handleFraudAuditError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof FraudAuditDomainError) {
		await reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
		});
		return true;
	}
	return false;
}

export async function registerFraudAuditRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/analytics/fraud-audit/alerts",
		permission: "analytics.fraud_audit",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		querySchema: listFraudAuditAlertsQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			const alerts = await listFraudAuditAlertsInTx(tx, organizationId, query);
			return reply.code(200).send({
				ok: true,
				alerts,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/analytics/fraud-audit/scan",
		permission: "analytics.fraud_audit",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		idempotency: "required_header",
		bodySchema: runFraudAuditScanBodySchema,
		onHandlerError: handleFraudAuditError,
		handler: async ({ tx, organizationId, body, reply }) => {
			const scan = await runFraudAuditScanInTx(tx, organizationId, body);
			return reply.code(200).send({
				ok: true,
				...scan,
			});
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/analytics/fraud-audit/alerts/:id/resolve",
		permission: "analytics.fraud_audit",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		idempotency: "required_header",
		paramsSchema: alertIdParamsSchema,
		bodySchema: resolveFraudAuditAlertBodySchema,
		onHandlerError: handleFraudAuditError,
		handler: async ({ tx, principal, organizationId, params, body, reply }) => {
			const result = await resolveFraudAuditAlertInTx(
				tx,
				organizationId,
				params.id,
				principal.userId,
				body,
			);
			if (!result.ok) {
				throw new FraudAuditDomainError(
					result.statusCode,
					result.error,
					result.message,
				);
			}
			return reply.code(200).send({
				ok: true,
				alert: result.alert,
			});
		},
	});
}
