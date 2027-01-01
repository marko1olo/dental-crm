import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import {
	CLINIC_BRAND_PALETTES,
	resolveClinicBrandingInTx,
	toPublicBrandingSummary,
	updateClinicBrandingBodySchema,
	updateClinicBrandingInTx,
} from "../../services/settings/clinicBrandingService.js";

const brandingReadPermission = {
	anyOf: ["settings.read", "schedule.read", "clinical.read"],
} as const;

const brandingReadAuthOptions = {
	allowClinicTokenWithoutStaff: true,
} as const;

const brandingMutationAuthOptions = {
	requireStaffToken: true,
} as const;

const getBrandingQuerySchema = z
	.object({
		scope: z.enum(["full", "kiosk"]).optional(),
	})
	.strict();

export function registerBrandingRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/branding",
		permission: brandingReadPermission,
		authOptions: brandingReadAuthOptions,
		querySchema: getBrandingQuerySchema,
		validationErrorCode: "BrandingQueryValidationError",
		validationErrorMessage: "Некорректный параметр области оформления клиники.",
		handler: async ({ tx, organizationId, principal, query }) => {
			const branding = await resolveClinicBrandingInTx(tx, organizationId);
			const isKioskResponse =
				principal.authMode === "clinic_token" ||
				principal.authMode === "api_key" ||
				query.scope === "kiosk";
			return {
				branding: isKioskResponse
					? toPublicBrandingSummary(branding)
					: branding,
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
