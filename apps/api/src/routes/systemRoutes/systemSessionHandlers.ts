import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { getSingleSessionEnforcementsFromDb } from "../../db/singleSessionEnforcementsQuery.js";

/**
 * Регистрация системных правил сессий (Single Session Enforcement).
 */
export function registerSystemSessionRoutes(app: FastifyInstance): void {
	// Блокировка параллельного входа под одной учетной записью (Single Session Enforcement)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/system/single-session-enforcements",
		permission: { anyOf: ["settings.read", "schedule.read", "clinical.read"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ tx, organizationId, reply }) => {
			const rows = await getSingleSessionEnforcementsFromDb(organizationId, tx);
			reply.code(200);
			return rows;
		},
	});
}
