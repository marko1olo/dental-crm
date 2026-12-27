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
import { withTenantReadCtx } from "../../db/rls.js";
import { buildClinicPublicLookup } from "../../services/clinicPublicLookupService.js";
import { resolveOperationalVaultSecret } from "../../services/settings/clinicSecretVaultService.js";

const CANONICAL_CLINIC_LOOKUP_ROUTE = "/api/settings/v2/clinic-public-lookup";
const DADATA_VAULT_KEYS = [
	"integrations.dadata.api_key",
	"integrations.gov.dadata_api_key",
	"dadata_api_key",
] as const;

async function resolveDadataVaultToken(
	organizationId: string | undefined,
): Promise<string | null> {
	if (!organizationId) return null;
	return await withTenantReadCtx(organizationId, async (tx) => {
		for (const secretKey of DADATA_VAULT_KEYS) {
			const resolved = await resolveOperationalVaultSecret(
				organizationId,
				secretKey,
				{ tx },
			);
			if (resolved?.plaintext?.trim()) {
				return resolved.plaintext.trim();
			}
		}
		return null;
	});
}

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
		handler: async ({ body, organizationId, request, reply }) => {
			try {
				const vaultToken = await resolveDadataVaultToken(organizationId);
				return await buildClinicPublicLookup(body, vaultToken);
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
