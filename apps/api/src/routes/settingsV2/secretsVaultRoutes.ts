import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { onTenantTxCommit } from "../../db/rls.js";
import { clinicEncryptedSecrets } from "../../db/schema.js";
import {
	deleteClinicSecret,
	listClinicSecretMetadata,
	rotateClinicVaultSecrets,
	upsertClinicSecret,
} from "../../services/settings/clinicSecretVaultService.js";
import { invalidateTelephonyGatewayCache } from "../../services/telephony/gatewayModules/telephonyGatewayConfig.js";

const listSecretsQuerySchema = z
	.object({
		providerGroup: z
			.enum([
				"ai",
				"messengers",
				"telephony",
				"acquiring",
				"backup",
				"gov",
				"lookup",
				"network",
			])
			.optional(),
	})
	.strict();

const upsertSecretBodySchema = z
	.object({
		scopeType: z.enum(["org", "branch", "workstation", "user"]).default("org"),
		scopeId: z.string().uuid().optional(),
		secretKey: z.string().trim().min(2).max(160),
		providerGroup: z.enum([
			"ai",
			"messengers",
			"telephony",
			"acquiring",
			"backup",
			"gov",
			"lookup",
			"network",
		]),
		plaintextValue: z.string().trim().min(1).max(8192),
		changeSource: z
			.enum([
				"ui",
				"onboarding",
				"ai_copilot",
				"json_import",
				"branch_clone",
				"rollback",
				"api",
			])
			.optional(),
		reason: z.string().trim().max(400).optional(),
	})
	.strict();

const secretIdParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

const rotateSecretsBodySchema = z.object({}).strict();

export function registerSecretsVaultRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/v2/secrets",
		permission: { anyOf: ["system.secrets.read", "settings.read"] },
		authOptions: {
			requireStaffToken: true,
		},
		querySchema: listSecretsQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			const secrets = await listClinicSecretMetadata(organizationId, {
				providerGroup: query.providerGroup,
				tx,
			});
			return { ok: true, secrets };
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/v2/secrets",
		permission: { anyOf: ["system.secrets.write", "settings.write"] },
		authOptions: {
			requireStaffToken: true,
		},
		idempotency: "optional_header",
		bodySchema: upsertSecretBodySchema,
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			const resolvedScopeId =
				body.scopeType === "org"
					? organizationId
					: body.scopeType === "user" && !body.scopeId && principal.userId
						? principal.userId
						: body.scopeId;

			if (!resolvedScopeId) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: `Для уровня "${body.scopeType}" требуется scopeId.`,
				};
			}

			const saved = await upsertClinicSecret({
				organizationId,
				scopeType: body.scopeType,
				scopeId: resolvedScopeId,
				secretKey: body.secretKey,
				providerGroup: body.providerGroup,
				plaintextValue: body.plaintextValue,
				actorUserId: principal.userId,
				actorDisplayName: principal.fullName,
				changeSource: body.changeSource ?? "ui",
				reason: body.reason,
				tx,
			});
			if (body.providerGroup === "telephony") {
				onTenantTxCommit(() => {
					invalidateTelephonyGatewayCache(organizationId);
				});
			}

			return { ok: true, secret: saved };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/v2/secrets/rotate",
		permission: "system.secrets.write",
		authOptions: {
			requireStaffToken: true,
		},
		idempotency: "optional_header",
		bodySchema: rotateSecretsBodySchema,
		handler: async ({ tx, principal, organizationId }) => {
			const result = await rotateClinicVaultSecrets({
				organizationId,
				actorUserId: principal.userId,
				actorDisplayName: principal.fullName,
				tx,
			});
			return { ok: true, ...result };
		},
	});

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/settings/v2/secrets/:id",
		permission: { anyOf: ["system.secrets.write", "settings.write"] },
		authOptions: {
			requireStaffToken: true,
		},
		idempotency: "exempt_idempotent_put_or_delete",
		paramsSchema: secretIdParamsSchema,
		handler: async ({ tx, principal, organizationId, params, reply }) => {
			const [existingSecret] = await tx
				.select({ providerGroup: clinicEncryptedSecrets.providerGroup })
				.from(clinicEncryptedSecrets)
				.where(
					and(
						eq(clinicEncryptedSecrets.id, params.id),
						eq(clinicEncryptedSecrets.organizationId, organizationId),
					),
				)
				.limit(1);
			const deleted = await deleteClinicSecret({
				organizationId,
				secretId: params.id,
				actorUserId: principal.userId,
				actorDisplayName: principal.fullName,
				tx,
			});
			if (!deleted) {
				reply.code(404);
				return { error: "NotFound", message: "Секрет не найден." };
			}
			if (existingSecret?.providerGroup === "telephony") {
				onTenantTxCommit(() => {
					invalidateTelephonyGatewayCache(organizationId);
				});
			}
			return { ok: true };
		},
	});
}
