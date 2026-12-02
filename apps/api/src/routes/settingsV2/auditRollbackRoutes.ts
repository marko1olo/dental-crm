import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	listSettingsAuditLog,
	rollbackSettingsBatch,
} from "../../services/settings/clinicSettingsEngine.js";

const auditQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(200).optional(),
		settingKey: z.string().trim().min(1).max(160).optional(),
	})
	.strict();

const rollbackParamsSchema = z
	.object({
		batchId: z.string().uuid(),
	})
	.strict();

const rollbackBodySchema = z
	.object({
		reason: z.string().trim().max(400).optional(),
	})
	.strict();

export function registerAuditRollbackRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/v2/audit",
		permission: { anyOf: ["settings.read", "system.it_admin"] },
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		querySchema: auditQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			const entries = await listSettingsAuditLog(organizationId, {
				limit: query.limit,
				settingKey: query.settingKey,
				tx,
			});
			return { ok: true, entries };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/v2/audit/:batchId/rollback",
		permission: { anyOf: ["settings.write", "system.it_admin"] },
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: true,
		},
		idempotency: "optional_header",
		paramsSchema: rollbackParamsSchema,
		bodySchema: rollbackBodySchema,
		handler: async ({ tx, principal, organizationId, params, body, reply }) => {
			const result = await rollbackSettingsBatch({
				organizationId,
				batchId: params.batchId,
				actorUserId: principal.userId,
				actorDisplayName: principal.fullName,
				reason: body.reason,
				tx,
			});
			if (result.revertedCount === 0) {
				reply.code(404);
				return {
					error: "BatchNotFoundOrAlreadyReverted",
					message: "Пакет изменений не найден или уже был откатан.",
				};
			}
			return { ok: true, ...result };
		},
	});
}
