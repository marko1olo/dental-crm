import {
	DENTE_LICENSE_TOKEN_V1_PREFIX,
	DENTE_LICENSE_TOKEN_V2_PREFIX,
	signedOfflineLicenseCertificateSchema,
	upsertSubscriptionBodySchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import { auditEvents } from "../db/schema.js";
import { resolveVerifiedActorUserId } from "../security/resolveVerifiedActorUserId.js";
import {
	activateOfflineLicenseCertificate,
	evaluateOrganizationLicense,
	LicenseServiceError,
	upsertOrganizationSubscription,
} from "../services/licensing/index.js";

const MAX_OFFLINE_LICENSE_TOKEN_LENGTH = 16_384;

const offlineLicenseTokenStringSchema = z
	.string()
	.trim()
	.min(1, "Укажите токен лицензии формата DENTE2.")
	.max(
		MAX_OFFLINE_LICENSE_TOKEN_LENGTH,
		"Размер токена лицензии превышает допустимый лимит.",
	)
	.refine(
		(value) =>
			// Let legacy DENTE1. pass schema validation so verifyDenteV2LicenseToken returns explicit UnsupportedLicenseVersion (400).
			value.startsWith(`${DENTE_LICENSE_TOKEN_V2_PREFIX}.`) ||
			value.startsWith(`${DENTE_LICENSE_TOKEN_V1_PREFIX}.`),
		"Неподдерживаемый формат токена лицензии. Ожидается строка DENTE2. или JSON-сертификат версии 1.",
	);

export const activateOfflineLicenseRouteBodySchema = z
	.object({
		certificate: z.union([
			offlineLicenseTokenStringSchema,
			signedOfflineLicenseCertificateSchema,
		]),
	})
	.strict();

export interface LicensingRoutesOptions {
	readonly publicKeysByKid?: ReadonlyMap<string, string> | undefined;
	readonly nowProvider?: (() => Date) | undefined;
}

export async function registerLicensingRoutes(
	app: FastifyInstance,
	options: LicensingRoutesOptions = {},
): Promise<void> {
	const getEvalOptions = () => ({
		now: options.nowProvider ? options.nowProvider() : undefined,
		publicKeysByKid: options.publicKeysByKid,
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/licensing/status",
		permission: { anyOf: ["settings.read", "clinical.read", "finance.read"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
		},
		handler: async ({ tx, organizationId, principal, reply }) => {
			const license = await evaluateOrganizationLicense(
				tx,
				organizationId,
				getEvalOptions(),
			);
			// Audit51-RO: под голым pre-PIN clinic_token / api_key не светим коммерческие и лимитные поля подписки.
			const isPrePinOrLimited =
				principal.authMode === "clinic_token" ||
				principal.authMode === "api_key" ||
				(principal.authMode !== "admin_secret" && !principal.userId);
			if (isPrePinOrLimited) {
				return reply.code(200).send({
					success: true,
					license: {
						status: license.status,
						planTier: license.planTier,
						isOfflineVerified: license.isOfflineVerified,
						signatureValid: license.signatureValid,
						daysRemaining: license.daysRemaining,
						graceDaysRemaining: license.graceDaysRemaining,
						canReadClinical: license.canReadClinical,
						canWriteClinical: license.canWriteClinical,
						canCheckoutCashbox: license.canCheckoutCashbox,
						cloudSyncEnabled: license.cloudSyncEnabled,
						aiCloudEnabled: license.aiCloudEnabled,
						softBannerRequired: license.softBannerRequired,
						bannerMessageRu: license.bannerMessageRu,
						evaluatedAt: license.evaluatedAt,
					},
				});
			}
			return reply.code(200).send({
				success: true,
				license,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/licensing/offline-certificate",
		permission: { anyOf: ["settings.write", "system.it_admin"] },
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: activateOfflineLicenseRouteBodySchema,
		onHandlerError: (err, reply) => {
			if (err instanceof LicenseServiceError) {
				reply.code(err.statusCode).send({
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		execute: async ({ tx, organizationId, principal, body, reply }) => {
			const actorUserId = await resolveVerifiedActorUserId(
				tx,
				organizationId,
				principal.userId,
			);
			const license = await activateOfflineLicenseCertificate(
				tx,
				organizationId,
				actorUserId,
				body.certificate,
				getEvalOptions(),
			);
			await tx.insert(auditEvents).values({
				organizationId,
				actorUserId,
				entityType: "organization_subscription",
				entityId: organizationId,
				action: "offline_certificate_activated",
				reason: `Активирован офлайн-сертификат лицензии (id ${license.licenseId ?? "n/a"}, тариф ${license.planTier}, кресел ${license.maxChairs}, kid ${license.keyId ?? "n/a"})`,
			});
			return reply.code(200).send({
				success: true,
				license,
			});
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/licensing/subscription",
		permission: {
			customCheck: async (principal, _request, reply) => {
				// GOV-P0-2: только канал Control Plane (admin_secret). Клиника не может сама себе повысить тариф.
				if (principal.authMode !== "admin_secret") {
					reply.code(403).send({
						error: "SubscriptionManagedByControlPlane",
						message:
							"Изменение тарифа подписки доступно только через панель управления подписками или подписанный офлайн-сертификат.",
					});
					return false;
				}
				return true;
			},
		},
		authOptions: {
			allowAdminSecretBypass: true,
			allowClinicTokenWithoutStaff: false,
		},
		idempotency: "required_header",
		bodySchema: upsertSubscriptionBodySchema,
		onHandlerError: (err, reply) => {
			if (err instanceof LicenseServiceError) {
				reply.code(err.statusCode).send({
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		execute: async ({ tx, organizationId, principal, body, reply }) => {
			const actorUserId = await resolveVerifiedActorUserId(
				tx,
				organizationId,
				principal.userId,
			);
			const license = await upsertOrganizationSubscription(
				tx,
				organizationId,
				actorUserId,
				body,
				getEvalOptions(),
			);
			await tx.insert(auditEvents).values({
				organizationId,
				actorUserId,
				entityType: "organization_subscription",
				entityId: organizationId,
				action: "subscription_updated_control_plane",
				reason: `Обновлена подписка (тариф ${body.planTier}, кресел ${body.maxChairs})`,
			});
			return reply.code(200).send({
				success: true,
				license,
			});
		},
	});
}
