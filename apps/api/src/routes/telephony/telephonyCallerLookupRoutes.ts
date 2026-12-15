/**
 * telephonyCallerLookupRoutes.ts
 *
 * Fastify plugin providing high-performance caller resolution routes for Telephony Screen Pop:
 * - GET /lookup
 */

import type { FastifyPluginAsync } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { CallerLookupService } from "../../services/telephony/callerLookupService.js";

const CALLER_LOOKUP_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
};

function readQueryStringField(query: unknown, key: string): string | undefined {
	if (typeof query !== "object" || query === null) return undefined;
	const value = Reflect.get(query, key);
	return typeof value === "string" ? value : undefined;
}

export const telephonyCallerLookupRoutes: FastifyPluginAsync = async (server) => {
	const registerLookupRoute = (path: string) => {
		defineTenantQuery(server, {
			method: "GET",
			path,
			permission: { anyOf: ["communications.read", "clinical.read", "patients.read"] },
			authOptions: CALLER_LOOKUP_AUTH,
			handler: async ({ organizationId: resolvedOrgId, tx, request, reply }) => {
				const phone = readQueryStringField(request.query, "phone");
				const patientId = readQueryStringField(request.query, "patientId");

				const result = await CallerLookupService.lookupCaller({
					organizationId: resolvedOrgId,
					phone,
					patientId,
					tx,
					logger: request.log,
				});

				return reply.send(result);
			},
		});
	};

	registerLookupRoute("/lookup");

	// Backward-compatibility alias for CTI screen pop specifications
	registerLookupRoute("/lookup-caller");
};
