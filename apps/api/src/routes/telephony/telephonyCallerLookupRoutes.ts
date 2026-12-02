/**
 * telephonyCallerLookupRoutes.ts
 *
 * Fastify plugin providing high-performance caller resolution routes for Telephony Screen Pop:
 * - GET /:organizationId/lookup
 * - GET /lookup
 */

import type { FastifyPluginAsync } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { CallerLookupService } from "../../services/telephony/callerLookupService.js";

const CALLER_LOOKUP_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
};

export const telephonyCallerLookupRoutes: FastifyPluginAsync = async (server) => {
	const registerLookupRoute = (path: string) => {
		defineTenantQuery(server, {
			method: "GET",
			path,
			permission: { anyOf: ["communications.read", "clinical.read", "patients.read"] },
			authOptions: CALLER_LOOKUP_AUTH,
			handler: async ({ organizationId: resolvedOrgId, tx, request, reply }) => {
				const params = (request.params ?? {}) as { organizationId?: string };
				const query = (request.query ?? {}) as {
					phone?: string;
					patientId?: string;
					organizationId?: string;
				};

				if (params.organizationId && params.organizationId !== resolvedOrgId) {
					return reply.status(403).send({
						error: "OrganizationMismatch",
						message: "Несовпадение идентификатора организации",
					});
				}

				const result = await CallerLookupService.lookupCaller({
					organizationId: resolvedOrgId,
					phone: query.phone,
					patientId: query.patientId,
					tx,
					logger: request.log,
				});

				return reply.send(result);
			},
		});
	};

	registerLookupRoute("/:organizationId/lookup");
	registerLookupRoute("/lookup");

	// Backward-compatibility aliases for CTI screen pop specifications
	registerLookupRoute("/:organizationId/lookup-caller");
	registerLookupRoute("/lookup-caller");
};
