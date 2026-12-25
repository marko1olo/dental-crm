/**
 * apps/api/src/routes/settingsV2/clinicPublicLookupRoutes.ts
 *
 * Route for looking up public clinic requisites (INN/OGRN/name/license via DaData)
 * used by ClinicLaunchWizard onboarding and Clinic legal profile settings.
 */

import { safeLogError } from "../../observability/logger.js";
import { clinicPublicLookupRequestSchema } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { buildClinicPublicLookup } from "../../services/clinicPublicLookupService.js";

const CANONICAL_CLINIC_LOOKUP_ROUTE = "/api/settings/v2/clinic-public-lookup";

export function registerClinicPublicLookupRoutes(app: FastifyInstance): void {
	if (app.hasRoute({ method: "POST", url: CANONICAL_CLINIC_LOOKUP_ROUTE })) {
		return;
	}

	defineStreamRoute(app, {
		method: "POST",
		path: CANONICAL_CLINIC_LOOKUP_ROUTE,
		permission: {
			anyOf: [
				"patients.read",
				"settings.read",
				"patients.write",
				"settings.write",
			],
		},
		authOptions: {
			allowClinicTokenWithoutStaff: true,
		},
		bodySchema: clinicPublicLookupRequestSchema,
		validationErrorCode: "ClinicPublicLookupValidationError",
		validationErrorMessage:
			"Поиск реквизитов не выполнен: передайте ИНН, ОГРН, КПП, название, адрес или лицензию клиники.",
		handler: async ({ body, request, reply }) => {
			try {
				return await buildClinicPublicLookup(body);
			} catch (error) {
				request.log.error({ err: safeLogError(error) }, "Raw DB error sanitized");
				return reply.code(500).send({
					error: "ClinicLookupFailed",
					message: "Не удалось найти реквизиты клиники. Попробуйте повторить через минуту.",
				});
			}
		},
	});
}
