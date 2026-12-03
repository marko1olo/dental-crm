/**
 * apps/api/src/routes/clinicPublicLookupRoutes.ts
 *
 * Preserved standalone route for POST /api/imports/smart/clinic-public-lookup
 * used by onboarding ClinicLaunchWizard and staff settings INN lookup.
 */

import { clinicPublicLookupRequestSchema } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../core/routeFactories.js";
import { buildClinicPublicLookup } from "../services/imports/smartImportsClinicLookup.js";
import { parseSmartImportPayload } from "../services/imports/smartImportsReports.js";

const CLINIC_LOOKUP_ROUTE_PATH = "/api/imports/smart/clinic-public-lookup";

export async function registerClinicPublicLookupRoutes(
	app: FastifyInstance,
): Promise<void> {
	if (app.hasRoute({ method: "POST", url: CLINIC_LOOKUP_ROUTE_PATH })) {
		return;
	}

	defineStreamRoute(app, {
		method: "POST",
		path: CLINIC_LOOKUP_ROUTE_PATH,
		permission: {
			anyOf: ["patients.read", "settings.read", "patients.write", "settings.write"],
		},
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ request, reply }) => {
			try {
				const parsed = parseSmartImportPayload(
					clinicPublicLookupRequestSchema,
					request.body,
					"Поиск реквизитов не выполнен: передайте ИНН, ОГРН, КПП, название, адрес или лицензию клиники.",
				);
				if (!parsed.ok) return reply.code(400).send(parsed.response);
				return await buildClinicPublicLookup(parsed.data);
			} catch (error) {
				request.log.error(error);
				return reply.code(500).send({ error: "Internal Server Error" });
			}
		},
	});
}
