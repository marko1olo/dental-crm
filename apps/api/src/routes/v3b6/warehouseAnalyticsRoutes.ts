import {
	cashflowForecastQuerySchema,
	cohortsLtvQuerySchema,
	warehouseRecomputeBodySchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	getCashflowForecastInTx,
	getCohortLtvReportInTx,
	recomputeDailyFactsInTx,
} from "../../services/v3b6/dailyFactsWarehouseService.js";

export async function registerWarehouseAnalyticsRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/analytics/cohorts/ltv",
		permission: "analytics.pnl",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		querySchema: cohortsLtvQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			const report = await getCohortLtvReportInTx(tx, organizationId, query);
			return reply.code(200).send({
				ok: true,
				...report,
			});
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/analytics/cashflow/forecast",
		permission: "analytics.pnl",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		querySchema: cashflowForecastQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			const forecast = await getCashflowForecastInTx(
				tx,
				organizationId,
				query,
			);
			return reply.code(200).send({
				ok: true,
				...forecast,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/analytics/warehouse/recompute",
		permission: "analytics.pnl",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		idempotency: "required_header",
		bodySchema: warehouseRecomputeBodySchema,
		handler: async ({ tx, organizationId, body, reply }) => {
			const result = await recomputeDailyFactsInTx(tx, organizationId, body);
			return reply.code(200).send({
				ok: true,
				...result,
			});
		},
	});
}
