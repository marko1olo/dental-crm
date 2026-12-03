import {
	activateOfflineLicenseBodySchema,
	upsertSubscriptionBodySchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import {
	activateOfflineLicenseCertificate,
	evaluateOrganizationLicense,
	LicenseServiceError,
	upsertOrganizationSubscription,
} from "../services/licensing/index.js";

export interface LicensingRoutesOptions {
	readonly publicKeysByKid?: ReadonlyMap<string, string> | undefined;
	readonly nowProvider?: (() => Date) | undefined;
}

const UUID_REGEX =
	/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function resolveActorUserId(userId: string | null | undefined): string | null {
	return userId && UUID_REGEX.test(userId) ? userId : null;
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
			allowAdminSecretBypass: true,
		},
		handler: async ({ tx, organizationId, reply }) => {
			const license = await evaluateOrganizationLicense(
				tx,
				organizationId,
				getEvalOptions(),
			);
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
		bodySchema: activateOfflineLicenseBodySchema,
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
			const license = await activateOfflineLicenseCertificate(
				tx,
				organizationId,
				resolveActorUserId(principal.userId),
				body.certificate,
				getEvalOptions(),
			);
			return reply.code(200).send({
				success: true,
				license,
			});
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/licensing/subscription",
		permission: { anyOf: ["settings.write", "system.it_admin"] },
		authOptions: { requireStaffToken: true },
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
			const license = await upsertOrganizationSubscription(
				tx,
				organizationId,
				resolveActorUserId(principal.userId),
				body,
				getEvalOptions(),
			);
			return reply.code(200).send({
				success: true,
				license,
			});
		},
	});
}
