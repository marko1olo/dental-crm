/**
 * apps/api/src/routes/settingsV2/clinicPublicLookupRoutes.ts
 *
 * Route for looking up public clinic requisites (INN/OGRN/name/license via DaData)
 * used by ClinicLaunchWizard onboarding and Clinic legal profile settings.
 */

import { eq } from "drizzle-orm";
import { safeLogError } from "../../observability/logger.js";
import { clinicPublicLookupRequestSchema } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { organizations } from "../../db/schema.js";
import { buildClinicPublicLookup } from "../../services/clinicPublicLookupService.js";
import { resolveOperationalVaultSecret } from "../../services/settings/clinicSecretVaultService.js";

const CANONICAL_CLINIC_LOOKUP_ROUTE = "/api/settings/v2/clinic-public-lookup";
const DADATA_VAULT_KEYS = [
	"integrations.dadata.api_key",
	"integrations.gov.dadata_api_key",
	"dadata_api_key",
] as const;

async function readClinicLookupContext(
	organizationId: string | undefined,
	includeVaultToken: boolean,
): Promise<{
	readonly onboardingCompleted: boolean;
	readonly countryCode: string | null;
	readonly vaultToken: string | null;
}> {
	if (!organizationId) {
		return { onboardingCompleted: true, countryCode: null, vaultToken: null };
	}
	return await withTenantReadCtx(organizationId, async (tx) => {
		const [orgRow] = await tx
			.select({
				workspaceFeatureFlags: organizations.workspaceFeatureFlags,
				countryCode: organizations.countryCode,
			})
			.from(organizations)
			.where(eq(organizations.id, organizationId))
			.limit(1);
		if (!orgRow) {
			return { onboardingCompleted: true, countryCode: null, vaultToken: null };
		}
		const flags =
			orgRow.workspaceFeatureFlags &&
			typeof orgRow.workspaceFeatureFlags === "object" &&
			!Array.isArray(orgRow.workspaceFeatureFlags)
				? orgRow.workspaceFeatureFlags
				: null;
		const onboardingCompleted =
			flags !== null && Reflect.get(flags, "onboardingCompleted") === true;
		const countryCode =
			typeof orgRow.countryCode === "string" && orgRow.countryCode.trim()
				? orgRow.countryCode.trim().toUpperCase()
				: null;
		if (!includeVaultToken) {
			return { onboardingCompleted, countryCode, vaultToken: null };
		}
		for (const secretKey of DADATA_VAULT_KEYS) {
			const resolved = await resolveOperationalVaultSecret(
				organizationId,
				secretKey,
				{ tx },
			);
			if (resolved?.plaintext?.trim()) {
				return {
					onboardingCompleted,
					countryCode,
					vaultToken: resolved.plaintext.trim(),
				};
			}
		}
		return { onboardingCompleted, countryCode, vaultToken: null };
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
		handler: async ({ body, organizationId, principal, request, reply }) => {
			try {
				const isClinicOnlyToken = principal.authMode === "clinic_token";
				const lookupCtx = await readClinicLookupContext(
					organizationId,
					!isClinicOnlyToken,
				);
				if (isClinicOnlyToken && lookupCtx.onboardingCompleted) {
					return reply.code(401).send({
						error: "StaffAuthRequired",
						message:
							"Для поиска реквизитов клиники после завершения настройки требуется вход сотрудника.",
					});
				}
				return await buildClinicPublicLookup(body, lookupCtx.vaultToken, {
					countryCode: lookupCtx.countryCode,
					allowGlobalEnvFallback: !isClinicOnlyToken,
				});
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
