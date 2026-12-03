import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import {
	CLINIC_BRAND_PALETTES,
	resolveClinicBrandingInTx,
	updateClinicBrandingBodySchema,
	updateClinicBrandingInTx,
} from "../../services/settings/clinicBrandingService.js";

const brandingReadPermission = {
	anyOf: ["settings.read", "schedule.read", "clinical.read"],
} as const;

const brandingReadAuthOptions = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const brandingMutationAuthOptions = {
	requireStaffToken: true,
	allowAdminSecretBypass: true,
} as const;

export function registerBrandingRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/branding",
		permission: brandingReadPermission,
		authOptions: brandingReadAuthOptions,
		handler: async ({ tx, organizationId }) => {
			const branding = await resolveClinicBrandingInTx(tx, organizationId);
			return {
				branding,
				palettes: Object.values(CLINIC_BRAND_PALETTES),
			};
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/settings/branding",
		permission: "settings.write",
		authOptions: brandingMutationAuthOptions,
		idempotency: "optional_header",
		bodySchema: updateClinicBrandingBodySchema,
		validationErrorCode: "BrandingValidationError",
		validationErrorMessage: "Некорректные параметры оформления клиники.",
		handler: async ({ tx, organizationId, body, principal }) => {
			const actorUserId = principal.userId ?? null;
			const branding = await updateClinicBrandingInTx(
				tx,
				organizationId,
				body,
				actorUserId,
			);
			return {
				branding,
				palettes: Object.values(CLINIC_BRAND_PALETTES),
			};
		},
	});
}
