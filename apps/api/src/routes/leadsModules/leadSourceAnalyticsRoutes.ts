import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { calculateLeadPipelineMetrics, type PipelineMetricsResult } from "../leadsMetrics.js";

export type { PipelineMetricsResult };

export async function registerLeadSourceAnalyticsRoutes(app: FastifyInstance): Promise<void> {
	defineTenantQuery(app, {
		path: "/api/leads/pipeline-metrics",
		permission: { anyOf: ["patients.read", "schedule.read", "communications.read", "analytics.read"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ organizationId, tx }) => calculateLeadPipelineMetrics(tx, organizationId),
	});
}
