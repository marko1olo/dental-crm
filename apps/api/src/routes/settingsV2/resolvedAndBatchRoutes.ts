import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { onTenantTxCommit } from "../../db/rls.js";
import { roleHasPermissionWithOverrides } from "../../security/permissions.js";
import { invalidateTelephonyGatewayCache } from "../../services/telephony/gatewayModules/telephonyGatewayConfig.js";
import {
	applySettingsBatchUpdate,
	resolveEffectiveSettings,
	SettingsEngineValidationError,
} from "../../services/settings/clinicSettingsEngine.js";

const resolvedQuerySchema = z
	.object({
		branchId: z.string().uuid().optional(),
		workstationId: z.string().uuid().optional(),
		section: z.string().trim().min(1).max(80).optional(),
		keys: z.string().trim().max(1000).optional(),
	})
	.strict();

const batchItemSchema = z
	.object({
		scopeType: z.enum(["org", "branch", "workstation", "user"]),
		scopeId: z.string().uuid().nullable().optional(),
		key: z.string().trim().min(1).max(160),
		value: z.unknown(),
	})
	.strict();

const batchUpdateBodySchema = z
	.object({
		items: z.array(batchItemSchema).min(1).max(100),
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

export function registerResolvedAndBatchRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/v2/resolved",
		permission: {
			anyOf: ["settings.read", "schedule.read", "clinical.read", "patients.read"],
		},
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		querySchema: resolvedQuerySchema,
		handler: async ({ tx, principal, organizationId, query }) => {
			const keysList = query.keys
				? query.keys
						.split(",")
						.map((k) => k.trim())
						.filter((k) => k.length > 0)
				: undefined;

			const resolved = await resolveEffectiveSettings(organizationId, {
				branchId: query.branchId,
				workstationId: query.workstationId,
				userId: principal.userId,
				section: query.section,
				keys: keysList,
				tx,
			});

			return {
				ok: true,
				organizationId,
				resolved,
			};
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/v2/batch",
		permission: {
			customCheck: async (principal, request) => {
				if (
					roleHasPermissionWithOverrides(principal.role, "settings.write") ||
					roleHasPermissionWithOverrides(principal.role, "system.it_admin")
				) {
					return true;
				}
				const parsed = batchUpdateBodySchema.safeParse(request.body);
				if (!parsed.success || !principal.userId) return false;
				// Personal user-scope settings may be updated by the signed-in staff member
				return parsed.data.items.every(
					(item) =>
						item.scopeType === "user" &&
						(!item.scopeId || item.scopeId === principal.userId),
				);
			},
		},
		authOptions: {
			requireStaffToken: true,
		},
		idempotency: "optional_header",
		bodySchema: batchUpdateBodySchema,
		onHandlerError: async (err, reply) => {
			if (err instanceof SettingsEngineValidationError) {
				await reply.code(400).send({
					error: "SettingsValidationError",
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ tx, principal, organizationId, body }) => {
			const result = await applySettingsBatchUpdate({
				organizationId,
				items: body.items,
				changeSource: body.changeSource ?? "ui",
				actorUserId: principal.userId,
				actorDisplayName: principal.fullName,
				reason: body.reason,
				tx,
			});
			if (body.items.some((item) => item.key.startsWith("integrations.telephony."))) {
				onTenantTxCommit(() => {
					invalidateTelephonyGatewayCache(organizationId);
				});
			}
			return {
				ok: true,
				...result,
			};
		},
	});
}
